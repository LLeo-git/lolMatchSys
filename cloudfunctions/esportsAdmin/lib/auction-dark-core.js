const { ApiError, findById, requiredString, rollbackTransaction, toIso } = require('./shared')
const open = require('./auction-open-core')
const live = require('./auction-live-projection')

function isDuplicateKey(error) {
  return error && (error.code === 'DUPLICATE_KEY' || error.code === 'ALREADY_EXISTS'
    || /E11000|duplicate key/i.test(String(error.message || '')))
}

function mapDarkLot(lot, viewer = {}) {
  const result = {
    id: lot._id,
    sessionId: lot.sessionId,
    playerId: lot.playerId,
    profile: lot.playerSnapshot,
    round: lot.round,
    status: lot.status,
    startPrice: lot.startPrice,
    endAt: toIso(lot.endAt),
    reverseEndAt: toIso(lot.reverseEndAt),
    pausedAt: toIso(lot.pausedAt),
    pausedRemainingMs: lot.pausedRemainingMs || 0,
    settledAt: toIso(lot.settledAt),
    version: lot.version || 0
  }
  if (viewer.admin) {
    Object.assign(result, {
      currentBidId: lot.currentBidId || null,
      currentTeamId: lot.currentTeamId || null,
      currentTeamName: lot.currentTeamNameSnapshot || '',
      currentAmount: lot.currentAmount || 0,
      soldAmount: lot.soldAmount || 0,
      reverseCandidateTeamIds: lot.reverseCandidateTeamIds || [],
      reverseAmount: lot.reverseAmount || 0,
      unsoldReason: lot.unsoldReason || ''
    })
  } else {
    result.won = lot.status === 'sold' && lot.currentTeamId === viewer.teamId
    if (viewer.ownBid) {
      result.ownBid = { id: viewer.ownBid._id, amount: viewer.ownBid.amount, status: viewer.ownBid.status }
    }
  }
  return result
}

async function darkLots(db, sessionId) {
  const result = await db.collection('auction_lots').where({ sessionId, round: 2 }).limit(1000).get()
  return result.data.sort((a, b) => a.auctionOrder - b.auctionOrder)
}

async function advanceDarkLot(db, session, now, keepCurrentLotId) {
  if (keepCurrentLotId) return { currentLotId: keepCurrentLotId }
  const lots = await darkLots(db, session._id)
  const next = lots.find((lot) => lot.status === 'waiting')
  if (!next) return { currentLotId: null }
  await db.collection('auction_lots').doc(next._id).update({
    status: 'dark_auction',
    startedAt: now,
    endAt: now + session.config.darkDurationSec * 1000,
    version: (next.version || 0) + 1,
    updatedAt: now
  })
  return { currentLotId: next._id }
}

async function bidsForLot(db, lotId) {
  const result = await db.collection('auction_bids').where({ lotId }).limit(1000).get()
  return result.data
}

function activeBids(bids) {
  return bids.filter((bid) => ['leading', 'reverse_candidate'].includes(bid.status))
}

async function releaseBid(transaction, context, sessionId, lotId, bid, now) {
  const account = await findById(transaction, 'auction_teams', open.auctionId('ateam', [sessionId, bid.teamId]))
  if (!account || (account.frozenPoints || 0) < bid.amount) {
    throw new ApiError('INVALID_STATE', '暗标报价冻结积分异常')
  }
  const frozenAfter = (account.frozenPoints || 0) - bid.amount
  await transaction.collection('auction_teams').doc(account._id).update({
    frozenPoints: frozenAfter,
    version: (account.version || 0) + 1,
    updatedAt: now
  })
  await transaction.collection('auction_bids').doc(bid._id).update({ status: 'outbid', updatedAt: now })
  const eventKey = `dark_release_settlement:${bid._id}`
  await transaction.collection('auction_point_ledger').doc(open.auctionId('apoint', [eventKey])).create({
    eventKey,
    sessionId,
    teamId: bid.teamId,
    lotId,
    bidId: bid._id,
    type: 'dark_release',
    deltaPoints: 0,
    deltaFrozen: -bid.amount,
    totalAfter: account.totalPoints || 0,
    frozenAfter,
    matchId: null,
    reason: '暗标未成交释放冻结',
    ...open.actor(context),
    requestId: context.requestId,
    schemaVersion: 1,
    createdAt: now,
    updatedAt: now
  })
}

