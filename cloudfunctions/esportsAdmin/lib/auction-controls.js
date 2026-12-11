const { ApiError, findById, requiredString, rollbackTransaction } = require('./shared')
const open = require('./auction-open-core')
const dark = require('./auction-dark-core')
const live = require('./auction-live-projection')

async function activeLots(db, session) {
  if (session.status === 'open_auction') {
    return session.currentLotId ? [await findById(db, 'auction_lots', session.currentLotId)].filter(Boolean) : []
  }
  if (session.status === 'dark_auction') {
    const result = await db.collection('auction_lots').where({ sessionId: session._id, round: 2 }).limit(1000).get()
    return result.data.filter((lot) => ['dark_auction', 'pending_reverse'].includes(lot.status))
  }
  return []
}

async function pauseAuction(data, context) {
  const sessionId = requiredString(data.sessionId, '拍卖场次', 128)
  const now = Date.now()
  const transaction = await context.db.startTransaction()
  try {
    const session = await findById(transaction, 'auction_sessions', sessionId)
    if (!session || !['open_auction', 'dark_auction'].includes(session.status)) throw new ApiError('INVALID_STATE', '当前场次不能暂停')
    if (session.pausedAt) throw new ApiError('INVALID_STATE', '拍卖已经暂停')
    const lots = await activeLots(transaction, session)
    if (!lots.length) throw new ApiError('INVALID_STATE', '当前没有可暂停的拍品')
    for (const lot of lots) {
      const timeField = lot.status === 'pending_reverse' ? 'reverseEndAt' : 'endAt'
      const remainingMs = Math.max(0, (lot[timeField] || now) - now)
      if (remainingMs === 0) throw new ApiError('INVALID_STATE', '拍品已经截止，请先结算再暂停')
      await transaction.collection('auction_lots').doc(lot._id).update({
        pausedAt: now,
        pausedTimeField: timeField,
        pausedRemainingMs: remainingMs,
        [timeField]: null,
        version: (lot.version || 0) + 1,
        updatedAt: now
      })
    }
    await transaction.collection('auction_sessions').doc(sessionId).update({
      pausedAt: now, version: (session.version || 0) + 1, updatedAt: now
    })
    await live.syncPublicProjection(transaction, sessionId, now)
    await transaction.commit()
    await open.writeHistory(context.db, context, 'pauseAuctionSession', sessionId, ['pausedAt', 'pausedRemainingMs'], session, {
      ...session, pausedAt: now
    }, { lots: lots.map((lot) => lot._id) }, 'auctionSession')
  } catch (error) {
    await rollbackTransaction(transaction, error.message)
    throw error
  }
  const session = await findById(context.db, 'auction_sessions', sessionId)
  return session.status === 'dark_auction' ? dark.getAdminDarkOverview(data, context) : open.getAdminOverview(data, context)
}

async function resumeAuction(data, context) {
  const sessionId = requiredString(data.sessionId, '拍卖场次', 128)
  const now = Date.now()
  const transaction = await context.db.startTransaction()
  try {
    const session = await findById(transaction, 'auction_sessions', sessionId)
    if (!session || !session.pausedAt) throw new ApiError('INVALID_STATE', '当前场次未暂停')
    const lots = await activeLots(transaction, session)
    for (const lot of lots) {
      if (!lot.pausedAt) continue
      const timeField = lot.pausedTimeField || (lot.status === 'pending_reverse' ? 'reverseEndAt' : 'endAt')
      await transaction.collection('auction_lots').doc(lot._id).update({
        [timeField]: now + (lot.pausedRemainingMs || 0),
        pausedAt: null,
        pausedTimeField: null,
        pausedRemainingMs: 0,
        version: (lot.version || 0) + 1,
        updatedAt: now
      })
    }
    await transaction.collection('auction_sessions').doc(sessionId).update({
      pausedAt: null, version: (session.version || 0) + 1, updatedAt: now
    })
    await live.syncPublicProjection(transaction, sessionId, now)
    await transaction.commit()
    await open.writeHistory(context.db, context, 'resumeAuctionSession', sessionId, ['pausedAt', 'endAt'], session, {
      ...session, pausedAt: null
    }, { lots: lots.map((lot) => lot._id) }, 'auctionSession')
  } catch (error) {
    await rollbackTransaction(transaction, error.message)
    throw error
  }
  const session = await findById(context.db, 'auction_sessions', sessionId)
  return session.status === 'dark_auction' ? dark.getAdminDarkOverview(data, context) : open.getAdminOverview(data, context)
}

async function endOpenLotNow(data, context) {
  const sessionId = requiredString(data.sessionId, '拍卖场次', 128)
  const session = await findById(context.db, 'auction_sessions', sessionId)
  if (!session || session.status !== 'open_auction' || !session.currentLotId) throw new ApiError('INVALID_STATE', '当前没有明标拍品')
  return open.settleLot(context.db, context, sessionId, session.currentLotId, false)
}

async function endDarkNow(data, context) {
  const sessionId = requiredString(data.sessionId, '拍卖场次', 128)
  const now = Date.now()
  const transaction = await context.db.startTransaction()
  try {
    const session = await findById(transaction, 'auction_sessions', sessionId)
    if (!session || session.status !== 'dark_auction' || session.pausedAt) throw new ApiError('INVALID_STATE', '当前暗标不能截止')
    const result = await transaction.collection('auction_lots').where({ sessionId, round: 2, status: 'dark_auction' }).limit(1000).get()
    if (!result.data.length) throw new ApiError('INVALID_STATE', '没有可提前截止的暗标拍品')
    for (const lot of result.data) {
      if (lot.pausedAt) throw new ApiError('INVALID_STATE', '请先恢复暗标')
      await transaction.collection('auction_lots').doc(lot._id).update({ endAt: now, version: (lot.version || 0) + 1, updatedAt: now })
    }
    await transaction.commit()
    await open.writeHistory(context.db, context, 'endDarkAuctionNow', sessionId, ['endAt'], session, session, {
      lots: result.data.map((lot) => lot._id)
    }, 'auctionSession')
  } catch (error) {
    await rollbackTransaction(transaction, error.message)
    throw error
  }
  await dark.processExpired(context.db, context, sessionId)
  return dark.getAdminDarkOverview(data, context)
}

module.exports = { endDarkNow, endOpenLotNow, pauseAuction, resumeAuction }
