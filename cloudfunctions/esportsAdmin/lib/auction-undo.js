const { ApiError, findById, requiredString, rollbackTransaction } = require('./shared')
const open = require('./auction-open-core')
const live = require('./auction-live-projection')

async function createLedger(db, context, sessionId, lotId, bidId, eventKey, teamId, type, deltaFrozen, totalAfter, frozenAfter, reason, now) {
  await db.collection('auction_point_ledger').doc(open.auctionId('apoint', [eventKey])).create({
    eventKey,
    sessionId,
    teamId,
    lotId,
    bidId,
    type,
    deltaPoints: 0,
    deltaFrozen,
    totalAfter,
    frozenAfter,
    matchId: null,
    reason,
    createdByUid: context.uid,
    requestId: context.requestId,
    schemaVersion: 1,
    createdAt: now,
    updatedAt: now
  })
}

async function undoAuctionBid(data, context) {
  const sessionId = requiredString(data.sessionId, '拍卖场次', 128)
  const lotId = requiredString(data.lotId, '拍品', 128)
  const reason = requiredString(data.reason, '撤销原因', 200)
  const now = open.nowFor(context)
  const transaction = await context.db.startTransaction()
  try {
    const session = await findById(transaction, 'auction_sessions', sessionId)
    const lot = await findById(transaction, 'auction_lots', lotId)
    if (!session || !lot || lot.sessionId !== sessionId) throw new ApiError('NOT_FOUND', '拍品不存在')
    if (!['open_auction', 'dark_auction'].includes(session.status)) throw new ApiError('INVALID_STATE', '当前场次不能撤销报价')
    if (session.pausedAt || lot.pausedAt) throw new ApiError('INVALID_STATE', '请先恢复拍卖再撤销')
    if (session.currentLotId !== lotId || !['open_bidding', 'dark_auction'].includes(lot.status)) {
      throw new ApiError('INVALID_STATE', '已成交、已截止或反选中的拍品不能撤销')
    }
    if (now >= lot.endAt) throw new ApiError('AUCTION_ENDED', '拍品已经截止，请先结算')
    if (!lot.currentBidId) throw new ApiError('INVALID_STATE', '当前没有可撤销的报价')
    const latest = await findById(transaction, 'auction_bids', lot.currentBidId)
    if (!latest || latest.status !== 'leading') throw new ApiError('INVALID_STATE', '当前报价状态不允许撤销')
    const latestAccount = await findById(transaction, 'auction_teams', open.auctionId('ateam', [sessionId, latest.teamId]))
    if (!latestAccount || (latestAccount.frozenPoints || 0) < latest.amount) {
      throw new ApiError('INVALID_STATE', '被撤销报价的冻结积分异常')
    }
    const history = await transaction.collection('auction_bids')
      .where({ lotId }).orderBy('createdAt', 'desc').limit(50).get()
    const previous = history.data.find((bid) => bid._id !== latest._id && bid.status === 'outbid') || null
    const previousAccount = previous
      ? await findById(transaction, 'auction_teams', open.auctionId('ateam', [sessionId, previous.teamId]))
      : null
    const sameAccount = previous && previous.teamId === latest.teamId
    const latestFrozenAfter = (latestAccount.frozenPoints || 0) - latest.amount + (sameAccount ? previous.amount : 0)
    if (latestFrozenAfter < 0) throw new ApiError('INVALID_STATE', '撤销后的冻结积分异常')
    await transaction.collection('auction_bids').doc(latest._id).update({
      status: 'revoked', revokedReason: reason, revokedAt: now, revokedByUid: context.uid, updatedAt: now
    })
    if (previous) {
      await transaction.collection('auction_bids').doc(previous._id).update({ status: 'leading', updatedAt: now })
      if (!sameAccount) {
        if (!previousAccount) throw new ApiError('NOT_FOUND', '原领先战队账户不存在')
        await transaction.collection('auction_teams').doc(previousAccount._id).update({
          frozenPoints: (previousAccount.frozenPoints || 0) + previous.amount,
          version: (previousAccount.version || 0) + 1,
          updatedAt: now
        })
      }
    }
    await transaction.collection('auction_teams').doc(latestAccount._id).update({
      frozenPoints: latestFrozenAfter,
      version: (latestAccount.version || 0) + 1,
      updatedAt: now
    })
    await createLedger(transaction, context, sessionId, lotId, latest._id, `bid_undo:${latest._id}`, latest.teamId, 'bid_undo', latestFrozenAfter - (latestAccount.frozenPoints || 0), latestAccount.totalPoints || 0, latestFrozenAfter, reason, now)
    if (previous && !sameAccount) {
      await createLedger(transaction, context, sessionId, lotId, latest._id, `bid_restore:${latest._id}`, previous.teamId, 'bid_restore', previous.amount, previousAccount.totalPoints || 0, (previousAccount.frozenPoints || 0) + previous.amount, `恢复上一手报价：${reason}`, now)
    }
    const update = {
      currentBidId: previous ? previous._id : null,
      currentTeamId: previous ? previous.teamId : null,
      currentTeamNameSnapshot: previous ? previous.teamNameSnapshot : '',
      currentAmount: previous ? previous.amount : 0,
      endAt: now + session.config.extensionSec * 1000,
      version: (lot.version || 0) + 1,
      updatedAt: now
    }
    await transaction.collection('auction_lots').doc(lotId).update(update)
    if (lot.round === 1) await live.syncPublicProjection(transaction, sessionId, now)
    await transaction.commit()
    await open.writeHistory(context.db, context, 'undoAuctionBid', lotId, ['currentBidId', 'currentAmount', 'frozenPoints', 'revokedReason'], lot, { ...lot, ...update }, { revokedBidId: latest._id, restoredBidId: previous?._id || null, reason })
    return { lot: open.mapLot({ ...lot, ...update }, { admin: true }), revokedBidId: latest._id, restoredBidId: previous?._id || null }
  } catch (error) {
    await rollbackTransaction(transaction, error.message)
    throw error
  }
}

module.exports = { undoAuctionBid }
