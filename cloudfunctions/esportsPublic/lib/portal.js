const { ApiError, toIso } = require('./shared')
const matchHandlers = require('./matches')

const POSITIONS = ['top', 'jungle', 'mid', 'bot', 'support']
const TYPE_LABELS = { cup: '杯赛', internal: '内战' }
const CATEGORY_LABELS = { fun: '娱乐杯', daily: '每日内战', formal: '正赛' }
const STAGE_STEPS = [
  { key: 'registration', label: '报名并组队' },
  { key: 'running', label: '比赛' },
  { key: 'finished', label: '已结束' }
]
const STAGE_RANK = { registration: 0, signup: 0, teaming: 0, running: 1, draft: 2, finished: 3 }
const SCHEDULE_LIMIT = 4
const SLOT_MINUTES_BY_BEST_OF = { 1: 60, 3: 120, 5: 180 }
// 「已进行」= 已开赛或已结束；报名中、草稿不算
const HELD_STAGES = ['running', 'finished']
// 首页聚合要遍历所有赛事 × 所有对局，缓存 60s：容器复用期间同一份结果直接复用
const HOME_CACHE_TTL_MS = 60 * 1000
const HOME_CACHE_MAX = 20
const homeCache = new Map()

function homeCacheKey(data) {
  return typeof data.tournamentId === 'string' && data.tournamentId ? data.tournamentId : '__default__'
}

function readHomeCache(key, now) {
  const hit = homeCache.get(key)
  return hit && now - hit.at < HOME_CACHE_TTL_MS ? hit.value : null
}

function writeHomeCache(key, value, now) {
  if (homeCache.size >= HOME_CACHE_MAX) homeCache.delete(homeCache.keys().next().value)
  homeCache.set(key, { at: now, value })
}

function normalizeStage(stage) {
  return stage === 'signup' || stage === 'teaming' ? 'registration' : stage
}

function defaultCategory(type) {
  return type === 'internal' ? 'daily' : 'formal'
}

function compareTournaments(left, right) {
  const leftRank = STAGE_RANK[left.stage] === undefined ? 99 : STAGE_RANK[left.stage]
  const rightRank = STAGE_RANK[right.stage] === undefined ? 99 : STAGE_RANK[right.stage]
  if (leftRank !== rightRank) return leftRank - rightRank
  return Number(right.updatedAt || right.createdAt || 0) - Number(left.updatedAt || left.createdAt || 0)
}

function mapTournament(document) {
  if (!document) return null
  const category = document.category || defaultCategory(document.type)
  const now = Date.now()
  const registrationOpen = normalizeStage(document.stage) === 'registration'
    && Boolean(document.registrationEnabled)
    && (!document.registrationStartAt || now >= document.registrationStartAt)
    && (!document.registrationEndAt || now <= document.registrationEndAt)
  return {
    id: document._id,
    name: document.name,
    type: document.type,
    typeLabel: TYPE_LABELS[document.type] || document.type,
    category,
    categoryLabel: CATEGORY_LABELS[category] || category,
    edition: Number.isInteger(document.edition) ? document.edition : null,
    seasonLabel: document.seasonLabel || '',
    description: document.description || '',
    matchDays: document.matchDays || '',
    stage: normalizeStage(document.stage),
    registrationEnabled: Boolean(document.registrationEnabled),
    registrationStartAt: toIso(document.registrationStartAt),
    registrationEndAt: toIso(document.registrationEndAt),
    registrationOpen
  }
}

function stageSteps(stage) {
  const current = STAGE_STEPS.findIndex((step) => step.key === stage)
  return STAGE_STEPS.map((step, index) => ({
    key: step.key,
    label: step.label,
    state: current === -1 ? 'pending' : index < current ? 'done' : index === current ? 'now' : 'pending'
  }))
}

function sumValues(source, keys) {
  return keys.reduce((total, key) => total + (Number(source && source[key]) || 0), 0)
}

function phaseOf(match, now) {
  if (match.status === 'completed') return 'done'
  const start = Date.parse(match.scheduledAt || '')
  if (!Number.isFinite(start)) return 'soon'
  const durationMs = (SLOT_MINUTES_BY_BEST_OF[match.bestOf] || 120) * 60000
  return now >= start && now < start + durationMs ? 'live' : 'soon'
}

