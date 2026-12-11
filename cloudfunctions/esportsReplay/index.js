const crypto = require('node:crypto')
const FormData = require('form-data')
if (typeof globalThis.FormData === 'undefined') globalThis.FormData = FormData
const tcb = require('@cloudbase/node-sdk')
const { ApiError } = require('./lib/shared')
const jobs = require('./lib/jobs')
const games = require('./lib/games')

const app = tcb.init({ env: 'cloud1-d9geumc61a10a9703' })
const auth = app.auth()
const db = app.database()

const actions = {
  createUpload: jobs.createUpload,
  deleteReplayJob: jobs.deleteReplayJob,
  finalizeUpload: jobs.finalizeUpload,
  parseReplay: jobs.parseReplay,
  getParseStatus: jobs.getParseStatus,
  getReplayJob: jobs.getReplayJob,
  listReplayJobs: jobs.listReplayJobs,
  saveParticipantMappings: jobs.saveParticipantMappings,
  listGames: games.listGames,
  publishGame: games.publishGame,
  retractGame: games.retractGame,
  markForfeit: games.markForfeit
}

exports.main = async (event) => {
  const requestId = crypto.randomUUID()
  try {
    const identity = auth.getUserInfo()
    const uid = identity && identity.uid
    if (!uid) throw new ApiError('UNAUTHENTICATED', '请先登录')
    const adminResult = await db.collection('esports_admins')
      .where({ uid, role: 'admin', status: 'active' })
      .limit(1)
      .get()
    if (!adminResult.data[0]) throw new ApiError('FORBIDDEN', '当前账号没有赛事管理权限')
    const handler = actions[event && event.action]
    if (!handler) throw new ApiError('VALIDATION_ERROR', '不支持的操作')
    const data = event.data && typeof event.data === 'object' && !Array.isArray(event.data) ? event.data : {}
    const result = await handler(data, { app, db, uid, requestId })
    return { ok: true, data: result, requestId }
  } catch (error) {
    if (error instanceof ApiError) {
      return { ok: false, code: error.code, message: error.message, requestId }
    }
    console.error(`[esportsReplay] ${requestId}: ${String(error.message || 'Unknown error').slice(0, 500)}`)
    return { ok: false, code: 'INTERNAL_ERROR', message: '操作失败，请稍后重试', requestId }
  }
}
