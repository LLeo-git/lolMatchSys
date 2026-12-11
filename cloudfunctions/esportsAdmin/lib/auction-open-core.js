const crypto = require('node:crypto')
const { ApiError, findById, requiredString, rollbackTransaction, toIso } = require('./shared')
const live = require('./auction-live-projection')

function auctionId(prefix, values) {
  return `${prefix}_${crypto.createHash('sha256').update(values.join(':')).digest('hex').slice(0, 32)}`
}

function nowFor(context) {
  return Number.isSafeInteger(context.now) ? context.now : Date.now()
}

function actor(context) {
  if (context.actorType === 'system') return { actorType: 'system', actorId: 'auction-scheduler' }
  return context.actorType === 'admin'
    ? { actorType: 'admin', actorId: context.uid }
    : { actorType: 'player', actorId: context.playerId }
}

function isDuplicateKey(error) {
  return error && (error.code === 'DUPLICATE_KEY' || error.code === 'ALREADY_EXISTS'
    || /E11000|duplicate key/i.test(String(error.message || '')))
}

function amountValue(value, name, min = 0) {
  if (!Number.isInteger(value) || value < min || value > 1000000000) {
    throw new ApiError('VALIDATION_ERROR', `${name}必须是 ${min} 到 1000000000 之间的整数`)
  }
  return value
}

function page(data) {
  const offset = data.offset === undefined ? 0 : amountValue(data.offset, 'offset', 0)
  const limit = data.limit === undefined ? 20 : amountValue(data.limit, 'limit', 1)
  if (limit > 100) throw new ApiError('VALIDATION_ERROR', 'limit 不能超过 100')
  return { offset, limit }
}

function mapSession(document) {
  return {
    id: document._id,
    tournamentId: document.tournamentId,
    name: document.name,
    status: document.status,
    config: document.config,
    currentLotId: document.currentLotId || null,
    pausedAt: toIso(document.pausedAt),
    startedAt: toIso(document.startedAt),
    updatedAt: toIso(document.updatedAt)
  }
}

function mapAccount(document) {
  return {
    id: document._id,
    sessionId: document.sessionId,
    teamId: document.teamId,
    captainPlayerId: document.captainPlayerId,
    teamName: document.teamNameSnapshot,
    totalPoints: document.totalPoints || 0,
    frozenPoints: document.frozenPoints || 0,
    availablePoints: (document.totalPoints || 0) - (document.frozenPoints || 0),
    rosterSize: document.rosterSize,
    acquiredCount: document.acquiredCount || 0,
    version: document.version || 0
  }
}

function mapLot(document, viewer = {}) {
  const result = {
    id: document._id,
    sessionId: document.sessionId,
    playerId: document.playerId,
    profile: document.playerSnapshot,
    round: document.round,
    status: document.status,
    startPrice: document.startPrice,
    currentBidId: document.currentBidId || null,
    currentAmount: document.currentAmount || 0,
    endAt: toIso(document.endAt),
    pausedAt: toIso(document.pausedAt),
    pausedRemainingMs: document.pausedRemainingMs || 0,
    startedAt: toIso(document.startedAt),
    settledAt: toIso(document.settledAt),
    version: document.version || 0
  }
  if (viewer.admin) {
    result.currentTeamId = document.currentTeamId || null
    result.currentTeamName = document.currentTeamNameSnapshot || ''
    result.soldAmount = document.soldAmount || 0
  } else {
    result.leading = Boolean(document.currentTeamId && document.currentTeamId === viewer.teamId)
    result.won = document.status === 'sold' && document.currentTeamId === viewer.teamId
  }
  return result
}

function mapBid(document) {
  return {
    id: document._id,
    sessionId: document.sessionId,
    lotId: document.lotId,
    teamId: document.teamId,
    teamName: document.teamNameSnapshot,
    amount: document.amount,
    status: document.status,
    createdAt: toIso(document.createdAt),
    updatedAt: toIso(document.updatedAt)
  }
}

async function writeHistory(db, context, action, targetId, changedFields, before, after, safeDiff, targetType = 'auctionLot') {
  const now = nowFor(context)
  const identity = actor(context)
  await db.collection('esports_audit_logs').add({
    ...identity,
    action,
    targetType,
    targetId,
    changedFields,
    ...(safeDiff === undefined ? {} : { safeDiff }),
    requestId: context.requestId,
    schemaVersion: 1,
    createdAt: now,
    updatedAt: now
  })
  const sessionId = after && after.sessionId ? after.sessionId : before && before.sessionId
  await db.collection('auction_events').add({
    sessionId: sessionId || null,
    type: action,
    ...identity,
    before: before || null,
    after: after || null,
    requestId: context.requestId,
    schemaVersion: 1,
    createdAt: now,
    updatedAt: now
  })
}

