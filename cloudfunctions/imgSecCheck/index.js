/**
 * imgSecCheck：云存储图片内容安全校验
 * 校验服务不可用（未开通 / 无权限）时放行，但标记 reason，避免阻塞主流程。
 */
const cloud = require('wx-server-sdk')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })

exports.main = async (event) => {
  const fileID = event && event.fileID
  if (!fileID) {
    return { ok: true, data: { pass: false, reason: 'missing-file' } }
  }

  try {
    const file = await cloud.downloadFile({ fileID })
    await cloud.openapi.security.imgSecCheck({
      media: {
        contentType: 'image/jpeg',
        value: file.fileContent
      }
    })
    return { ok: true, data: { pass: true, reason: 'ok' } }
  } catch (err) {
    const code = err && (err.errCode || err.code)
    if (code === 87014) {
      return { ok: true, data: { pass: false, reason: 'risky' } }
    }
    console.warn('[imgSecCheck] check unavailable', code, err && err.errMsg)
    return { ok: true, data: { pass: true, reason: 'check-unavailable' } }
  }
}