async function sellLot(transaction, context, session, lot, bids, winningBid, now) {
  const account = await findById(transaction, 'auction_teams', open.auctionId('ateam', [session._id, winningBid.teamId]))
  if (!account) throw new ApiError('NOT_FOUND', '成交战队账户不存在')
  if ((account.acquiredCount || 0) >= account.rosterSize) throw new ApiError('TEAM_FULL', '成交战队剩余名额不足')
  const amount = winningBid.amount
  const totalAfter = (account.totalPoints || 0) - amount
  const frozenAfter = (account.frozenPoints || 0) - amount
  if (totalAfter < 0 || frozenAfter < 0) throw new ApiError('INVALID_STATE', '成交账户积分状态异常')
  await transaction.collection('auction_teams').doc(account._id).update({
    totalPoints: totalAfter,
    frozenPoints: frozenAfter,
    acquiredCount: (account.acquiredCount || 0) + 1,
    version: (account.version || 0) + 1,
    updatedAt: now
  })
  await transaction.collection('auction_bids').doc(winningBid._id).update({ status: 'won', updatedAt: now })
  for (const bid of activeBids(bids)) {
    if (bid._id !== winningBid._id) await releaseBid(transaction, context, session._id, lot._id, bid, now)
  }
  const eventKey = `sale_debit:${lot._id}`
  await transaction.collection('auction_point_ledger').doc(open.auctionId('apoint', [eventKey])).create({
    eventKey,
    sessionId: session._id,
    teamId: account.teamId,
    lotId: lot._id,
    bidId: winningBid._id,
    type: 'sale_debit',
    deltaPoints: -amount,
    deltaFrozen: -amount,
    totalAfter,
    frozenAfter,
    matchId: null,
    reason: '暗标成交扣款',
    ...open.actor(context),
    requestId: context.requestId,
    schemaVersion: 1,
    createdAt: now,
    updatedAt: now
  })
  await transaction.collection('auction_roster').doc(open.auctionId('aroster', [session._id, lot.playerId])).create({
    sessionId: session._id,
    tournamentId: session.tournamentId,
    teamId: account.teamId,
    playerId: lot.playerId,
    lotId: lot._id,
    bidId: winningBid._id,
    price: amount,
    status: 'reserved',
    profileSnapshot: lot.playerSnapshot,
    schemaVersion: 1,
    createdAt: now,
    updatedAt: now
  })
  return {
    status: 'sold',
    currentBidId: winningBid._id,
    currentTeamId: account.teamId,
    currentTeamNameSnapshot: account.teamNameSnapshot,
    currentAmount: amount,
    soldTeamId: account.teamId,
    soldAmount: amount,
    settledAt: now,
    reverseCandidateTeamIds: [],
    version: (lot.version || 0) + 1,
    updatedAt: now
  }
}

async function maybeComplete(db, context, sessionId) {
  const now = open.nowFor(context)
  const transaction = await db.startTransaction()
  try {
    const session = await findById(transaction, 'auction_sessions', sessionId)
    if (!session || session.status !== 'dark_auction') {
      await rollbackTransaction(transaction, 'dark-session-not-active')
      return false
    }
    const lots = await darkLots(transaction, sessionId)
    if (!lots.length || session.currentLotId || lots.some((lot) => !['sold', 'unsold'].includes(lot.status))) {
      await rollbackTransaction(transaction, 'dark-lots-not-finished')
      return false
    }
    await transaction.collection('auction_sessions').doc(sessionId).update({
      status: 'completed', completedAt: now, version: (session.version || 0) + 1, updatedAt: now
    })
    await live.syncPublicProjection(transaction, sessionId, now)
    await transaction.commit()
    await open.writeHistory(db, context, 'completeAuctionSession', sessionId, ['status', 'completedAt'], session, {
      ...session, status: 'completed', completedAt: now
    }, undefined, 'auctionSession')
    return true
  } catch (error) {
    await rollbackTransaction(transaction, error.message)
    throw error
  }
}

