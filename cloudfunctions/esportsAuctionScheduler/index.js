const crypto = require('node:crypto')
const tcb = require('@cloudbase/node-sdk')
const open = require('./lib/auction-open-core')
const dark = require('./lib/auction-dark-core')

const app = tcb.init({ env: 'cloud1-d9geumc61a10a9703' })
const auth = app.auth()
const db = app.database()

exports.main = async (event) => {
  // 只接受定时触发器调用。小程序端、管理端或任意其它来源一律拒绝，
  // 否则任何人都能触发全表扫描与到期结算。
  if (!event || event.Type !== 'Timer') {
    console.warn(`[esportsAuctionScheduler] rejected non-timer call: ${JSON.stringify(event || null).slice(0, 300)}`)
    return { ok: false, code: 'FORBIDDEN', message: '调度函数只接受定时触发器调用' }
  }
  const identity = auth.getUserInfo()
  if (identity && identity.uid) return { ok: false, code: 'FORBIDDEN', message: '调度函数不接受用户调用' }
  const requestId = crypto.randomUUID()
  const context = { db, actorType: 'system', requestId }
  const [openSessions, darkSessions] = await Promise.all([
    db.collection('auction_sessions').where({ status: 'open_auction' }).limit(100).get(),
    db.collection('auction_sessions').where({ status: 'dark_auction' }).limit(100).get()
  ])
  const items = []
  for (const session of openSessions.data) {
    try {
      const result = await open.settleExpired(db, context, session._id)
      if (result) items.push({ sessionId: session._id, type: 'open', status: result.lot.status })
    } catch (error) {
      items.push({ sessionId: session._id, type: 'open', status: 'error', message: String(error.message || error).slice(0, 300) })
    }
  }
  for (const session of darkSessions.data) {
    try {
      await dark.processExpired(db, context, session._id)
      items.push({ sessionId: session._id, type: 'dark', status: 'processed' })
    } catch (error) {
      items.push({ sessionId: session._id, type: 'dark', status: 'error', message: String(error.message || error).slice(0, 300) })
    }
  }
  const summary = {
    scanned: openSessions.data.length + darkSessions.data.length,
    processed: items.filter((item) => item.status !== 'error').length,
    failed: items.filter((item) => item.status === 'error').length,
    items,
    requestId
  }
  console.log(`[esportsAuctionScheduler] ${JSON.stringify(summary)}`)
  return { ok: true, data: summary, requestId }
}
