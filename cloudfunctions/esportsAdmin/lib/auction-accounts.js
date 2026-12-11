const {
  ApiError,
  audit,
  findById,
  integerValue,
  pagination,
  requiredString,
  rollbackTransaction,
  toIso
} = require('./shared')
const {
  auctionId,
  isDuplicateKey,
  profileSnapshot,
  recordEvent,
  requireSession
} = require('./auction-common')

function accountIdFor(sessionId, teamId) {
  return auctionId('ateam', [sessionId, teamId])
}

function ledgerIdFor(eventKey) {
  return auctionId('apoint', [eventKey])
}

function mapAccount(document) {
  if (!document) return null
  return {
    id: document._id,
    sessionId: document.sessionId,
    teamId: document.teamId,
    captainPlayerId: document.captainPlayerId,
    teamName: document.teamNameSnapshot,
    captainProfile: document.captainProfileSnapshot,
    totalPoints: document.totalPoints || 0,
    frozenPoints: document.frozenPoints || 0,
    availablePoints: (document.totalPoints || 0) - (document.frozenPoints || 0),
    rosterSize: document.rosterSize,
    acquiredCount: document.acquiredCount || 0,
    baseInitialPoints: Number.isInteger(document.baseInitialPoints) ? document.baseInitialPoints : null,
    initialPointsSource: document.initialPointsSource || 'manual_config',
    captainScoreSnapshot: Number.isInteger(document.captainScoreSnapshot) ? document.captainScoreSnapshot : null,
    manualPointsLocked: Boolean(document.manualPointsLocked),
    version: document.version || 0,
    createdAt: toIso(document.createdAt),
    updatedAt: toIso(document.updatedAt)
  }
}

function mapPointLedger(document) {
  return {
    id: document._id,
    eventKey: document.eventKey,
    sessionId: document.sessionId,
    teamId: document.teamId,
    type: document.type,
    deltaPoints: document.deltaPoints,
    deltaFrozen: document.deltaFrozen || 0,
    totalAfter: document.totalAfter,
    frozenAfter: document.frozenAfter,
    lotId: document.lotId || null,
    bidId: document.bidId || null,
    matchId: document.matchId || null,
    reason: document.reason || '',
    createdAt: toIso(document.createdAt)
  }
}

function pointsMode(session) {
  return session.config.pointsMode || 'manual'
}

async function initialPointsFor(db, session, captainScore, override) {
  if (override !== undefined) return { points: override, source: 'manual', locked: true, captainScore }
  if (pointsMode(session) === 'manual') {
    return { points: session.config.initialPoints, source: 'manual_config', locked: false, captainScore }
  }
  const players = await db.collection('auction_players').where({ sessionId: session._id }).limit(100).get()
  const highestScore = Math.max(captainScore, ...players.data.map((item) => item.valueSnapshot || 0))
  return {
    points: Math.max(0, 300 + (highestScore - captainScore) * 2),
    source: 'formula',
    locked: false,
    captainScore
  }
}