async function settleDarkLot(db, context, sessionId, lotId, options = {}) {
  const now = open.nowFor(context)
  const transaction = await db.startTransaction()
  try {
    const [session, lot] = await Promise.all([
      findById(transaction, 'auction_sessions', sessionId),
      findById(transaction, 'auction_lots', lotId)
    ])
    if (!session || !lot || lot.sessionId !== sessionId || lot.round !== 2) throw new ApiError('NOT_FOUND', '暗标拍品不存在')
    if (['sold', 'unsold'].includes(lot.status)) {
      await rollbackTransaction(transaction, 'duplicate-dark-settlement')
      return { lot: mapDarkLot(lot, { admin: context.actorType === 'admin' }), duplicate: true }
    }
    if (session.status !== 'dark_auction') throw new ApiError('INVALID_STATE', '场次不在暗标阶段')
    if (session.pausedAt || lot.pausedAt) throw new ApiError('INVALID_STATE', '拍卖已暂停，请先恢复')
    const bids = await bidsForLot(transaction, lotId)
    const active = activeBids(bids)
    let update
    if (lot.status === 'pending_reverse') {
      const legacyReverseExpired = !session.darkSequential && lot.reverseEndAt && now >= lot.reverseEndAt
      if (!options.forceUnsold && !legacyReverseExpired) {
        throw new ApiError('REVERSE_ACTIVE', session.darkSequential ? '反选不再自动超时，请等待选手选择或由拍卖师手动处理' : '反选尚未截止')
      }
      for (const bid of active) await releaseBid(transaction, context, sessionId, lotId, bid, now)
      update = {
        status: 'unsold', unsoldReason: options.forceUnsold ? 'admin_unclaimed' : 'reverse_timeout', settledAt: now,
        version: (lot.version || 0) + 1, updatedAt: now
      }
    } else if (lot.status === 'dark_auction') {
      if (now < lot.endAt) throw new ApiError('AUCTION_ACTIVE', '暗标尚未截止')
      const eligible = []
      for (const bid of active) {
        const account = await findById(transaction, 'auction_teams', open.auctionId('ateam', [sessionId, bid.teamId]))
        if (account && (account.acquiredCount || 0) < account.rosterSize) eligible.push(bid)
      }
      const highest = eligible.length ? Math.max(...eligible.map((bid) => bid.amount)) : 0
      const winners = eligible.filter((bid) => bid.amount === highest)
      if (winners.length === 1) {
        update = await sellLot(transaction, context, session, lot, bids, winners[0], now)
      } else if (winners.length > 1) {
        const candidateIds = new Set(winners.map((bid) => bid._id))
        for (const bid of active) {
          if (candidateIds.has(bid._id)) {
            await transaction.collection('auction_bids').doc(bid._id).update({ status: 'reverse_candidate', updatedAt: now })
          } else {
            await releaseBid(transaction, context, sessionId, lotId, bid, now)
          }
        }
        update = {
          status: 'pending_reverse',
          reverseCandidateTeamIds: winners.map((bid) => bid.teamId),
          reverseAmount: highest,
          reverseEndAt: session.darkSequential ? null : now + (session.config.reverseDurationSec || 30) * 1000,
          version: (lot.version || 0) + 1,
          updatedAt: now
        }
      } else {
        for (const bid of active) await releaseBid(transaction, context, sessionId, lotId, bid, now)
        update = {
          status: 'unsold', unsoldReason: active.length ? 'no_eligible_bids' : 'no_bids', settledAt: now,
          version: (lot.version || 0) + 1, updatedAt: now
        }
      }
    } else {
      throw new ApiError('INVALID_STATE', '暗标拍品状态无效')
    }
    await transaction.collection('auction_lots').doc(lotId).update(update)
    const advance = session.darkSequential
      ? update.status === 'pending_reverse'
        ? { currentLotId: lotId }
        : await advanceDarkLot(transaction, session, now)
      : { currentLotId: null }
    await transaction.collection('auction_sessions').doc(sessionId).update({
      currentLotId: advance.currentLotId,
      version: (session.version || 0) + 1,
      updatedAt: now
    })
    await live.syncPublicProjection(transaction, sessionId, now)
    await transaction.commit()
    const after = { ...lot, ...update }
    await open.writeHistory(db, context, 'settleDarkAuctionLot', lotId, ['status', 'soldTeamId', 'reverseCandidateTeamIds', 'frozenPoints'], lot, after)
    await maybeComplete(db, context, sessionId)
    return { lot: mapDarkLot(after, { admin: context.actorType === 'admin' }), duplicate: false }
  } catch (error) {
    await rollbackTransaction(transaction, error.message)
    throw error
  }
}

