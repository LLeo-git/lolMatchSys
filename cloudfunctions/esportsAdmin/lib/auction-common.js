const crypto = require('node:crypto')
const { ApiError, findById } = require('./shared')

function auctionId(prefix, values) {
  return `${prefix}_${crypto.createHash('sha256').update(values.join(':')).digest('hex').slice(0, 32)}`
}

async function requireSession(db, sessionId, statuses) {
  const session = await findById(db, 'auction_sessions', sessionId)
  if (!session) throw new ApiError('NOT_FOUND', '拍卖场次不存在')
  if (statuses && !statuses.includes(session.status)) {
    throw new ApiError('INVALID_STATE', '当前拍卖场次状态不允许此操作')
  }
  return session
}

function profileSnapshot(player) {
  return {
    nickname: player.nickname || '未命名选手',
    displayGameId: player.displayGameId || '',
    primaryPosition: player.primaryPosition || null,
    secondaryPosition: player.secondaryPosition || null,
    currentRankLabel: player.currentRankLabel || '暂未设置'
  }
}

function isDuplicateKey(error) {
  return error && (error.code === 'DUPLICATE_KEY' || error.code === 'ALREADY_EXISTS'
    || /E11000|duplicate key/i.test(String(error.message || '')))
}

async function recordEvent(db, context, sessionId, type, before, after) {
  const now = Date.now()
  await db.collection('auction_events').add({
    sessionId: sessionId || null,
    type,
    actorType: 'admin',
    actorId: context.uid,
    before: before || null,
    after: after || null,
    requestId: context.requestId,
    schemaVersion: 1,
    createdAt: now,
    updatedAt: now
  })
}

module.exports = { auctionId, isDuplicateKey, profileSnapshot, recordEvent, requireSession }