async function recalculateAccounts(db, sessionId, context, teamId) {
  const session = await requireSession(db, sessionId, ['draft'])
  const filter = teamId ? { sessionId, teamId } : { sessionId }
  const result = await db.collection('auction_teams').where(filter).limit(100).get()
  const items = []
  const now = Date.now()
  for (const account of result.data) {
    if (account.manualPointsLocked) {
      items.push({ teamId: account.teamId, status: 'locked' })
      continue
    }
    const captain = await findById(db, 'esports_players', account.captainPlayerId)
    const computed = await initialPointsFor(db, session, captain ? captain.auctionValue || 0 : 0)
    const previousBase = Number.isInteger(account.baseInitialPoints)
      ? account.baseInitialPoints
      : session.config.initialPoints
    const delta = computed.points - previousBase
    if (!delta) {
      items.push({ teamId: account.teamId, status: 'unchanged', points: previousBase })
      continue
    }
    const totalAfter = (account.totalPoints || 0) + delta
    const frozenAfter = account.frozenPoints || 0
    if (totalAfter < 0 || totalAfter < frozenAfter) {
      throw new ApiError('INVALID_STATE', `战队 ${account.teamNameSnapshot} 调整后的总积分不能小于 0 或当前冻结积分`)
    }
    const nextVersion = (account.version || 0) + 1
    await db.collection('auction_teams').doc(account._id).update({
      totalPoints: totalAfter,
      baseInitialPoints: computed.points,
      initialPointsSource: computed.source,
      captainScoreSnapshot: computed.captainScore,
      manualPointsLocked: false,
      version: nextVersion,
      updatedAt: now
    })
    const eventKey = `points_recalc:${sessionId}:${account.teamId}:${nextVersion}`
    await db.collection('auction_point_ledger').doc(ledgerIdFor(eventKey)).create({
      eventKey,
      sessionId,
      teamId: account.teamId,
      type: 'initial_adjustment',
      deltaPoints: delta,
      deltaFrozen: 0,
      totalAfter,
      frozenAfter,
      matchId: null,
      reason: `按当期选手池重算初始积分：${previousBase}w → ${computed.points}w`,
      createdByUid: context.uid,
      requestId: context.requestId,
      schemaVersion: 1,
      createdAt: now,
      updatedAt: now
    })
    items.push({ teamId: account.teamId, status: 'adjusted', delta, totalAfter })
  }
  return items
}

async function recalculateAuctionTeamPoints(data, context) {
  const sessionId = requiredString(data.sessionId, '拍卖场次', 128)
  const teamId = data.teamId ? requiredString(data.teamId, '战队', 128) : null
  const items = await recalculateAccounts(context.db, sessionId, context, teamId)
  await audit(context.db, context, 'recalculateAuctionTeamPoints', 'auctionSession', sessionId, ['totalPoints', 'baseInitialPoints'], { items })
  await recordEvent(context.db, context, sessionId, 'team_points_recalculated', null, { items })
  return { items }
}

async function createAuctionTeam(data, context) {
  const sessionId = requiredString(data.sessionId, '拍卖场次', 128)
  const teamId = requiredString(data.teamId, '战队', 128)
  const accountId = accountIdFor(sessionId, teamId)
  const now = Date.now()
  const transaction = await context.db.startTransaction()
  try {
    const session = await requireSession(transaction, sessionId, ['draft'])
    const team = await findById(transaction, 'esports_teams', teamId)
    if (!team || team.status === 'disbanded') throw new ApiError('NOT_FOUND', '战队不存在或已解散')
    if (team.tournamentId !== session.tournamentId) {
      throw new ApiError('VALIDATION_ERROR', '战队与拍卖场次不属于同一赛事')
    }
    const captainPlayerId = requiredString(team.captainPlayerId, '战队队长', 128)
    const captain = await findById(transaction, 'esports_players', captainPlayerId)
    if (!captain) throw new ApiError('NOT_FOUND', '战队队长选手档案不存在')
    const existing = await findById(transaction, 'auction_teams', accountId)
    if (existing) {
      await rollbackTransaction(transaction, 'duplicate-create-auction-team')
      return mapAccount(existing)
    }
    const hasOverride = data.initialPoints !== undefined && data.initialPoints !== null && data.initialPoints !== ''
    const override = hasOverride ? integerValue(data.initialPoints, '队长初始积分', 0, 1000000000) : undefined
    const computed = await initialPointsFor(transaction, session, captain.auctionValue || 0, override)
    const initialPoints = computed.points
    const document = {
      sessionId,
      tournamentId: session.tournamentId,
      teamId,
      captainPlayerId,
      teamNameSnapshot: team.name,
      captainProfileSnapshot: profileSnapshot(captain),
      totalPoints: initialPoints,
      baseInitialPoints: initialPoints,
      initialPointsSource: computed.source,
      captainScoreSnapshot: computed.captainScore,
      manualPointsLocked: computed.locked,
      frozenPoints: 0,
      rosterSize: session.config.rosterSize,
      acquiredCount: 0,
      version: 1,
      schemaVersion: 1,
      createdAt: now,
      updatedAt: now
    }
    await transaction.collection('auction_teams').doc(accountId).create(document)
    const eventKey = `initial:${sessionId}:${teamId}`
    await transaction.collection('auction_point_ledger').doc(ledgerIdFor(eventKey)).create({
      eventKey,
      sessionId,
      teamId,
      type: 'initial_grant',
      deltaPoints: initialPoints,
      totalAfter: initialPoints,
      frozenAfter: 0,
      matchId: null,
      reason: computed.source === 'formula' ? '按选手池公式计算初始积分' : '队长初始积分',
      createdByUid: context.uid,
      requestId: context.requestId,
      schemaVersion: 1,
      createdAt: now,
      updatedAt: now
    })
    await transaction.commit()
    await audit(context.db, context, 'createAuctionTeam', 'auctionTeam', accountId, ['teamId', 'captainPlayerId', 'totalPoints'])
    await recordEvent(context.db, context, sessionId, 'team_account_created', null, document)
    return mapAccount(await findById(context.db, 'auction_teams', accountId))
  } catch (error) {
    await rollbackTransaction(transaction, error.message)
    if (isDuplicateKey(error)) {
      const existing = await findById(context.db, 'auction_teams', accountId)
      if (existing) return mapAccount(existing)
    }
    throw error
  }
}

