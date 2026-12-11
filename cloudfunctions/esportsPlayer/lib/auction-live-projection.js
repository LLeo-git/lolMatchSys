const { ApiError, toIso } = require('./shared')

const COLLECTION = 'auction_live_public'
const PUBLIC_STATUSES = ['open_auction', 'dark_auction', 'completed']

function first(result) {
  if (!result || !result.data) return null
  return Array.isArray(result.data) ? result.data[0] || null : result.data
}

async function findById(db, collection, id) {
  if (!id) return null
  try {
    return first(await db.collection(collection).doc(id).get())
  } catch (error) {
    const message = String(error && error.message || '')
    if (error && (error.code === 'DOCUMENT_NOT_FOUND'
      || message === 'Document not found'
      || /^document\.get:fail document with _id .+ does not exist$/.test(message))) {
      return null
    }
    throw error
  }
}

function mapSession(document) {
  const config = document.config || {}
  return {
    id: document._id,
    tournamentId: document.tournamentId,
    name: document.name,
    status: document.status,
    isDemo: Boolean(document.isDemo),
    pausedAt: toIso(document.pausedAt),
    startedAt: toIso(document.startedAt),
    completedAt: toIso(document.completedAt),
    updatedAt: toIso(document.updatedAt),
    timing: {
      openDurationSec: Number(config.openDurationSec) || 0,
      extensionSec: Number(config.extensionSec) || 0,
      minIncrement: Number(config.minIncrement) || 1
    }
  }
}

async function readBidStats(db, sessionId, lotId) {
  if (!lotId) return { count: 0, lastBidAt: null }
  const result = await db.collection('auction_bids').where({ sessionId, lotId }).limit(200).get()
  const bids = result.data || []
  const latest = bids.reduce((max, bid) => (Number(bid.createdAt) > max ? Number(bid.createdAt) : max), 0)
  return { count: bids.length, lastBidAt: latest || null }
}

async function readPublicAuction(db, sessionId, includeVersion = true) {
  if (typeof sessionId !== 'string' || !sessionId.trim()) throw new ApiError('VALIDATION_ERROR', '拍卖场次不能为空')
  const id = sessionId.trim()
  const session = await findById(db, 'auction_sessions', id)
  if (!session || !PUBLIC_STATUSES.includes(session.status)) throw new ApiError('NOT_FOUND', '拍卖不存在或尚未公开')
  const [result, projection] = await Promise.all([
    db.collection('auction_lots').where({ sessionId: session._id }).limit(1000).get(),
    includeVersion ? findById(db, COLLECTION, session._id) : Promise.resolve(null)
  ])
  const current = session.isDemo
    ? result.data.find((lot) => lot.status === 'demo_current')
    : result.data.find((lot) => lot._id === session.currentLotId && lot.status === 'open_bidding')
  const bidStats = await readBidStats(db, session._id, current ? current._id : null)
  const results = result.data.filter((lot) => ['sold', 'open_unsold', 'unsold'].includes(lot.status))
    .sort((a, b) => (b.settledAt || 0) - (a.settledAt || 0))
    .map((lot) => ({
      id: lot._id,
      playerId: lot.playerId,
      profile: lot.playerSnapshot,
      round: lot.round,
      status: lot.status,
      price: lot.status === 'sold' ? lot.soldAmount || lot.currentAmount || 0 : 0,
      teamName: lot.status === 'sold' ? lot.currentTeamNameSnapshot || '' : '',
      settledAt: toIso(lot.settledAt)
    }))
  const progressLots = session.status === 'open_auction'
    ? result.data.filter((lot) => lot.round === 1)
    : result.data.filter((lot) => lot.round === 2)
  const progressSource = progressLots.length ? progressLots : result.data.filter((lot) => lot.round === 1)
  const completedCount = progressSource.filter((lot) => ['sold', 'open_unsold', 'unsold'].includes(lot.status)).length
  const inProgressCount = session.status === 'open_auction'
    ? progressSource.filter((lot) => lot.status === 'open_bidding').length
    : progressSource.filter((lot) => ['dark_auction', 'pending_reverse'].includes(lot.status)).length
  return {
    session: mapSession(session),
    // 服务端时间：前端据此算出手机本地时钟的偏差，再用偏差后的时间算倒计时
    serverNow: Date.now(),
    progress: { current: session.isDemo ? 1 : completedCount + inProgressCount, total: progressSource.length },
    currentLot: current ? {
      id: current._id,
      playerId: current.playerId,
      profile: current.playerSnapshot,
      status: current.status === 'demo_current' ? 'open_bidding' : current.status,
      startPrice: current.startPrice,
      currentAmount: current.currentAmount || 0,
      endAt: toIso(current.endAt),
      pausedAt: toIso(current.pausedAt),
      pausedRemainingMs: current.pausedRemainingMs || 0,
      bidCount: bidStats.count,
      lastBidAt: toIso(bidStats.lastBidAt)
    } : null,
    darkInProgress: session.status === 'dark_auction',
    results,
    liveVersion: projection ? projection.version || 0 : 0,
    liveResultVersion: projection ? projection.resultVersion || 0 : 0
  }
}