async function captainAccount(db, sessionId, playerId) {
  const player = await findById(db, 'esports_players', playerId)
  if (!player || player.loggedOutAt) throw new ApiError('UNAUTHENTICATED', '请先登录')
  const result = await db.collection('auction_teams').where({ sessionId, captainPlayerId: playerId }).limit(1).get()
  const account = result.data[0]
  if (!account) throw new ApiError('FORBIDDEN', '你不是本场拍卖的参战队长')
  return account
}

function fundingFor(session, account, otherFrozen = account.frozenPoints || 0) {
  const totalPoints = account.totalPoints || 0
  const frozenPoints = account.frozenPoints || 0
  const remainingSlots = Math.max(0, account.rosterSize - (account.acquiredCount || 0))
  const reservedPoints = remainingSlots > 0 ? (remainingSlots - 1) * session.config.darkStartPrice : 0
  const availablePoints = totalPoints - frozenPoints
  const maxBid = remainingSlots > 0 ? Math.max(0, totalPoints - otherFrozen - reservedPoints) : 0
  return {
    sessionId: session._id,
    teamId: account.teamId,
    totalPoints,
    frozenPoints,
    availablePoints,
    rosterSize: account.rosterSize,
    acquiredCount: account.acquiredCount || 0,
    remainingSlots,
    reservedPoints,
    darkStartPrice: session.config.darkStartPrice,
    maxBid
  }
}

async function allOpenLots(db, sessionId) {
  const result = await db.collection('auction_lots').where({ sessionId, round: 1 }).limit(1000).get()
  return result.data
}

async function settleLot(db, context, sessionId, lotId, onlyExpired) {
  const now = nowFor(context)
  const transaction = await db.startTransaction()
  try {
    const [session, lot] = await Promise.all([
      findById(transaction, 'auction_sessions', sessionId),
      findById(transaction, 'auction_lots', lotId)
    ])
    if (!session || !lot || lot.sessionId !== sessionId) throw new ApiError('NOT_FOUND', '拍品不存在')
    if (['sold', 'open_unsold'].includes(lot.status)) {
      await rollbackTransaction(transaction, 'duplicate-settle-auction-lot')
      return { lot: mapLot(lot, { admin: context.actorType === 'admin' }), duplicate: true }
    }
    if (session.pausedAt || lot.pausedAt) throw new ApiError('INVALID_STATE', '拍卖已暂停，请先恢复')
    if (lot.status !== 'open_bidding' || session.currentLotId !== lotId) {
      throw new ApiError('INVALID_STATE', '当前拍品不在明标中')
    }
    if (onlyExpired && now < lot.endAt) throw new ApiError('AUCTION_ACTIVE', '明标尚未截止')
    const update = {
      settledAt: now,
      version: (lot.version || 0) + 1,
      updatedAt: now
    }
    if (lot.currentBidId) {
      const [account, winningBid] = await Promise.all([
        findById(transaction, 'auction_teams', auctionId('ateam', [sessionId, lot.currentTeamId])),
        findById(transaction, 'auction_bids', lot.currentBidId)
      ])
      if (!account || !winningBid) throw new ApiError('NOT_FOUND', '成交账户或报价不存在')
      const soldAmount = lot.currentAmount
      const totalAfter = (account.totalPoints || 0) - soldAmount
      const frozenAfter = (account.frozenPoints || 0) - soldAmount
      if (totalAfter < 0 || frozenAfter < 0) throw new ApiError('INVALID_STATE', '成交账户积分状态异常')
      await transaction.collection('auction_teams').doc(account._id).update({
        totalPoints: totalAfter,
        frozenPoints: frozenAfter,
        acquiredCount: (account.acquiredCount || 0) + 1,
        version: (account.version || 0) + 1,
        updatedAt: now
      })
      await transaction.collection('auction_bids').doc(winningBid._id).update({ status: 'won', updatedAt: now })
      const eventKey = `sale_debit:${lotId}`
      await transaction.collection('auction_point_ledger').doc(auctionId('apoint', [eventKey])).create({
        eventKey,
        sessionId,
        teamId: account.teamId,
        lotId,
        bidId: winningBid._id,
        type: 'sale_debit',
        deltaPoints: -soldAmount,
        deltaFrozen: -soldAmount,
        totalAfter,
        frozenAfter,
        matchId: null,
        reason: '明标成交扣款',
        ...actor(context),
        requestId: context.requestId,
        schemaVersion: 1,
        createdAt: now,
        updatedAt: now
      })
      await transaction.collection('auction_roster').doc(auctionId('aroster', [sessionId, lot.playerId])).create({
        sessionId,
        tournamentId: session.tournamentId,
        teamId: account.teamId,
        playerId: lot.playerId,
        lotId,
        bidId: winningBid._id,
        price: soldAmount,
        status: 'reserved',
        profileSnapshot: lot.playerSnapshot,
        schemaVersion: 1,
        createdAt: now,
        updatedAt: now
      })
      Object.assign(update, { status: 'sold', soldTeamId: account.teamId, soldAmount })
    } else {
      Object.assign(update, { status: 'open_unsold', soldTeamId: null, soldAmount: 0 })
    }
    await transaction.collection('auction_lots').doc(lotId).update(update)
    await transaction.collection('auction_sessions').doc(sessionId).update({
      currentLotId: null,
      version: (session.version || 0) + 1,
      updatedAt: now
    })
    await live.syncPublicProjection(transaction, sessionId, now)
    await transaction.commit()
    const after = { ...lot, ...update }
    await writeHistory(db, context, 'settleAuctionLot', lotId, ['status', 'currentLotId', 'totalPoints', 'frozenPoints'], lot, after)
    return { lot: mapLot(after, { admin: context.actorType === 'admin' }), duplicate: false }
  } catch (error) {
    await rollbackTransaction(transaction, error.message)
    throw error
  }
}