async function allVisibleTournaments(db) {
  const items = []
  let offset = 0
  for (;;) {
    const result = await db.collection('esports_tournaments')
      .where({ visibility: 'visible' }).skip(offset).limit(100).get()
    items.push(...result.data)
    if (result.data.length < 100) return items
    offset += result.data.length
  }
}

// 还没绑定真实战队的对局，用席位占位名，别一律写"待定"
function heroTeamName(match, side, teamNames) {
  const name = teamNames.get(match[`${side}TeamId`])
  if (name) return name
  const source = match[`${side}Source`]
  if (source && source.type === 'slot') return `待定战队 ${source.slot}`
  return '待定'
}

// scheduledAt 可能是 Date、时间戳或 ISO 字符串，统一成毫秒
function timeOf(value) {
  if (value instanceof Date) return value.getTime()
  const num = Number(value)
  if (Number.isFinite(num) && num > 0) return num
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) ? parsed : 0
}

// 对局既按 tournamentId 查，也按 stageId 兜底：早期生成的对局可能缺 tournamentId
async function heroMatches(context, tournament, stages) {
  const byId = new Map()
  const direct = await context.db.collection('esports_matches')
    .where({ tournamentId: tournament._id })
    .limit(500).get()
  direct.data.forEach((doc) => byId.set(doc._id, doc))
  const stageIds = stages.map((stage) => stage._id)
  for (let index = 0; index < stageIds.length; index += 50) {
    const chunk = stageIds.slice(index, index + 50)
    const result = await context.db.collection('esports_matches')
      .where({ stageId: context.db.command.in(chunk) })
      .limit(500).get()
    result.data.forEach((doc) => byId.set(doc._id, doc))
  }
  return [...byId.values()]
}

async function buildHero(context, tournament) {
  const [teamResult, counter, stageResult] = await Promise.all([
    context.db.collection('esports_teams')
      .where({ tournamentId: tournament._id, status: context.db.command.in(['forming', 'locked']) })
      .limit(500).get(),
    context.findById('esports_registration_counters', tournament._id),
    context.db.collection('esports_stages')
      .where({ tournamentId: tournament._id })
      .limit(200).get()
  ])
  const teams = teamResult.data
  const stages = stageResult.data
  const matchDocs = await heroMatches(context, tournament, stages)
  const teamNames = new Map(teams.map((team) => [team._id, team.name]))
  const now = Date.now()
  // 与公开赛程同一口径：正式发布的对局，加上已公开"赛程预告"阶段里的草稿对阵
  const previewStageIds = new Set(stages
    .filter((stage) => stage.planning && stage.planPublishStatus === 'published')
    .map((stage) => stage._id))
  const valid = matchDocs.filter((match) => match.status !== 'void' && !match.isBye)
  const playable = valid.filter((match) => match.publishStatus === 'published'
    || (match.publishStatus === 'draft' && previewStageIds.has(match.stageId)))
  const draftCount = valid.length - playable.length
  const upcoming = playable
    .filter((match) => match.status === 'scheduled' && timeOf(match.scheduledAt) > now)
    .sort((left, right) => timeOf(left.scheduledAt) - timeOf(right.scheduledAt))[0] || null
  return {
    teamCount: teams.length,
    registration: {
      used: sumValues(counter && counter.positionCounts, POSITIONS),
      total: sumValues(tournament.slots, POSITIONS)
    },
    schedule: {
      done: playable.filter((match) => match.status === 'completed').length,
      total: playable.length,
      draft: draftCount
    },
    nextMatch: upcoming
      ? {
        matchId: upcoming._id,
        scheduledAt: toIso(upcoming.scheduledAt),
        homeTeamName: heroTeamName(upcoming, 'home', teamNames),
        awayTeamName: heroTeamName(upcoming, 'away', teamNames),
        bestOf: upcoming.bestOf || null
      }
      : null,
    stageSteps: stageSteps(normalizeStage(tournament.stage))
  }
}