async function processExpired(db, context, sessionId) {
  const session = await findById(db, 'auction_sessions', sessionId)
  if (!session || session.status !== 'dark_auction') return
  const now = open.nowFor(context)
  const lots = await darkLots(db, sessionId)
  for (const lot of lots) {
    if (lot.status === 'dark_auction' && !lot.pausedAt && now >= lot.endAt) {
      await settleDarkLot(db, context, sessionId, lot._id)
    } else if (!session.darkSequential && lot.status === 'pending_reverse' && !lot.pausedAt && lot.reverseEndAt && now >= lot.reverseEndAt) {
      await settleDarkLot(db, context, sessionId, lot._id)
    }
  }
  await maybeComplete(db, context, sessionId)
}

async function darkOverview(data, context, admin) {
  const sessionId = requiredString(data.sessionId, '拍卖场次', 128)
  let captain = null
  if (!admin) captain = await open.captainAccount(context.db, sessionId, context.playerId)
  if (!context.skipAutoSettle) await processExpired(context.db, context, sessionId)
  if (!admin) captain = await open.captainAccount(context.db, sessionId, context.playerId)
  const session = await findById(context.db, 'auction_sessions', sessionId)
  if (!session) throw new ApiError('NOT_FOUND', '拍卖场次不存在')
  const lots = await darkLots(context.db, sessionId)
  const result = {
    session: open.mapSession(session),
    counts: {
      darkBidding: lots.filter((lot) => lot.status === 'dark_auction').length,
      waiting: lots.filter((lot) => lot.status === 'waiting').length,
      pendingReverse: lots.filter((lot) => lot.status === 'pending_reverse').length,
      sold: lots.filter((lot) => lot.status === 'sold').length,
      unsold: lots.filter((lot) => lot.status === 'unsold').length
    },
    progress: {
      current: lots.filter((lot) => ['sold', 'unsold'].includes(lot.status)).length + (session.currentLotId ? 1 : 0),
      total: lots.length
    }
  }
  if (admin) {
    const accounts = await context.db.collection('auction_teams').where({ sessionId }).orderBy('createdAt', 'asc').limit(100).get()
    result.lots = lots.map((lot) => mapDarkLot(lot, { admin: true }))
    result.teams = accounts.data.map(open.mapAccount)
  } else {
    const ownBids = await context.db.collection('auction_bids')
      .where({ sessionId, teamId: captain.teamId }).orderBy('createdAt', 'desc').limit(1000).get()
    result.lots = lots.map((lot) => mapDarkLot(lot, {
      teamId: captain.teamId,
      ownBid: ownBids.data.find((bid) => bid.lotId === lot._id && bid.status !== 'replaced')
        || ownBids.data.find((bid) => bid.lotId === lot._id)
    }))
    result.team = open.mapAccount(captain)
    result.funding = open.fundingFor(session, captain)
  }
  return result
}