async function listAuctionTeams(data, context) {
  const sessionId = requiredString(data.sessionId, '拍卖场次', 128)
  await requireSession(context.db, sessionId)
  const { offset, limit } = pagination(data)
  const result = await context.db.collection('auction_teams')
    .where({ sessionId }).orderBy('createdAt', 'asc').skip(offset).limit(limit).get()
  return {
    items: result.data.map(mapAccount),
    nextOffset: result.data.length === limit ? offset + limit : null
  }
}

async function listAuctionPointLedger(data, context) {
  const sessionId = requiredString(data.sessionId, '拍卖场次', 128)
  const teamId = requiredString(data.teamId, '战队', 128)
  const { offset, limit } = pagination(data)
  const result = await context.db.collection('auction_point_ledger')
    .where({ sessionId, teamId }).orderBy('createdAt', 'desc').skip(offset).limit(limit).get()
  return {
    items: result.data.map(mapPointLedger),
    nextOffset: result.data.length === limit ? offset + limit : null
  }
}

async function grantAuctionMatchReward(data, context) {
  const sessionId = requiredString(data.sessionId, '拍卖场次', 128)
  const teamId = requiredString(data.teamId, '战队', 128)
  const matchId = requiredString(data.matchId, '比赛', 128)
  if (data.amount === undefined || data.amount === null || data.amount === '') {
    throw new ApiError('VALIDATION_ERROR', '奖励积分不能为空')
  }
  const amount = integerValue(data.amount, '奖励积分', 1, 1000000000)
  const eventKey = `match_win:${sessionId}:${teamId}:${matchId}`
  const ledgerId = ledgerIdFor(eventKey)
  const accountId = accountIdFor(sessionId, teamId)
  const now = Date.now()
  const transaction = await context.db.startTransaction()
  try {
    const session = await requireSession(transaction, sessionId, ['draft', 'ready', 'open_auction'])
    if (session.currentLotId) throw new ApiError('INVALID_STATE', '请在两位选手拍卖之间结算比赛奖励')
    const match = await findById(transaction, 'esports_matches', matchId)
    if (!match || match.tournamentId !== session.tournamentId) {
      throw new ApiError('NOT_FOUND', '比赛不存在或不属于该拍卖场次赛事')
    }
    if (match.publishStatus !== 'published' || match.status !== 'completed') {
      throw new ApiError('INVALID_STATE', '只有已发布且已完成的比赛可以结算奖励')
    }
    if (![match.homeTeamId, match.awayTeamId].includes(teamId)) {
      throw new ApiError('VALIDATION_ERROR', '该战队未参加此比赛')
    }
    const winnerTeamId = match.homeScore > match.awayScore ? match.homeTeamId : match.awayTeamId
    if (winnerTeamId !== teamId || match.homeScore === match.awayScore) {
      throw new ApiError('VALIDATION_ERROR', '只有比赛获胜战队可以获得胜场奖励')
    }
    const account = await findById(transaction, 'auction_teams', accountId)
    if (!account) throw new ApiError('NOT_FOUND', '该战队尚未建立拍卖积分账户')
    const duplicate = await findById(transaction, 'auction_point_ledger', ledgerId)
    if (duplicate) {
      await rollbackTransaction(transaction, 'duplicate-match-reward')
      return { team: mapAccount(account), ledger: mapPointLedger(duplicate), duplicate: true }
    }
    const totalAfter = (account.totalPoints || 0) + amount
    const frozenAfter = account.frozenPoints || 0
    await transaction.collection('auction_teams').doc(accountId).update({
      totalPoints: totalAfter,
      version: (account.version || 0) + 1,
      updatedAt: now
    })
    const ledger = {
      eventKey,
      sessionId,
      teamId,
      type: 'match_win',
      deltaPoints: amount,
      totalAfter,
      frozenAfter,
      matchId,
      reason: '比赛胜场奖励',
      createdByUid: context.uid,
      requestId: context.requestId,
      schemaVersion: 1,
      createdAt: now,
      updatedAt: now
    }
    await transaction.collection('auction_point_ledger').doc(ledgerId).create(ledger)
    await transaction.commit()
    await audit(context.db, context, 'grantAuctionMatchReward', 'auctionTeam', accountId, ['totalPoints', 'version'], { matchId, amount })
    await recordEvent(context.db, context, sessionId, 'match_reward_granted', account, { ...account, totalPoints: totalAfter })
    return {
      team: mapAccount(await findById(context.db, 'auction_teams', accountId)),
      ledger: mapPointLedger(await findById(context.db, 'auction_point_ledger', ledgerId)),
      duplicate: false
    }
  } catch (error) {
    await rollbackTransaction(transaction, error.message)
    if (isDuplicateKey(error)) {
      const [account, ledger] = await Promise.all([
        findById(context.db, 'auction_teams', accountId),
        findById(context.db, 'auction_point_ledger', ledgerId)
      ])
      if (account && ledger) return { team: mapAccount(account), ledger: mapPointLedger(ledger), duplicate: true }
    }
    throw error
  }
}