async function settleExpired(db, context, sessionId) {
  const session = await findById(db, 'auction_sessions', sessionId)
  if (!session || !session.currentLotId) return null
  const lot = await findById(db, 'auction_lots', session.currentLotId)
  if (!lot || lot.status !== 'open_bidding' || lot.pausedAt || nowFor(context) < lot.endAt) return null
  return settleLot(db, context, sessionId, lot._id, true)
}

async function overview(data, context, admin) {
  const sessionId = requiredString(data.sessionId, '拍卖场次', 128)
  if (!admin) await captainAccount(context.db, sessionId, context.playerId)
  if (!context.skipAutoSettle) await settleExpired(context.db, context, sessionId)
  const session = await findById(context.db, 'auction_sessions', sessionId)
  if (!session) throw new ApiError('NOT_FOUND', '拍卖场次不存在')
  const [lots, currentLot] = await Promise.all([
    allOpenLots(context.db, sessionId),
    session.currentLotId ? findById(context.db, 'auction_lots', session.currentLotId) : null
  ])
  const result = {
    session: mapSession(session),
    currentLot: currentLot && currentLot.round === 1 && currentLot.status === 'open_bidding'
      ? mapLot(currentLot, admin ? { admin: true } : {})
      : null,
    counts: {
      waiting: lots.filter((lot) => lot.status === 'waiting').length,
      sold: lots.filter((lot) => lot.status === 'sold').length,
      openUnsold: lots.filter((lot) => lot.status === 'open_unsold').length
    },
    progress: {
      current: lots.filter((lot) => ['sold', 'open_unsold'].includes(lot.status)).length + (currentLot ? 1 : 0),
      total: lots.length
    }
  }
  if (admin) {
    const accounts = await context.db.collection('auction_teams').where({ sessionId }).orderBy('createdAt', 'asc').limit(100).get()
    result.teams = accounts.data.map(mapAccount)
    result.results = lots.filter((lot) => ['sold', 'open_unsold'].includes(lot.status)).map((lot) => mapLot(lot, { admin: true }))
  } else {
    const account = await captainAccount(context.db, sessionId, context.playerId)
    const otherFrozen = currentLot && currentLot.round === 1 && currentLot.status === 'open_bidding' && currentLot.currentTeamId === account.teamId
      ? (account.frozenPoints || 0) - (currentLot.currentAmount || 0)
      : account.frozenPoints || 0
    result.currentLot = currentLot && currentLot.round === 1 && currentLot.status === 'open_bidding'
      ? mapLot(currentLot, { teamId: account.teamId })
      : null
    result.team = mapAccount(account)
    result.funding = fundingFor(session, account, otherFrozen)
  }
  return result
}

