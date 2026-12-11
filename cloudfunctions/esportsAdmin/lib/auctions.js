const {
  ApiError,
  audit,
  deterministicId,
  findById,
  integerValue,
  optionalId,
  pagination,
  requireObject,
  requiredString,
  rollbackTransaction,
  toIso
} = require('./shared')
const { auctionId } = require('./auction-common')
const { recalculateAccounts } = require('./auction-accounts')
const live = require('./auction-live-projection')

const COLLECTION = 'auction_sessions'
const EDITABLE_STATUSES = ['draft']

function mapSession(document) {
  if (!document) return null
  return {
    id: document._id,
    tournamentId: document.tournamentId,
    name: document.name,
    status: document.status,
    config: document.config,
    currentLotId: document.currentLotId || null,
    createdByUid: document.createdByUid,
    createdAt: toIso(document.createdAt),
    updatedAt: toIso(document.updatedAt)
  }
}

function normalizeConfig(value) {
  const config = value === undefined ? {} : requireObject(value, 'config')
  return {
    initialPoints: integerValue(config.initialPoints, '队长初始积分', 0, 1000000000, 0),
    pointsMode: ['formula', 'manual'].includes(config.pointsMode) ? config.pointsMode : 'formula',
    matchWinPoints: integerValue(config.matchWinPoints, '每场胜利奖励', 0, 1000000, 1),
    rosterSize: integerValue(config.rosterSize, '队伍目标人数', 1, 20, 5),
    openDurationSec: integerValue(config.openDurationSec, '明标初始时间', 10, 600, 60),
    extensionSec: integerValue(config.extensionSec, '高价延时', 5, 120, 10),
    minIncrement: 1,
    darkStartPrice: integerValue(config.darkStartPrice, '暗标起拍价', 0, 1000000000, 50),
    darkDurationSec: integerValue(config.darkDurationSec, '暗标时间', 10, 3600, 60),
    reverseDurationSec: integerValue(config.reverseDurationSec, '反选时间', 10, 600, 30)
  }
}

async function requireTournament(db, tournamentId) {
  const tournament = await findById(db, 'esports_tournaments', tournamentId)
  if (!tournament) throw new ApiError('NOT_FOUND', '关联赛事不存在')
  return tournament
}

async function event(db, context, sessionId, type, before, after) {
  const now = Date.now()
  await db.collection('auction_events').add({
    sessionId,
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

async function createAuctionSession(data, context) {
  const tournamentId = requiredString(data.tournamentId, '关联赛事', 128)
  await requireTournament(context.db, tournamentId)
  const name = requiredString(data.name, '拍卖场次名称', 80)
  const config = normalizeConfig(data.config)
  const id = deterministicId('auction', context.uid, data.clientActionId)
  if (id) {
    const duplicate = await findById(context.db, COLLECTION, id)
    if (duplicate) return mapSession(duplicate)
  }
  const now = Date.now()
  const document = {
    ...(id ? { _id: id } : {}),
    tournamentId,
    name,
    status: 'draft',
    config,
    currentLotId: null,
    createdByUid: context.uid,
    schemaVersion: 1,
    createdAt: now,
    updatedAt: now
  }
  const result = await context.db.collection(COLLECTION).add(document)
  const sessionId = id || result.id || result._id
  await audit(context.db, context, 'createAuctionSession', 'auctionSession', sessionId, ['tournamentId', 'name', 'config'])
  await event(context.db, context, sessionId, 'session_created', null, document)
  return mapSession(await findById(context.db, COLLECTION, sessionId))
}

async function listAuctionSessions(data, context) {
  const { offset, limit } = pagination(data)
  const result = await context.db.collection(COLLECTION)
    .orderBy('updatedAt', 'desc').skip(offset).limit(limit).get()
  return {
    items: result.data.filter((item) => !item.isDemo).map(mapSession),
    nextOffset: result.data.length === limit ? offset + limit : null
  }
}

async function getAuctionSession(data, context) {
  const sessionId = requiredString(data.sessionId, '拍卖场次', 128)
  const session = await findById(context.db, COLLECTION, sessionId)
  if (!session) throw new ApiError('NOT_FOUND', '拍卖场次不存在')
  return mapSession(session)
}

async function updateAuctionSession(data, context) {
  const sessionId = requiredString(data.sessionId, '拍卖场次', 128)
  const now = Date.now()
  const transaction = await context.db.startTransaction()
  try {
    const session = await findById(transaction, COLLECTION, sessionId)
    if (!session) throw new ApiError('NOT_FOUND', '拍卖场次不存在')
    if (!EDITABLE_STATUSES.includes(session.status)) throw new ApiError('INVALID_STATE', '只有草稿场次可以编辑')
    const tournamentId = requiredString(data.tournamentId, '关联赛事', 128)
    await requireTournament(transaction, tournamentId)
    const config = normalizeConfig(data.config)
    const previousInitialPoints = session.config.initialPoints || 0
    const pointsChanged = config.initialPoints !== previousInitialPoints || config.pointsMode !== session.config.pointsMode
    let adjustedAccounts = []
    const update = {
      tournamentId,
      name: requiredString(data.name, '拍卖场次名称', 80),
      config,
      version: (session.version || 0) + 1,
      updatedAt: now
    }
    await transaction.collection(COLLECTION).doc(sessionId).update(update)
    if (pointsChanged) adjustedAccounts = await recalculateAccounts(transaction, sessionId, context)
    await transaction.commit()
    await audit(context.db, context, 'updateAuctionSession', 'auctionSession', sessionId, Object.keys(update), {
      initialPointsAdjustment: { previous: previousInitialPoints, next: config.initialPoints, delta: config.initialPoints - previousInitialPoints, accounts: adjustedAccounts }
    })
    await event(context.db, context, sessionId, 'session_updated', session, { ...session, ...update })
    return mapSession(await findById(context.db, COLLECTION, sessionId))
  } catch (error) {
    await rollbackTransaction(transaction, error.message)
    throw error
  }
}

async function duplicateAuctionSession(data, context) {
  const sessionId = requiredString(data.sessionId, '拍卖场次', 128)
  const session = await findById(context.db, COLLECTION, sessionId)
  if (!session) throw new ApiError('NOT_FOUND', '拍卖场次不存在')
  return createAuctionSession({
    tournamentId: session.tournamentId,
    name: `${session.name} 副本`.slice(0, 80),
    config: session.config,
    clientActionId: data.clientActionId
  }, context)
}

async function cancelAuctionSession(data, context) {
  const sessionId = requiredString(data.sessionId, '拍卖场次', 128)
  const reason = requiredString(data.reason, '取消原因', 200)
  const session = await findById(context.db, COLLECTION, sessionId)
  if (!session) throw new ApiError('NOT_FOUND', '拍卖场次不存在')
  if (!['draft', 'ready'].includes(session.status)) throw new ApiError('INVALID_STATE', '当前场次不能取消')
  const now = Date.now()
  await context.db.collection(COLLECTION).doc(sessionId).update({
    status: 'cancelled', cancelReason: reason, cancelledAt: now, updatedAt: now
  })
  await live.removePublicProjection(context.db, sessionId)
  await audit(context.db, context, 'cancelAuctionSession', 'auctionSession', sessionId, ['status', 'cancelReason'])
  await event(context.db, context, sessionId, 'session_cancelled', session, { ...session, status: 'cancelled', reason })
  return mapSession(await findById(context.db, COLLECTION, sessionId))
}

module.exports = {
  cancelAuctionSession,
  createAuctionSession,
  duplicateAuctionSession,
  getAuctionSession,
  listAuctionSessions,
  updateAuctionSession
}