async function startDark(data, context) {
  const sessionId = requiredString(data.sessionId, '拍卖场次', 128)
  const existing = await findById(context.db, 'auction_sessions', sessionId)
  if (existing && ['dark_auction', 'completed'].includes(existing.status)) return darkOverview(data, context, true)
  const now = open.nowFor(context)
  const transaction = await context.db.startTransaction()
  try {
    const session = await findById(transaction, 'auction_sessions', sessionId)
    if (!session || session.status !== 'open_auction' || session.currentLotId) {
      throw new ApiError('INVALID_STATE', '明标尚未全部结算，不能进入暗标')
    }
    const openLotsResult = await transaction.collection('auction_lots').where({ sessionId, round: 1 }).limit(1000).get()
    const openLots = openLotsResult.data
    if (!openLots.length || openLots.some((lot) => !['sold', 'open_unsold'].includes(lot.status))) {
      throw new ApiError('INVALID_STATE', '仍有明标拍品未完成')
    }
    const candidates = openLots.filter((lot) => lot.status === 'open_unsold').sort((a, b) => a.auctionOrder - b.auctionOrder)
    if (!candidates.length) {
      await transaction.collection('auction_sessions').doc(sessionId).update({
        status: 'completed', completedAt: now, version: (session.version || 0) + 1, updatedAt: now
      })
      await live.syncPublicProjection(transaction, sessionId, now)
    await transaction.commit()
      await open.writeHistory(context.db, context, 'completeAuctionSession', sessionId, ['status', 'completedAt'], session, {
        ...session, status: 'completed', completedAt: now
      }, undefined, 'auctionSession')
      return darkOverview(data, context, true)
    }
    const documents = candidates.map((lot, index) => ({
      _id: open.auctionId('alot', [sessionId, lot.playerId, '2']),
      sessionId,
      tournamentId: session.tournamentId,
      playerId: lot.playerId,
      playerSnapshot: lot.playerSnapshot,
      round: 2,
      auctionOrder: lot.auctionOrder,
      status: index === 0 ? 'dark_auction' : 'waiting',
      startPrice: session.config.darkStartPrice,
      currentBidId: null,
      currentTeamId: null,
      currentTeamNameSnapshot: '',
      currentAmount: 0,
      reverseCandidateTeamIds: [],
      reverseAmount: 0,
      startedAt: index === 0 ? now : null,
      endAt: index === 0 ? now + session.config.darkDurationSec * 1000 : null,
      reverseEndAt: null,
      settledAt: null,
      version: index === 0 ? 1 : 0,
      schemaVersion: 1,
      createdAt: now,
      updatedAt: now
    }))
    for (const document of documents) await transaction.collection('auction_lots').doc(document._id).create(document)
    await transaction.collection('auction_sessions').doc(sessionId).update({
      status: 'dark_auction', darkStartedAt: now, darkSequential: true, currentLotId: documents[0]._id, version: (session.version || 0) + 1, updatedAt: now
    })
    await live.syncPublicProjection(transaction, sessionId, now)
    await transaction.commit()
    await open.writeHistory(context.db, context, 'startDarkAuction', sessionId, ['status', 'darkStartedAt'], session, {
      ...session, status: 'dark_auction', darkStartedAt: now
    }, { count: documents.length }, 'auctionSession')
    return darkOverview(data, context, true)
  } catch (error) {
    await rollbackTransaction(transaction, error.message)
    throw error
  }
}