async function startSession(data, context) {
  const sessionId = requiredString(data.sessionId, '拍卖场次', 128)
  const existing = await findById(context.db, 'auction_sessions', sessionId)
  if (existing && existing.status === 'open_auction') return overview(data, context, true)
  const now = nowFor(context)
  const transaction = await context.db.startTransaction()
  try {
    const session = await findById(transaction, 'auction_sessions', sessionId)
    if (!session || !['draft', 'ready'].includes(session.status)) {
      throw new ApiError('INVALID_STATE', '只有草稿或待开始场次可以开始')
    }
    const [accounts, players, existingLots] = await Promise.all([
      transaction.collection('auction_teams').where({ sessionId }).limit(100).get(),
      transaction.collection('auction_players').where({ sessionId }).limit(100).get(),
      transaction.collection('auction_lots').where({ sessionId, round: 1 }).limit(1).get()
    ])
    if (accounts.data.length < 2) throw new ApiError('INVALID_STATE', '至少需要两位参战队长')
    if (!players.data.length) throw new ApiError('INVALID_STATE', '请先导入拍卖选手')
    if (existingLots.data.length) throw new ApiError('INVALID_STATE', '本场已经生成过明标拍品')
    for (const account of accounts.data) {
      const minimum = account.rosterSize * session.config.darkStartPrice
      if ((account.totalPoints || 0) < minimum) {
        throw new ApiError('INVALID_STATE', `战队 ${account.teamNameSnapshot} 的初始积分不足以覆盖 ${minimum}w 保底资金`)
      }
    }
    const ordered = [...players.data].sort((left, right) => left.auctionOrder - right.auctionOrder)
    const orders = new Set(ordered.map((player) => player.auctionOrder))
    if (orders.size !== ordered.length || ordered.some((player, index) => player.auctionOrder !== index + 1)) {
      throw new ApiError('INVALID_STATE', '选手随机顺序不完整，请重新导入')
    }
    const documents = ordered.map((player) => ({
      _id: auctionId('alot', [sessionId, player.playerId, '1']),
      sessionId,
      tournamentId: session.tournamentId,
      playerId: player.playerId,
      playerSnapshot: player.profileSnapshot,
      round: 1,
      auctionOrder: player.auctionOrder,
      status: 'waiting',
      startPrice: player.valueSnapshot,
      currentBidId: null,
      currentTeamId: null,
      currentTeamNameSnapshot: '',
      currentAmount: 0,
      startedAt: null,
      endAt: null,
      settledAt: null,
      version: 0,
      schemaVersion: 1,
      createdAt: now,
      updatedAt: now
    }))
    const first = documents[0]
    first.status = 'open_bidding'
    first.startedAt = now
    first.endAt = now + session.config.openDurationSec * 1000
    first.version = 1
    for (const document of documents) {
      await transaction.collection('auction_lots').doc(document._id).create(document)
    }
    for (const player of players.data) {
      await transaction.collection('auction_players').doc(player._id).update({ orderLocked: true, updatedAt: now })
    }
    await transaction.collection('auction_sessions').doc(sessionId).update({
      status: 'open_auction',
      currentLotId: first._id,
      startedAt: now,
      orderLockedAt: now,
      version: (session.version || 0) + 1,
      updatedAt: now
    })
    await live.syncPublicProjection(transaction, sessionId, now)
    await transaction.commit()
    await writeHistory(context.db, context, 'startAuctionSession', first._id, ['status', 'currentLotId', 'orderLocked'], session, {
      ...session, status: 'open_auction', currentLotId: first._id
    })
    return overview(data, context, true)
  } catch (error) {
    await rollbackTransaction(transaction, error.message)
    throw error
  }
}

async function startNextLot(data, context) {
  const sessionId = requiredString(data.sessionId, '拍卖场次', 128)
  const now = nowFor(context)
  const transaction = await context.db.startTransaction()
  try {
    const session = await findById(transaction, 'auction_sessions', sessionId)
    if (!session || session.status !== 'open_auction') throw new ApiError('INVALID_STATE', '场次不在明标阶段')
    if (session.currentLotId) throw new ApiError('INVALID_STATE', '当前拍品尚未结算')
    const lots = await allOpenLots(transaction, sessionId)
    const next = lots.filter((lot) => lot.status === 'waiting').sort((left, right) => left.auctionOrder - right.auctionOrder)[0]
    if (!next) throw new ApiError('NO_WAITING_LOTS', '明标选手已全部完成')
    const update = {
      status: 'open_bidding',
      startedAt: now,
      endAt: now + session.config.openDurationSec * 1000,
      version: (next.version || 0) + 1,
      updatedAt: now
    }
    await transaction.collection('auction_lots').doc(next._id).update(update)
    await transaction.collection('auction_sessions').doc(sessionId).update({
      currentLotId: next._id,
      version: (session.version || 0) + 1,
      updatedAt: now
    })
    await live.syncPublicProjection(transaction, sessionId, now)
    await transaction.commit()
    await writeHistory(context.db, context, 'startAuctionLot', next._id, ['status', 'currentLotId', 'endAt'], next, { ...next, ...update })
    return overview(data, context, true)
  } catch (error) {
    await rollbackTransaction(transaction, error.message)
    throw error
  }
}

