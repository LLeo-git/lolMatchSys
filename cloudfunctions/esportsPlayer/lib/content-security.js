const cloud = require('wx-server-sdk')
const { ApiError } = require('./shared')

// 内容安全：昵称、队名走 msgSecCheck（文本），头像走 mediaCheckAsync（图片异步）。
// 两个接口都必须在 config.json 的 permissions.openapi 里声明，否则调用会直接报错。
// 权限未生效或接口异常时一律放行并打警告日志：保证现有功能不被卡死，权限补齐后自动生效。

const TEXT_SCENE = 1        // 1 资料
const MEDIA_IMAGE = 2       // 1 音频 2 图片
// suggest=review 表示「建议人工审核」。当前没有人工审核队列，放行等于裸奔，所以同样拒绝。
const REJECT_ON_REVIEW = true
const RISKY_ERRCODE = 87014 // v1 的「内容含有违法违规内容」

function readSuggest(result) {
  if (!result || typeof result !== 'object') return ''
  const inner = result.result && typeof result.result === 'object' ? result.result : result
  return typeof inner.suggest === 'string' ? inner.suggest : ''
}

function readTraceId(result) {
  if (!result || typeof result !== 'object') return ''
  const traceId = result.trace_id || result.traceId
  return typeof traceId === 'string' ? traceId : ''
}

function errorCode(error) {
  if (!error || typeof error !== 'object') return 0
  return Number(error.errCode || error.errcode || 0)
}

function errorMessage(error) {
  return String((error && (error.errMsg || error.message)) || error || 'unknown').slice(0, 200)
}

async function assertTextSafe(text, context, field) {
  const content = String(text || '').trim()
  if (!content) return { checked: false, suggest: 'empty' }
  let result
  try {
    result = await cloud.openapi.security.msgSecCheck({
      content,
      version: 2,
      scene: TEXT_SCENE,
      openid: context.openid
    })
  } catch (error) {
    if (errorCode(error) === RISKY_ERRCODE) {
      throw new ApiError('CONTENT_REJECTED', `${field}包含违规内容，请换一个说法`)
    }
    console.warn(`[esportsPlayer] msgSecCheck 不可用，${field} 放行：${errorMessage(error)}`)
    return { checked: false, suggest: 'unavailable' }
  }
  const suggest = readSuggest(result)
  console.log(`[esportsPlayer] msgSecCheck ${field} suggest=${suggest || 'unknown'} trace=${readTraceId(result) || '-'}`)
  if (suggest === 'risky' || (REJECT_ON_REVIEW && suggest === 'review')) {
    throw new ApiError('CONTENT_REJECTED', `${field}包含违规或疑似违规内容，请换一个说法`)
  }
  return { checked: true, suggest }
}

// 返回 { checked: true, traceId } 表示已提交异步审核；checked: false 表示审核服务不可用，调用方按现状放行。
async function requestAvatarCheck(fileId, context) {
  let mediaUrl = ''
  try {
    const result = await cloud.getTempFileURL({ fileList: [{ fileID: fileId, maxAge: 600 }] })
    const item = (result.fileList || [])[0]
    mediaUrl = (item && item.tempFileURL) || ''
  } catch (error) {
    console.warn(`[esportsPlayer] 头像临时链接获取失败：${errorMessage(error)}`)
    return { checked: false, reason: 'temp-url-failed' }
  }
  if (!mediaUrl) return { checked: false, reason: 'temp-url-empty' }
  let result
  try {
    result = await cloud.openapi.security.mediaCheckAsync({
      media_url: mediaUrl,
      media_type: MEDIA_IMAGE,
      version: 2,
      openid: context.openid,
      scene: TEXT_SCENE
    })
  } catch (error) {
    console.warn(`[esportsPlayer] mediaCheckAsync 不可用，头像直接生效：${errorMessage(error)}`)
    return { checked: false, reason: 'media-check-unavailable' }
  }
  const traceId = readTraceId(result)
  if (!traceId) return { checked: false, reason: 'trace-empty' }
  return { checked: true, traceId }
}

async function deleteFileQuietly(fileId) {
  if (!fileId) return
  try {
    await cloud.deleteFile({ fileList: [fileId] })
  } catch (error) {
    console.warn(`[esportsPlayer] 文件清理失败：${errorMessage(error)}`)
  }
}

// 微信内容安全的异步回调（控制台「消息推送」指向本函数）。按 trace_id 落地审核结果：
// 通过 → 待审头像转正并清理旧头像；不通过 → 丢弃待审头像，保留原头像。
async function handleMediaCheckCallback(event, context) {
  const traceId = readTraceId(event)
  const suggest = readSuggest(event)
  const label = event && event.result && event.result.label
  console.log(`[esportsPlayer] mediaCheck 回调 trace=${traceId || '-'} suggest=${suggest || 'unknown'} label=${label === undefined ? '-' : label} errcode=${errorCode(event)}`)
  if (!traceId) return { errcode: 0, errmsg: 'ok', ignored: 'no-trace' }

  const players = context.db.collection('esports_players')
  const found = await players.where({ avatarPendingTraceId: traceId }).limit(1).get()
  const player = (found.data || [])[0]
  if (!player) return { errcode: 0, errmsg: 'ok', ignored: 'not-found' }

  const now = Date.now()
  const pendingFileId = player.avatarPendingFileId || ''
  const previousFileId = player.avatarFileId || ''
  const passed = suggest === 'pass'
  const patch = {
    avatarPendingFileId: null,
    avatarPendingTraceId: null,
    avatarPendingAt: null,
    avatarReview: passed ? 'pass' : (suggest === 'risky' ? 'reject' : 'review'),
    avatarReviewedAt: now,
    updatedAt: now
  }
  if (passed && pendingFileId) patch.avatarFileId = pendingFileId
  await players.doc(player._id).update(patch)

  if (passed && pendingFileId && previousFileId && previousFileId !== pendingFileId) {
    await deleteFileQuietly(previousFileId)
  }
  if (!passed && pendingFileId) await deleteFileQuietly(pendingFileId)

  await context.db.collection('esports_audit_logs').add({
    actorType: 'system',
    actorId: 'media_check',
    action: 'avatarReview',
    targetType: 'player',
    targetId: player._id,
    changedFields: ['avatarFileId'],
    requestId: context.requestId,
    schemaVersion: 1,
    createdAt: now,
    updatedAt: now
  })
  return { errcode: 0, errmsg: 'ok' }
}

module.exports = {
  assertTextSafe,
  deleteFileQuietly,
  handleMediaCheckCallback,
  requestAvatarCheck
}