async function buildSchedule(context, tournaments) {
  const now = Date.now()
  const groups = await Promise.all(tournaments.map(async (tournament) => {
    const result = await matchHandlers.listMatches({ tournamentId: tournament._id, limit: 50 }, context)
    const category = tournament.category || defaultCategory(tournament.type)
    return result.items.map((item) => ({
      id: item.id,
      tournamentId: item.tournamentId,
      tournamentName: item.tournamentName,
      type: tournament.type,
      typeLabel: TYPE_LABELS[tournament.type] || tournament.type,
      category,
      categoryLabel: CATEGORY_LABELS[category] || category,
      stageName: item.stageName || '',
      groupName: item.groupName || '',
      round: item.round || '',
      roundNo: item.roundNo || null,
      bestOf: item.bestOf || null,
      scheduledAt: item.scheduledAt,
      status: item.status,
      phase: phaseOf(item, now),
      planning: Boolean(item.planning),
      homeTeamName: item.homeTeamName,
      awayTeamName: item.awayTeamName,
      homeScore: item.status === 'completed' ? item.homeScore : null,
      awayScore: item.status === 'completed' ? item.awayScore : null
    }))
  }))
  const all = groups.flat()
  const sorted = [...all].sort((left, right) => {
    const leftDone = left.status === 'completed'
    const rightDone = right.status === 'completed'
    if (leftDone !== rightDone) return leftDone ? 1 : -1
    const difference = Date.parse(left.scheduledAt || 0) - Date.parse(right.scheduledAt || 0)
    return leftDone ? -difference : difference
  })
  const byType = (type) => sorted.filter((item) => item.type === type)
  // 首页每个筛选只展示前 4 场，完整赛程在「全部赛程」页
  const filters = [
    { key: 'all', label: '全部', count: sorted.length, items: sorted.slice(0, SCHEDULE_LIMIT) },
    { key: 'cup', label: '杯赛', count: byType('cup').length, items: byType('cup').slice(0, SCHEDULE_LIMIT) },
    { key: 'internal', label: '内战', count: byType('internal').length, items: byType('internal').slice(0, SCHEDULE_LIMIT) }
  ]
  return { items: sorted.slice(0, SCHEDULE_LIMIT), filters }
}

function standingRows(rows) {
  return (rows || []).map((row) => ({
    rank: row.rank,
    teamId: row.teamId,
    teamName: row.teamName,
    played: row.played,
    wins: row.wins,
    losses: row.losses,
    points: row.points,
    gameWins: row.gameWins,
    gameLosses: row.gameLosses,
    gameDiff: row.gameDiff
  }))
}

async function buildStandings(context, tournament) {
  const schedule = await matchHandlers.getTournamentSchedule({ tournamentId: tournament._id }, context)
  const stage = (schedule.stages || []).find((item) => (
    item.format === 'round_robin' && ((item.groups && item.groups.length) || (item.standings && item.standings.length))
  ))
  if (!stage) return null
  const winPoints = stage.winPoints ?? 1
  const groups = stage.groups && stage.groups.length
    ? stage.groups.map((group) => ({ groupId: group.groupId, name: group.name, rows: standingRows(group.standings) }))
    : [{ groupId: null, name: stage.name, rows: standingRows(stage.standings) }]
  return {
    stageId: stage.id,
    stageName: stage.name,
    winPoints,
    advanceTopN: stage.advanceTopN || null,
    ruleText: `每胜 ${winPoints} 分；同分依次比较净胜局、胜场、相互战绩`,
    groups
  }
}

async function buildHall(context) {
  const result = await context.db.collection('esports_honors')
    .orderBy('createdAt', 'desc').limit(20).get()
  if (!result.data.length) return null
  return {
    total: result.data.length,
    items: result.data.slice(0, 3).map((item) => ({
      id: item._id,
      cupName: item.cupName || '',
      seasonLabel: item.seasonLabel || '',
      edition: Number.isInteger(item.edition) ? item.edition : null,
      team: item.championTeamName || '',
      runnerUp: item.runnerUpTeamName || '',
      score: item.finalScore || '',
      roster: (item.rosterSnapshot || []).map((member) => member.nickname || member.gameId || '').filter(Boolean)
    }))
  }
}