async function getAuctionFunding(data, context) {
  const sessionId = requiredString(data.sessionId, '拍卖场次', 128)
  const teamId = requiredString(data.teamId, '战队', 128)
  const [session, account] = await Promise.all([
    requireSession(context.db, sessionId),
    findById(context.db, 'auction_teams', accountIdFor(sessionId, teamId))
  ])
  if (!account) throw new ApiError('NOT_FOUND', '该战队尚未建立拍卖积分账户')
  const totalPoints = account.totalPoints || 0
  const frozenPoints = account.frozenPoints || 0
  const availablePoints = totalPoints - frozenPoints
  const acquiredCount = account.acquiredCount || 0
  const remainingSlots = Math.max(0, account.rosterSize - acquiredCount)
  const reservedPoints = remainingSlots > 0
    ? (remainingSlots - 1) * session.config.darkStartPrice
    : 0
  const maxBid = remainingSlots > 0 ? Math.max(0, availablePoints - reservedPoints) : 0
  return {
    sessionId,
    teamId,
    totalPoints,
    frozenPoints,
    availablePoints,
    rosterSize: account.rosterSize,
    acquiredCount,
    remainingSlots,
    reservedPoints,
    darkStartPrice: session.config.darkStartPrice,
    maxBid
  }
}

module.exports = {
  accountIdFor,
  createAuctionTeam,
  getAuctionFunding,
  grantAuctionMatchReward,
  listAuctionPointLedger,
  listAuctionTeams,
  mapAccount,
  mapPointLedger,
  recalculateAccounts,
  recalculateAuctionTeamPoints
}
