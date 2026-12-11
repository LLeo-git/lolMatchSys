const crypto = require('node:crypto')
const tcb = require('@cloudbase/node-sdk')
const open = require('./lib/auction-open-core')
const dark = require('./lib/auction-dark-core')

const app = tcb.init({ env: 'cloud1-d9geumc61a10a9703' })
const auth = app.auth()
const db = app.database()

exports.main = async () => {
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