// 全站累计：已发布对局数、对局总时长，以及已开赛或已结束的杯赛 / 内战数量。
// 对局口径与选手页一致：对局已发布、所属场次已发布且未作废；时长只累加有 durationMs 的对局。
async function buildCommunity(context, tournaments) {
  const db = context.db
  let games = 0
  let durationMs = 0
  for (const tournament of tournaments) {
    const gameDocs = []
    let offset = 0
    for (;;) {
      const result = await db.collection('esports_games')
        .where({ tournamentId: tournament._id, publishStatus: 'published' })
        .skip(offset).limit(100).get()
      gameDocs.push(...result.data)
      if (result.data.length < 100) break
      offset += result.data.length
    }
    if (!gameDocs.length) continue
    const matchIds = [...new Set(gameDocs.map((game) => game.matchId).filter(Boolean))]
    const matches = new Map()
    for (let start = 0; start < matchIds.length; start += 100) {
      const result = await db.collection('esports_matches')
        .where({ _id: db.command.in(matchIds.slice(start, start + 100)) })
        .limit(100).get()
      for (const match of result.data) matches.set(match._id, match)
    }
    for (const game of gameDocs) {
      const match = matches.get(game.matchId)
      if (!match || match.publishStatus !== 'published' || match.status === 'void') continue
      games += 1
      const duration = Number(game.durationMs)
      if (Number.isFinite(duration) && duration > 0) durationMs += duration
    }
  }
  const held = (type) => tournaments.filter((tournament) => (
    tournament.type === type && HELD_STAGES.includes(normalizeStage(tournament.stage))
  )).length
  return { games, durationMs, cupCount: held('cup'), internalCount: held('internal') }
}

async function buildHomePortal(data, context) {
  const [settings, tournaments] = await Promise.all([
    context.findById('esports_settings', 'global'),
    allVisibleTournaments(context.db)
  ])
  if (!tournaments.length) {
    return {
      tournament: null,
      tournamentOptions: [],
      hero: null,
      community: { games: 0, durationMs: 0, cupCount: 0, internalCount: 0 },
      schedule: {
        items: [],
        filters: [
          { key: 'all', label: '全部', count: 0, items: [] },
          { key: 'cup', label: '杯赛', count: 0, items: [] },
          { key: 'internal', label: '内战', count: 0, items: [] }
        ]
      },
      standings: null,
      modules: { ranking: null, weekly: null, players: null, hall: null }
    }
  }

  const requestedId = typeof data.tournamentId === 'string' && data.tournamentId ? data.tournamentId : null
  let current = null
  if (requestedId) {
    current = tournaments.find((item) => item._id === requestedId) || null
    if (!current) throw new ApiError('NOT_FOUND', '赛事不存在或尚未公开')
  } else {
    const pinnedId = settings && settings.pinnedTournamentId
    current = tournaments.find((item) => item._id === pinnedId) || [...tournaments].sort(compareTournaments)[0]
  }

  const [hero, schedule, standings, hall, community] = await Promise.all([
    buildHero(context, current),
    buildSchedule(context, tournaments),
    buildStandings(context, current).catch(() => null),
    buildHall(context).catch(() => null),
    buildCommunity(context, tournaments).catch((error) => {
      console.warn(`[esportsPublic] community stats failed: ${error.message}`)
      return null
    })
  ])

  return {
    tournament: mapTournament(current),
    tournamentOptions: [...tournaments].sort(compareTournaments).map((item) => ({
      id: item._id,
      name: item.name,
      stage: normalizeStage(item.stage)
    })),
    hero,
    community,
    schedule,
    standings,
    modules: { ranking: null, weekly: null, players: null, hall }
  }
}

// 缓存按 tournamentId 分键：切换赛事各算一次，之后 60s 内直接命中
async function getHomePortal(data, context) {
  const key = homeCacheKey(data)
  const now = Date.now()
  const cached = readHomeCache(key, now)
  if (cached) return cached
  const value = await buildHomePortal(data, context)
  writeHomeCache(key, value, now)
  return value
}

async function getHomeSummary(data, context) {
  const tournamentId = typeof data.tournamentId === 'string' ? data.tournamentId : ''
  if (!tournamentId) throw new ApiError('VALIDATION_ERROR', '赛事不能为空')
  const tournament = await context.findById('esports_tournaments', tournamentId)
  if (!tournament || tournament.visibility !== 'visible') {
    throw new ApiError('NOT_FOUND', '赛事不存在或尚未公开')
  }
  const [hero, standings] = await Promise.all([
    buildHero(context, tournament),
    buildStandings(context, tournament).catch(() => null)
  ])
  return { tournament: mapTournament(tournament), hero, standings }
}

module.exports = { getHomePortal, getHomeSummary }