async function settleCurrentLot(data, context) {
  const sessionId = requiredString(data.sessionId, '拍卖场次', 128)
  const session = await findById(context.db, 'auction_sessions', sessionId)
  const lotId = data.lotId ? requiredString(data.lotId, '拍品', 128) : session && session.currentLotId
  if (!session || !lotId) throw new ApiError('INVALID_STATE', '当前没有待结算拍品')
  return settleLot(context.db, context, sessionId, lotId, true)
}

async function placeBid(data, context) {
  const sessionId = requiredString(data.sessionId, '拍卖场次', 128)
  const lotId = requiredString(data.lotId, '拍品', 128)
  const clientActionId = requiredString(data.clientActionId, 'clientActionId', 128)
  const amount = amountValue(data.amount, '出价', 1)
  const bidId = auctionId('abid', [context.playerId, clientActionId])
  const now = nowFor(context)
  const transaction = await context.db.startTransaction()
  try {
    const account = await captainAccount(transaction, sessionId, context.playerId)
    const duplicate = await findById(transaction, 'auction_bids', bidId)
    if (duplicate) {
      if (duplicate.sessionId !== sessionId || duplicate.lotId !== lotId) {
        throw new ApiError('CONFLICT', 'clientActionId 已用于其他报价')
      }
      await rollbackTransaction(transaction, 'duplicate-auction-bid')
      return { bid: mapBid(duplicate), duplicate: true }
    }
    const [session, lot] = await Promise.all([
      findById(transaction, 'auction_sessions', sessionId),
      findById(transaction, 'auction_lots', lotId)
    ])
    if (!session || !lot || lot.sessionId !== sessionId || session.currentLotId !== lotId) {
      throw new ApiError('NOT_FOUND', '当前拍品不存在')
    }
    if (session.status !== 'open_auction' || lot.status !== 'open_bidding') {
      throw new ApiError('INVALID_STATE', '当前拍品不在明标中')
    }
    if (session.pausedAt || lot.pausedAt) throw new ApiError('INVALID_STATE', '拍卖已暂停，请等待拍卖师恢复')
    if (now >= lot.endAt) throw new ApiError('AUCTION_ENDED', '当前拍品已截止，请刷新结果')
    const minimum = lot.currentBidId ? lot.currentAmount + session.config.minIncrement : Math.max(1, lot.startPrice)
    if (amount < minimum) throw new ApiError('BID_TOO_LOW', `本次出价不得低于 ${minimum}w`)
    const sameLeader = lot.currentTeamId === account.teamId
    const otherFrozen = (account.frozenPoints || 0) - (sameLeader ? lot.currentAmount : 0)
    const funding = fundingFor(session, account, otherFrozen)
    if (amount > funding.maxBid) {
      throw new ApiError('INSUFFICIENT_FUNDS', `考虑剩余名额保底资金后，本次最高可出 ${funding.maxBid}w`)
    }
    const previousBid = lot.currentBidId ? await findById(transaction, 'auction_bids', lot.currentBidId) : null
    let previousAccount = null
    if (lot.currentTeamId && !sameLeader) {
      previousAccount = await findById(transaction, 'auction_teams', auctionId('ateam', [sessionId, lot.currentTeamId]))
      if (!previousAccount || (previousAccount.frozenPoints || 0) < lot.currentAmount) {
        throw new ApiError('INVALID_STATE', '原领先战队冻结积分异常')
      }
    }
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
    if (previousBid) await transaction.collection('auction_bids').doc(previousBid._id).update({ status: 'outbid', updatedAt: now })
    const previousHold = sameLeader ? lot.currentAmount : 0
    const newFrozenAfter = (account.frozenPoints || 0) + amount - previousHold
    await transaction.collection('auction_teams').doc(account._id).update({
      frozenPoints: newFrozenAfter,
      version: (account.version || 0) + 1,
      updatedAt: now
    })
    const freezeKey = `bid_freeze:${bidId}`
    await transaction.collection('auction_point_ledger').doc(auctionId('apoint', [freezeKey])).create({
      eventKey: freezeKey,
      sessionId,
      teamId: account.teamId,
      lotId,
      bidId,
      type: 'bid_freeze',
      deltaPoints: 0,
      deltaFrozen: amount - previousHold,
      totalAfter: account.totalPoints || 0,
      frozenAfter: newFrozenAfter,
      matchId: null,
      reason: '明标领先报价冻结',
      ...actor(context),
      requestId: context.requestId,
      schemaVersion: 1,
      createdAt: now,
      updatedAt: now
    })
    if (previousAccount) {
      const releasedFrozen = (previousAccount.frozenPoints || 0) - lot.currentAmount
      await transaction.collection('auction_teams').doc(previousAccount._id).update({
        frozenPoints: releasedFrozen,
        version: (previousAccount.version || 0) + 1,
        updatedAt: now
      })
      const releaseKey = `bid_release:${bidId}`
      await transaction.collection('auction_point_ledger').doc(auctionId('apoint', [releaseKey])).create({
        eventKey: releaseKey,
        sessionId,
        teamId: previousAccount.teamId,
        lotId,
        bidId,
        type: 'bid_release',
        deltaPoints: 0,
        deltaFrozen: -lot.currentAmount,
        totalAfter: previousAccount.totalPoints || 0,
        frozenAfter: releasedFrozen,
        matchId: null,
        reason: '报价被超越后释放冻结',
        ...actor(context),
        requestId: context.requestId,
        schemaVersion: 1,
        createdAt: now,
        updatedAt: now
      })
    }
    const lotUpdate = {
      currentBidId: bidId,
      currentTeamId: account.teamId,
      currentTeamNameSnapshot: account.teamNameSnapshot,
      currentAmount: amount,
      endAt: now + session.config.extensionSec * 1000,
      version: (lot.version || 0) + 1,
      updatedAt: now
    }
    await transaction.collection('auction_lots').doc(lotId).update(lotUpdate)
    await live.syncPublicProjection(transaction, sessionId, now)
    await transaction.commit()
    await writeHistory(context.db, context, 'placeAuctionBid', lotId, ['currentBidId', 'currentAmount', 'endAt', 'frozenPoints'], lot, { ...lot, ...lotUpdate }, { bidId, amount })
    return { bid: mapBid(document), currentLot: mapLot({ ...lot, ...lotUpdate }, { teamId: account.teamId }), funding: fundingFor(session, { ...account, frozenPoints: newFrozenAfter }, newFrozenAfter - amount), duplicate: false }
  } catch (error) {
    await rollbackTransaction(transaction, error.message)
    if (isDuplicateKey(error)) {
      const duplicate = await findById(context.db, 'auction_bids', bidId)
      if (duplicate) return { bid: mapBid(duplicate), duplicate: true }
    }
    throw error
  }
}

