const crypto = require('node:crypto')
const cloud = require('wx-server-sdk')
const { ApiError, toIso, visibleAvatarFileId, parseSearch, escapeRegExp } = require('./lib/shared')
const teams = require('./lib/teams')
const matchHandlers = require('./lib/matches')
const statsHandlers = require('./lib/stats')
const auctionHandlers = require('./lib/auctions')
const portal = require('./lib/portal')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()

async function getAvatarUrls(fileIds) {
  const ids = [...new Set(fileIds.filter(Boolean))]
  const urls = {}
  for (let offset = 0; offset < ids.length; offset += 50) {
    const result = await cloud.getTempFileURL({
      fileList: ids.slice(offset, offset + 50).map((fileID) => ({ fileID, maxAge: 3600 }))
    })
    for (const item of result.fileList || []) {
      if (item.fileID && item.tempFileURL) urls[item.fileID] = item.tempFileURL
    }
  }
  return urls
}

function first(result) {
  if (!result || !result.data) return null
  return Array.isArray(result.data) ? result.data[0] || null : result.data
}

async function findById(collection, id) {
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

function normalizeStage(stage) {
  return stage === 'signup' || stage === 'teaming' ? 'registration' : stage
}

async function resolvePlayerAvatars(data) {
  const ids = [...new Set((Array.isArray(data.playerIds) ? data.playerIds : [])
    .filter((id) => typeof id === 'string' && id.trim())
    .slice(0, 100))]
  if (!ids.length) return { urls: {} }
  const result = await db.collection('esports_players').where({ _id: db.command.in(ids) }).field({ avatarFileId: true, avatarReview: true }).get()
  const players = result.data || []
  const urls = await getAvatarUrls(players.map((player) => visibleAvatarFileId(player)))
  const map = {}
  for (const player of players) {
    const fileId = visibleAvatarFileId(player)
    if (fileId && urls[fileId]) map[player._id] = urls[fileId]
  }
  return { urls: map }
}

function mapPublicTournament(document, includeRules = false) {
  if (!document) return null
  const result = {
    id: document._id,
    name: document.name,
    type: document.type,
    stage: normalizeStage(document.stage),
    registrationStartAt: toIso(document.registrationStartAt),
    registrationEndAt: toIso(document.registrationEndAt),
    rulesPublished: Boolean(document.rulesPublishedAt),
    finishedAt: toIso(document.finishedAt)
  }
  if (includeRules) {
    result.rules = document.rulesPublishedAt ? document.publishedRulesSections || [] : []
    result.rulesPublishedAt = toIso(document.rulesPublishedAt)
  }
  return result
}

async function visibleTournament(id) {
  const tournament = await findById('esports_tournaments', id)
  if (!tournament || tournament.visibility !== 'visible') return null
  return tournament
}

async function publicAnnouncements(tournamentId) {
  const result = await db.collection('esports_announcements')
    .where({ tournamentId, publishStatus: 'published' })
    .orderBy('sortOrder', 'asc')
    .orderBy('publishedAt', 'desc')
    .limit(5)
    .get()
  return result.data.map((item) => ({
    id: item._id,
    content: item.content,
    publishedAt: toIso(item.publishedAt),
    sortOrder: item.sortOrder
  }))
}

function compareTournaments(left, right) {
  const stageRank = { registration: 0, signup: 0, teaming: 0, running: 1, draft: 2, finished: 3 }
  const leftRank = stageRank[left.stage] === undefined ? 99 : stageRank[left.stage]
  const rightRank = stageRank[right.stage] === undefined ? 99 : stageRank[right.stage]
  if (leftRank !== rightRank) return leftRank - rightRank
  return Number(right.updatedAt || right.createdAt || 0) - Number(left.updatedAt || left.createdAt || 0)
}

async function getHome() {
  const [settings, result] = await Promise.all([
    findById('esports_settings', 'global'),
    db.collection('esports_tournaments').where({ visibility: 'visible' }).limit(50).get()
  ])
  const pinnedTournamentId = settings && settings.pinnedTournamentId
  const documents = result.data
  const tournamentOptions = [...documents].sort(compareTournaments)
  documents.sort((left, right) => {
    if (left._id === pinnedTournamentId && right._id !== pinnedTournamentId) return -1
    if (right._id === pinnedTournamentId && left._id !== pinnedTournamentId) return 1
    return compareTournaments(left, right)
  })

  return {
    tournaments: documents.map((item) => mapPublicTournament(item)),
    tournamentOptions: tournamentOptions.map((item) => mapPublicTournament(item))
  }
}

async function getTournamentDetail(data) {
  if (typeof data.tournamentId !== 'string' || !data.tournamentId) {
    throw new ApiError('VALIDATION_ERROR', 'tournamentId 不能为空')
  }
  const tournament = await visibleTournament(data.tournamentId)
  if (!tournament) throw new ApiError('NOT_FOUND', '赛事不存在或尚未公开')
  return {
    tournament: mapPublicTournament(tournament, true),
    announcements: await publicAnnouncements(tournament._id)
  }
}

async function getRules(data) {
  const detail = await getTournamentDetail(data)
  return {
    tournamentId: detail.tournament.id,
    publishedAt: detail.tournament.rulesPublishedAt,
    sections: detail.tournament.rules
  }
}

async function listPublicRegistrations(data) {
  if (typeof data.tournamentId !== 'string' || !data.tournamentId) {
    throw new ApiError('VALIDATION_ERROR', 'tournamentId 不能为空')
  }
  const tournament = await visibleTournament(data.tournamentId)
  if (!tournament) throw new ApiError('NOT_FOUND', '赛事不存在或尚未公开')
  const filter = { tournamentId: tournament._id, status: 'active' }
  const positions = ['top', 'jungle', 'mid', 'bot', 'support']
  if (data.position) {
    if (!positions.includes(data.position)) throw new ApiError('VALIDATION_ERROR', '位置无效')
    filter.position = data.position
  }
  const keyword = parseSearch(data.search)
  // 游戏名前缀（gameIdKey 已是 NFKC 小写）或昵称包含；关键字已转义，只做字面匹配
  const where = keyword
    ? db.command.and([
      filter,
      db.command.or([
        { gameIdKey: db.RegExp({ regexp: `^${escapeRegExp(keyword)}` }) },
        { 'profileSnapshot.nickname': db.RegExp({ regexp: escapeRegExp(keyword), options: 'i' }) }
      ])
    ])
    : filter
  const offset = Number.isInteger(data.offset) && data.offset >= 0 ? data.offset : 0
  const limit = Number.isInteger(data.limit) && data.limit > 0 ? Math.min(data.limit, 50) : 20
  const [result, counter] = await Promise.all([
    db.collection('esports_registrations')
      .where(where)
      .orderBy('submittedAt', 'asc')
      .skip(offset)
      .limit(limit)
      .get(),
    findById('esports_registration_counters', tournament._id)
  ])
  const players = await Promise.all(result.data.map((item) => findById('esports_players', item.playerId)))
  let avatarUrls = {}
  try {
    avatarUrls = await getAvatarUrls(players.map((player) => visibleAvatarFileId(player)))
  } catch (error) {
    console.warn(`[esportsPublic] registration avatar resolution failed: ${error.message}`)
  }
  const items = result.data.map((item, index) => ({
    id: item._id,
    playerId: item.playerId,
    nickname: item.profileSnapshot.nickname,
    gameId: item.profileSnapshot.displayGameId,
    avatarUrl: avatarUrls[visibleAvatarFileId(players[index])] || '',
    position: item.position,
    willingSubstitute: item.willingSubstitute,
    currentRankLabel: item.profileSnapshot.currentRankLabel,
    submittedAt: toIso(item.submittedAt)
  }))
  const now = Date.now()
  const registrationOpen = ['registration', 'signup', 'teaming'].includes(tournament.stage)
    && tournament.registrationEnabled
    && (!tournament.registrationStartAt || now >= tournament.registrationStartAt)
    && (!tournament.registrationEndAt || now <= tournament.registrationEndAt)
  return {
    tournament: {
      id: tournament._id,
      name: tournament.name,
      type: tournament.type,
      stage: normalizeStage(tournament.stage),
      registrationEnabled: tournament.registrationEnabled,
      registrationOpen,
      registrationStartAt: toIso(tournament.registrationStartAt),
      registrationEndAt: toIso(tournament.registrationEndAt),
      slots: tournament.slots,
      allowSecondaryPosition: tournament.allowSecondaryPosition
    },
    positionCounts: counter ? counter.positionCounts : Object.fromEntries(positions.map((position) => [position, 0])),
    items,
    nextOffset: result.data.length === limit ? offset + limit : null
  }
}

const actions = {
  getHome,
  getHomePortal: (data) => portal.getHomePortal(data, { db, findById }),
  getHomeSummary: (data) => portal.getHomeSummary(data, { db, findById }),
  getTournamentDetail,
  getRules,
  listPublicRegistrations,
  listTeams: (data) => teams.listTeams(data, { db, findById }),
  getTeamDetail: (data) => teams.getTeamDetail(data, { db, findById }),
  listMatches: (data) => matchHandlers.listMatches(data, { db, findById }),
  getTournamentSchedule: (data) => matchHandlers.getTournamentSchedule(data, { db, findById }),
  getMatchDetail: (data) => matchHandlers.getMatchDetail(data, { db, findById }),
  listPlayers: (data) => statsHandlers.listPlayers(data, { db, findById, getAvatarUrls }),
  getPlayerDetail: (data) => statsHandlers.getPlayerDetail(data, { db, findById, getAvatarUrls }),
  listAuctionSessions: (data) => auctionHandlers.listAuctionSessions(data, { db, findById }),
  getPublicAuction: (data) => auctionHandlers.getPublicAuction(data, { db, findById }),
  resolvePlayerAvatars
}

exports.main = async (event) => {
  const requestId = crypto.randomUUID()
  try {
    const handler = actions[event && event.action]
    if (!handler) throw new ApiError('VALIDATION_ERROR', '不支持的操作')
    const data = event.data && typeof event.data === 'object' && !Array.isArray(event.data)
      ? event.data
      : {}
    return { ok: true, data: await handler(data), requestId }
  } catch (error) {
    if (error instanceof ApiError) {
      return { ok: false, code: error.code, message: error.message, requestId }
    }
    console.error(`[esportsPublic] ${requestId}: ${error.message}`)
    return { ok: false, code: 'INTERNAL_ERROR', message: '内容暂时无法加载，请稍后重试', requestId }
  }
}