async function placeDarkBid(data, context) {
  const sessionId = requiredString(data.sessionId, '拍卖场次', 128)
  const lotId = requiredString(data.lotId, '暗标拍品', 128)
  const clientActionId = requiredString(data.clientActionId, 'clientActionId', 128)
  const amount = open.amountValue(data.amount, '暗标出价', 1)
  const bidId = open.auctionId('abid', [context.playerId, clientActionId])
  const now = open.nowFor(context)
  const transaction = await context.db.startTransaction()
  try {
    const account = await open.captainAccount(transaction, sessionId, context.playerId)
    const duplicate = await findById(transaction, 'auction_bids', bidId)
    if (duplicate) {
      if (duplicate.sessionId !== sessionId || duplicate.lotId !== lotId) throw new ApiError('CONFLICT', 'clientActionId 已用于其他报价')
      await rollbackTransaction(transaction, 'duplicate-dark-bid')
      return { bid: open.mapBid(duplicate), duplicate: true }
    }
    const [session, lot] = await Promise.all([
      findById(transaction, 'auction_sessions', sessionId),
      findById(transaction, 'auction_lots', lotId)
    ])
    if (!session || !lot || lot.sessionId !== sessionId || lot.round !== 2) throw new ApiError('NOT_FOUND', '暗标拍品不存在')
    if (session.status !== 'dark_auction' || lot.status !== 'dark_auction'
      || (session.darkSequential && session.currentLotId !== lotId)) {
      throw new ApiError('INVALID_STATE', '请等待当前暗标拍品上架')
    }
    if (session.pausedAt || lot.pausedAt) throw new ApiError('INVALID_STATE', '拍卖已暂停，请等待拍卖师恢复')
    if (now >= lot.endAt) throw new ApiError('AUCTION_ENDED', '暗标已截止，请刷新结果')
    const minimum = Math.max(1, lot.startPrice)
    if (amount < minimum) throw new ApiError('BID_TOO_LOW', `暗标出价不得低于 ${minimum}w`)
    const previousResult = await transaction.collection('auction_bids').where({ lotId, teamId: account.teamId, status: 'leading' }).limit(1).get()
    const previous = previousResult.data[0] || null
    const otherFrozen = (account.frozenPoints || 0) - (previous ? previous.amount : 0)
    const funding = open.fundingFor(session, account, otherFrozen)
    if (amount > funding.maxBid) throw new ApiError('INSUFFICIENT_FUNDS', `考虑其他暗标和保底资金后，本次最高可出 ${funding.maxBid}w`)
    const document = {
      _id: bidId,
      clientActionId: bidId,
      sessionId,
      lotId,
      teamId: account.teamId,
      captainPlayerId: context.playerId,
      teamNameSnapshot: account.teamNameSnapshot,
      amount,
      status: 'leading',
      schemaVersion: 1,
      createdAt: now,
      updatedAt: now
    }
    await transaction.collection('auction_bids').doc(bidId).create(document)
    if (previous) await transaction.collection('auction_bids').doc(previous._id).update({ status: 'replaced', updatedAt: now })
    const previousAmount = previous ? previous.amount : 0
    const frozenAfter = (account.frozenPoints || 0) + amount - previousAmount
    await transaction.collection('auction_teams').doc(account._id).update({
      frozenPoints: frozenAfter, version: (account.version || 0) + 1, updatedAt: now
    })
    const eventKey = `dark_bid_freeze:${bidId}`
    await transaction.collection('auction_point_ledger').doc(open.auctionId('apoint', [eventKey])).create({
      eventKey,
      sessionId,
      teamId: account.teamId,
      lotId,
      bidId,
      type: amount >= previousAmount ? 'dark_freeze' : 'dark_release',
      deltaPoints: 0,
      deltaFrozen: amount - previousAmount,
      totalAfter: account.totalPoints || 0,
      frozenAfter,
      matchId: null,
      reason: previous ? '修改暗标报价并调整冻结' : '暗标报价冻结',
      ...open.actor(context),
      requestId: context.requestId,
      schemaVersion: 1,
      createdAt: now,
      updatedAt: now
    })
    await transaction.collection('auction_lots').doc(lotId).update({ version: (lot.version || 0) + 1, updatedAt: now })
    await transaction.commit()
    await open.writeHistory(context.db, context, 'placeDarkAuctionBid', lotId, ['version', 'frozenPoints'], lot, {
      ...lot, version: (lot.version || 0) + 1
    }, { bidId, teamId: account.teamId, amount })
    return {
      bid: open.mapBid(document),
      funding: open.fundingFor(session, { ...account, frozenPoints: frozenAfter }, frozenAfter - amount),
      duplicate: false
    }
  } catch (error) {
    await rollbackTransaction(transaction, error.message)
    if (isDuplicateKey(error)) {
      const duplicate = await findById(context.db, 'auction_bids', bidId)
      if (duplicate) return { bid: open.mapBid(duplicate), duplicate: true }
    }
    throw error
  }
}

async function reverseChoices(data, context) {
  const sessionId = requiredString(data.sessionId, '拍卖场次', 128)
  const player = await findById(context.db, 'esports_players', context.playerId)
  if (!player || player.loggedOutAt) throw new ApiError('UNAUTHENTICATED', '请先登录')
  if (!context.skipAutoSettle) await processExpired(context.db, context, sessionId)
  const result = await context.db.collection('auction_lots')
    .where({ sessionId, playerId: context.playerId, round: 2, status: 'pending_reverse' }).limit(100).get()
  const items = []
  for (const lot of result.data) {
    const teams = []
    for (const teamId of lot.reverseCandidateTeamIds || []) {
      const account = await findById(context.db, 'auction_teams', open.auctionId('ateam', [sessionId, teamId]))
      if (account && (account.acquiredCount || 0) < account.rosterSize) {
        teams.push({ teamId, teamName: account.teamNameSnapshot, amount: lot.reverseAmount })
      }
    }
    items.push({ lotId: lot._id, reverseEndAt: toIso(lot.reverseEndAt), pausedAt: toIso(lot.pausedAt), pausedRemainingMs: lot.pausedRemainingMs || 0, teams })
  }
  return { items }
}