function resultSignature(results) {
  return results.map((item) => [
    item.id,
    item.status,
    item.price,
    item.teamName,
    item.settledAt || ''
  ].join(':')).join('|')
}

function buildPublicProjection(publicData, existing, now) {
  const session = publicData.session
  const current = publicData.currentLot
  const signature = resultSignature(publicData.results)
  return {
    _id: session.id,
    sessionId: session.id,
    tournamentId: session.tournamentId,
    name: session.name,
    status: session.status,
    isDemo: session.isDemo,
    currentLotId: current ? current.id : null,
    currentLot: current,
    currentAmount: current ? current.currentAmount : 0,
    endAt: current ? current.endAt : null,
    pausedAt: session.pausedAt || (current && current.pausedAt) || null,
    pausedRemainingMs: current ? current.pausedRemainingMs : 0,
    startedAt: session.startedAt,
    completedAt: session.completedAt,
    timing: session.timing || null,
    progress: publicData.progress,
    resultSignature: signature,
    resultVersion: (existing ? existing.resultVersion || 0 : 0) + (existing && existing.resultSignature === signature ? 0 : 1),
    version: (existing ? existing.version || 0 : 0) + 1,
    schemaVersion: 1,
    createdAt: existing && Number.isSafeInteger(existing.createdAt) ? existing.createdAt : now,
    updatedAt: now
  }
}

async function syncPublicProjection(db, sessionId, now = Date.now()) {
  const session = await findById(db, 'auction_sessions', sessionId)
  if (!session) throw new ApiError('NOT_FOUND', '拍卖场次不存在')
  if (!PUBLIC_STATUSES.includes(session.status)) {
    await removePublicProjection(db, sessionId)
    return null
  }
  const [publicData, existing] = await Promise.all([
    readPublicAuction(db, sessionId, false),
    findById(db, COLLECTION, sessionId)
  ])
  const document = buildPublicProjection(publicData, existing, now)
  const { _id, ...documentData } = document
  await db.collection(COLLECTION).doc(sessionId).set(documentData)
  return document
}

async function rebuildPublicProjection(data, context) {
  const sessionId = typeof data.sessionId === 'string' ? data.sessionId.trim() : ''
  if (!sessionId) throw new ApiError('VALIDATION_ERROR', '拍卖场次不能为空')
  const document = await syncPublicProjection(context.db, sessionId)
  return { projection: document }
}

async function removePublicProjection(db, sessionId) {
  try {
    await db.collection(COLLECTION).doc(sessionId).remove()
    return true
  } catch (error) {
    const message = String(error && error.message || '')
    if (error && (error.code === 'DOCUMENT_NOT_FOUND'
      || message === 'Document not found'
      || /^document\.get:fail document with _id .+ does not exist$/.test(message))) return false
    throw error
  }
}

module.exports = {
  buildPublicProjection,
  readPublicAuction,
  rebuildPublicProjection,
  removePublicProjection,
  syncPublicProjection
}