async function listBids(data, context, admin) {
  const sessionId = requiredString(data.sessionId, '拍卖场次', 128)
  const lotId = requiredString(data.lotId, '拍品', 128)
  const lot = await findById(context.db, 'auction_lots', lotId)
  if (!lot || lot.sessionId !== sessionId) throw new ApiError('NOT_FOUND', '拍品不存在')
  const { offset, limit } = page(data)
  const filter = { lotId }
  if (!admin) {
    const account = await captainAccount(context.db, sessionId, context.playerId)
    filter.teamId = account.teamId
  }
  const result = await context.db.collection('auction_bids')
    .where(filter).orderBy('createdAt', 'desc').skip(offset).limit(limit).get()
  return { items: result.data.map(mapBid), nextOffset: result.data.length === limit ? offset + limit : null }
}

module.exports = {
  actor,
  amountValue,
  auctionId,
  captainAccount,
  fundingFor,
  mapSession,
  nowFor,
  page,
  writeHistory,
  getAdminOverview: (data, context) => overview(data, context, true),
  getCaptainOverview: (data, context) => overview(data, context, false),
  listAdminBids: (data, context) => listBids(data, context, true),
  listCaptainBids: (data, context) => listBids(data, context, false),
  mapAccount,
  mapBid,
  mapLot,
  placeBid,
  settleCurrentLot,
  settleExpired,
  settleLot,
  startNextLot,
  startSession
}