async function reverseLot(data, context) {
  const sessionId = requiredString(data.sessionId, '拍卖场次', 128)
  const lotId = requiredString(data.lotId, '暗标拍品', 128)
  const teamId = requiredString(data.teamId, '选择战队', 128)
  const now = open.nowFor(context)
  const transaction = await context.db.startTransaction()
  try {
    const player = await findById(transaction, 'esports_players', context.playerId)
    if (!player || player.loggedOutAt) throw new ApiError('UNAUTHENTICATED', '请先登录')
    const [session, lot] = await Promise.all([
      findById(transaction, 'auction_sessions', sessionId),
      findById(transaction, 'auction_lots', lotId)
    ])
    if (!session || !lot || lot.sessionId !== sessionId || lot.round !== 2) throw new ApiError('NOT_FOUND', '暗标拍品不存在')
    if (lot.playerId !== context.playerId) throw new ApiError('FORBIDDEN', '只有被拍选手可以反选')
    if (lot.status === 'sold' && lot.soldTeamId === teamId) {
      await rollbackTransaction(transaction, 'duplicate-reverse-choice')
      return { lot: mapDarkLot(lot, { teamId }), duplicate: true }
    }
    if (lot.status !== 'pending_reverse') throw new ApiError('INVALID_STATE', '该拍品不在反选阶段')
    if (session.pausedAt || lot.pausedAt) throw new ApiError('INVALID_STATE', '拍卖已暂停，请等待拍卖师恢复')
    if (!session.darkSequential && lot.reverseEndAt && now >= lot.reverseEndAt) throw new ApiError('AUCTION_ENDED', '反选已截止')
    if (!(lot.reverseCandidateTeamIds || []).includes(teamId)) throw new ApiError('FORBIDDEN', '该战队不在可反选名单中')
    const account = await findById(transaction, 'auction_teams', open.auctionId('ateam', [sessionId, teamId]))
    if (!account || (account.acquiredCount || 0) >= account.rosterSize) throw new ApiError('TEAM_FULL', '该战队剩余名额不足，请选择其他候选战队')
    const bids = await bidsForLot(transaction, lotId)
    const winningBid = bids.find((bid) => bid.teamId === teamId && bid.status === 'reverse_candidate')
    if (!winningBid) throw new ApiError('INVALID_STATE', '候选战队报价状态异常')
    const update = await sellLot(transaction, context, session, lot, bids, winningBid, now)
    await transaction.collection('auction_lots').doc(lotId).update(update)
    const advance = session.darkSequential ? await advanceDarkLot(transaction, session, now) : { currentLotId: null }
    await transaction.collection('auction_sessions').doc(sessionId).update({
      currentLotId: advance.currentLotId,
      version: (session.version || 0) + 1,
      updatedAt: now
    })
    await live.syncPublicProjection(transaction, sessionId, now)
    await transaction.commit()
    const after = { ...lot, ...update }
    await open.writeHistory(context.db, context, 'selectAuctionTeam', lotId, ['status', 'soldTeamId', 'frozenPoints'], lot, after, { teamId })
    await maybeComplete(context.db, context, sessionId)
    return { lot: mapDarkLot(after, { teamId }), duplicate: false }
  } catch (error) {
    await rollbackTransaction(transaction, error.message)
    throw error
  }
}

async function markDarkLotUnsold(data, context) {
  const sessionId = requiredString(data.sessionId, '拍卖场次', 128)
  const lotId = requiredString(data.lotId, '暗标拍品', 128)
  return settleDarkLot(context.db, context, sessionId, lotId, { forceUnsold: true })
}

module.exports = {
  getAdminDarkOverview: (data, context) => darkOverview(data, context, true),
  getCaptainDarkOverview: (data, context) => darkOverview(data, context, false),
  mapDarkLot,
  markDarkLotUnsold,
  placeDarkBid,
  processExpired,
  reverseChoices,
  reverseLot,
  settleDarkAuction: (data, context) => darkOverview(data, context, true),
  settleDarkLot,
  startDark
}
