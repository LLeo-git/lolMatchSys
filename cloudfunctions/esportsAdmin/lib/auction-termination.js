const { ApiError, audit, findById, requiredString, rollbackTransaction } = require('./shared')
const { auctionId, recordEvent } = require('./auction-common')
const live = require('./auction-live-projection')

const ACTIVE_BID_STATUSES = ['leading', 'reverse_candidate']
const ACTIVE_LOT_STATUSES = ['waiting', 'open_bidding', 'dark_auction', 'pending_reverse']

async function queryAll(db, collection, sessionId) {
  const documents = []
  let offset = 0
  for (;;) {
    const result = await db.collection(collection).where({ sessionId }).skip(offset).limit(100).get()
    documents.push(...result.data)
    if (result.data.length < 100) return documents
    offset += result.data.length
  }
}

async function terminateAuctionSession(data, context) {
  const sessionId = requiredString(data.sessionId, '拍卖场次', 128)
  const reason = requiredString(data.reason, '终止原因', 200)
  const now = Date.now()
  const transaction = await context.db.startTransaction()
  try {
    const session = await findById(transaction, 'auction_sessions', sessionId)
    if (!session) throw new ApiError('NOT_FOUND', '拍卖场次不存在')
    if (!['open_auction', 'dark_auction'].includes(session.status)) {
      throw new ApiError('INVALID_STATE', '只有明标或暗标进行中的场次可以终止并取消')
    }
    const [accounts, bids, lots] = await Promise.all([
      queryAll(transaction, 'auction_teams', sessionId),
      queryAll(transaction, 'auction_bids', sessionId),
      queryAll(transaction, 'auction_lots', sessionId)
    ])
    const activeBids = bids.filter((bid) => ACTIVE_BID_STATUSES.includes(bid.status))
    const releasableByTeam = new Map()
    for (const bid of activeBids) releasableByTeam.set(bid.teamId, (releasableByTeam.get(bid.teamId) || 0) + bid.amount)
    for (const bid of activeBids) {
      if (!accounts.some((account) => account.teamId === bid.teamId)) {
        throw new ApiError('NOT_FOUND', '有效报价对应的队长账户不存在')
      }
    }
    for (const account of accounts) {
      const expected = releasableByTeam.get(account.teamId) || 0
      if ((account.frozenPoints || 0) !== expected) {
        throw new ApiError('INVALID_STATE', `战队 ${account.teamNameSnapshot} 冻结积分与有效报价不一致，请先核对数据`)
      }
    }
    const runningFrozen = new Map(accounts.map((account) => [account.teamId, account.frozenPoints || 0]))
    for (const bid of activeBids) {
      const frozenAfter = (runningFrozen.get(bid.teamId) || 0) - bid.amount
      runningFrozen.set(bid.teamId, frozenAfter)
      await transaction.collection('auction_bids').doc(bid._id).update({
        status: 'cancelled',
        cancelReason: reason,
        cancelledAt: now,
        updatedAt: now
      })
      const eventKey = `termination_release:${bid._id}`
      await transaction.collection('auction_point_ledger').doc(auctionId('apoint', [eventKey])).create({
        eventKey,
        sessionId,
        teamId: bid.teamId,
        lotId: bid.lotId,
        bidId: bid._id,
        type: 'termination_release',
        deltaPoints: 0,
        deltaFrozen: -bid.amount,
        totalAfter: accounts.find((account) => account.teamId === bid.teamId)?.totalPoints || 0,
        frozenAfter,
        matchId: null,
        reason: `终止拍卖释放冻结：${reason}`,
        createdByUid: context.uid,
        actorType: 'admin',
        actorId: context.uid,
        requestId: context.requestId,
        schemaVersion: 1,
        createdAt: now,
        updatedAt: now
      })
    }
    for (const account of accounts) {
      await transaction.collection('auction_teams').doc(account._id).update({
        frozenPoints: 0,
        version: (account.version || 0) + 1,
        updatedAt: now
      })
    }
    for (const lot of lots.filter((item) => ACTIVE_LOT_STATUSES.includes(item.status))) {
      await transaction.collection('auction_lots').doc(lot._id).update({
        status: 'cancelled',
        cancelReason: reason,
        cancelledAt: now,
        updatedAt: now,
        version: (lot.version || 0) + 1
      })
    }
    await transaction.collection('auction_sessions').doc(sessionId).update({
      status: 'cancelled',
      currentLotId: null,
      cancelReason: reason,
      cancelledAt: now,
      terminatedAt: now,
      terminatedByUid: context.uid,
      pausedAt: null,
      version: (session.version || 0) + 1,
      updatedAt: now
    })
    await live.removePublicProjection(transaction, sessionId)
    await transaction.commit()
    const releasedPoints = activeBids.reduce((total, bid) => total + bid.amount, 0)
    await audit(context.db, context, 'terminateAuctionSession', 'auctionSession', sessionId, ['status', 'cancelReason', 'frozenPoints'], {
      reason,
      releasedPoints,
      cancelledBidCount: activeBids.length
    })
    await recordEvent(context.db, context, sessionId, 'session_terminated', session, {
      ...session,
      status: 'cancelled',
      currentLotId: null,
      cancelReason: reason,
      cancelledAt: now
    })
    return {
      sessionId,
      status: 'cancelled',
      releasedPoints,
      cancelledBidCount: activeBids.length,
      cancelledLotCount: lots.filter((item) => ACTIVE_LOT_STATUSES.includes(item.status)).length
    }
  } catch (error) {
    await rollbackTransaction(transaction, error.message)
    throw error
  }
}

module.exports = { terminateAuctionSession }
