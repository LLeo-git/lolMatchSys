const { ApiError, toIso, visibleAvatarFileId } = require('./shared')

const METRICS = ['kills', 'deaths', 'assists', 'cs', 'damage', 'gold']
const WEEK_MS = 7 * 24 * 60 * 60 * 1000
// 全站已发布对局是列表和详情共用的重活，缓存 60s
const RECORDS_CACHE_TTL_MS = 60 * 1000
let recordsCache = null

// 能力雷达的六个维度：全部是「均 / 率」，不受出场次数影响，可以和同位置任何人对标
const RADAR_DIMENSIONS = ['dpm', 'kp', 'gpm', 'cspm', 'kda', 'vspm']
// 同位置样本不足这么多人就退回「全部选手」归一，并在卡片上写明
const RADAR_MIN_SAMPLE = 8
// 分值落在 10–90：50 分就是同位置中位，最弱一项也不会塌到圆心
const RADAR_SCORE_FLOOR = 10
const RADAR_SCORE_SPAN = 80
// 样本少于 3 人时雷达没有意义，直接不给
const RADAR_MIN_PEERS = 3

function finite(value) {
  return typeof value === 'number' && Number.isFinite(value) ? value : 0
}

function pagination(data) {
  const offset = Number.isInteger(data.offset) && data.offset >= 0 ? data.offset : 0
  const limit = Number.isInteger(data.limit) && data.limit > 0 ? Math.min(data.limit, 50) : 20
  return { offset, limit }
}

function publicProfile(value) {
  const profile = value || {}
  return {
    nickname: profile.nickname || '未命名选手',
    gameId: profile.displayGameId || profile.gameId || '未绑定游戏 ID',
    avatarFileId: visibleAvatarFileId(profile),
    currentRankLabel: profile.currentRankLabel || '暂未设置'
  }
}

async function addAvatarUrls(profiles, context) {
  try {
    const urls = await context.getAvatarUrls(profiles.map((profile) => profile.avatarFileId))
    for (const profile of profiles) profile.avatarUrl = urls[profile.avatarFileId] || ''
  } catch (error) {
    console.warn(`[esportsPublic] avatar url resolution failed: ${error.message}`)
    for (const profile of profiles) profile.avatarUrl = ''
  }
}

async function allPublishedGames(db, tournamentId) {
  const items = []
  let offset = 0
  for (;;) {
    const result = await db.collection('esports_games')
      .where({ tournamentId, publishStatus: 'published' })
      .orderBy('gameNumber', 'asc').skip(offset).limit(100).get()
    items.push(...result.data)
    if (result.data.length < 100) return items
    offset += result.data.length
  }
}

// 按 _id 批量取文档：100 个 id 一批用 in 查询，每个 id 最多一条，一次 get 正好取全
async function findByIds(db, collection, ids) {
  const unique = [...new Set(ids.filter(Boolean))]
  const map = new Map()
  for (let start = 0; start < unique.length; start += 100) {
    const result = await db.collection(collection)
      .where({ _id: db.command.in(unique.slice(start, start + 100)) })
      .limit(100)
      .get()
    for (const doc of result.data) map.set(doc._id, doc)
  }
  return map
}

// 对局参与者按 replayJobId 批量取：每局最多 20 人，5 局一批正好 100 条，不超过单次 get 上限
async function participantsByReplayJob(db, jobIds) {
  const unique = [...new Set(jobIds.filter(Boolean))]
  const map = new Map()
  for (let start = 0; start < unique.length; start += 5) {
    const result = await db.collection('esports_game_participants')
      .where({ replayJobId: db.command.in(unique.slice(start, start + 5)) })
      .limit(100)
      .get()
    for (const doc of result.data) {
      const list = map.get(doc.replayJobId) || []
      list.push(doc)
      map.set(doc.replayJobId, list)
    }
  }
  return map
}

async function publishedRecords(context, tournamentId, tournamentName = '') {
  const db = context.db
  const games = await allPublishedGames(db, tournamentId)
  if (!games.length) return []
  const matches = await findByIds(db, 'esports_matches', games.map((game) => game.matchId))
  const valid = games.filter((game) => {
    const match = matches.get(game.matchId)
    return match && match.publishStatus === 'published' && match.status !== 'void'
  })
  if (!valid.length) return []
  const teamIds = []
  for (const game of valid) {
    const match = matches.get(game.matchId)
    teamIds.push(match.homeTeamId, match.awayTeamId)
  }
  const [teams, participants] = await Promise.all([
    findByIds(db, 'esports_teams', teamIds),
    participantsByReplayJob(db, valid.map((game) => game.replayJobId))
  ])
  return valid.map((game) => {
    const match = matches.get(game.matchId)
    const homeTeam = teams.get(match.homeTeamId)
    const awayTeam = teams.get(match.awayTeamId)
    return {
      game,
      match,
      homeTeamName: homeTeam ? homeTeam.name : '战队不存在',
      awayTeamName: awayTeam ? awayTeam.name : '战队不存在',
      tournamentName,
      participants: participants.get(game.replayJobId) || []
    }
  })
}

async function loadAllPublicPublishedRecords(context) {
  const tournaments = []
  let offset = 0
  for (;;) {
    const result = await context.db.collection('esports_tournaments')
      .where({ visibility: 'visible' }).skip(offset).limit(100).get()
    tournaments.push(...result.data)
    if (result.data.length < 100) break
    offset += result.data.length
  }
  const groups = await Promise.all(tournaments.map((tournament) => (
    publishedRecords(context, tournament._id, tournament.name)
  )))
  return groups.flat()
}

// 全站已发布对局是选手列表和选手详情共用的重活，缓存 60s：
// 列表翻页、详情页、雷达对标都直接复用同一份，不再各扫一遍
async function allPublicPublishedRecords(context) {
  const now = Date.now()
  if (recordsCache && now - recordsCache.at < RECORDS_CACHE_TTL_MS) return recordsCache.records
  const records = await loadAllPublicPublishedRecords(context)
  recordsCache = { at: now, records }
  return records
}

function emptyStats() {
  return {
    playerId: '',
    gameIds: new Set(),
    wins: 0,
    losses: 0,
    kills: null,
    deaths: null,
    assists: null,
    cs: null,
    damage: null,
    gold: null,
    vision: null,
    minutes: 0,
    damageTimed: null,
    champions: {}
  }
}

function addMetric(entry, field, value) {
  if (typeof value === 'number' && Number.isFinite(value)) entry[field] = (entry[field] || 0) + value
}

// 对局时间：优先取发布/开赛时间，用于「本周」口径
function recordTime(record, participant) {
  const candidates = [
    record.game.publishedAt,
    record.game.scheduledAt,
    record.game.startedAt,
    record.game.createdAt,
    participant.publishedAt
  ]
  for (const value of candidates) {
    const ms = Number(value)
    if (Number.isFinite(ms) && ms > 0) return ms
  }
  return 0
}

function accumulateStats(entry, record, participant) {
  entry.gameIds.add(record.game._id)
  if (participant.won === true) entry.wins += 1
  if (participant.won === false) entry.losses += 1
  for (const field of METRICS) addMetric(entry, field, participant[field])
  addMetric(entry, 'vision', participant.visionScore)
  if (participant.champion) {
    const tally = entry.champions[participant.champion] || { games: 0, wins: 0 }
    tally.games += 1
    if (participant.won === true) tally.wins += 1
    entry.champions[participant.champion] = tally
  }
  const durationMs = Number(record.game.durationMs)
  if (Number.isFinite(durationMs) && durationMs > 0) {
    entry.minutes += durationMs / 60000
    // 只有带时长对局的伤害才能参与分均，否则会对齐不上分母
    addMetric(entry, 'damageTimed', participant.damage)
  }
}

function statsFromRecords(records, options) {
  const since = Number(options && options.since) || 0
  const result = new Map()
  for (const record of records) {
    for (const participant of record.participants) {
      if (!participant.playerId) continue
      const entry = result.get(participant.playerId) || { ...emptyStats(), playerId: participant.playerId, week: emptyStats() }
      accumulateStats(entry, record, participant)
      if (since > 0 && recordTime(record, participant) >= since) {
        accumulateStats(entry.week, record, participant)
      }
      result.set(participant.playerId, entry)
    }
  }
  return result
}

// 常用英雄：按出场数取前三，不看胜负
function topChampions(champions) {
  return Object.keys(champions || {})
    .map((name) => ({ name, games: champions[name].games, wins: champions[name].wins }))
    .sort((a, b) => b.games - a.games || b.wins - a.wins || a.name.localeCompare(b.name))
    .slice(0, 3)
    .map((item) => item.name)
}

function mapTally(entry) {
  if (!entry) {
    return {
      games: 0,
      wins: 0,
      losses: 0,
      vision: null,
      minutes: 0,
      damageTimed: null,
      champions: [],
      ...Object.fromEntries(METRICS.map((field) => [field, null]))
    }
  }
  return {
    games: entry.gameIds.size,
    wins: entry.wins,
    losses: entry.losses,
    vision: entry.vision,
    minutes: Math.round(entry.minutes * 10) / 10,
    damageTimed: entry.damageTimed,
    champions: topChampions(entry.champions),
    ...Object.fromEntries(METRICS.map((field) => [field, entry[field]]))
  }
}

function mapStats(entry) {
  return {
    ...mapTally(entry),
    week: mapTally(entry ? entry.week : null)
  }
}

// ── 能力雷达 ────────────────────────────────────────────────────────────
// 一次扫完所有已发布对局，按选手累计出六个维度的原始值。
// 分均类指标必须有对局时长，所以没有 durationMs 的对局不参与雷达（仍计入 stats）。
function radarEntriesFromRecords(records) {
  const result = new Map()
  for (const record of records) {
    const durationMs = Number(record.game.durationMs)
    if (!Number.isFinite(durationMs) || durationMs <= 0) continue
    const minutes = durationMs / 60000
    const teamKills = new Map()
    for (const participant of record.participants) {
      teamKills.set(participant.side, (teamKills.get(participant.side) || 0) + finite(participant.kills))
    }
    for (const participant of record.participants) {
      if (!participant.playerId) continue
      const entry = result.get(participant.playerId) || {
        playerId: participant.playerId,
        games: 0,
        minutes: 0,
        kills: 0,
        deaths: 0,
        assists: 0,
        cs: 0,
        damage: 0,
        gold: 0,
        teamKills: 0,
        vision: 0,
        visionMinutes: 0,
        latestPosition: null,
        latestAt: -1
      }
      entry.games += 1
      entry.minutes += minutes
      entry.kills += finite(participant.kills)
      entry.deaths += finite(participant.deaths)
      entry.assists += finite(participant.assists)
      entry.cs += finite(participant.cs)
      entry.damage += finite(participant.damage)
      entry.gold += finite(participant.gold)
      entry.teamKills += teamKills.get(participant.side) || 0
      if (typeof participant.visionScore === 'number' && Number.isFinite(participant.visionScore)) {
        entry.vision += participant.visionScore
        entry.visionMinutes += minutes
      }
      const at = Number(participant.publishedAt) || 0
      if (at >= entry.latestAt) {
        entry.latestAt = at
        entry.latestPosition = participant.position || null
      }
      result.set(participant.playerId, entry)
    }
  }
  return result
}

function radarValues(entry) {
  if (!entry || !entry.games || !(entry.minutes > 0)) return null
  return {
    dpm: entry.damage / entry.minutes,
    kp: entry.teamKills > 0 ? (entry.kills + entry.assists) / entry.teamKills : null,
    gpm: entry.gold / entry.minutes,
    cspm: entry.cs / entry.minutes,
    kda: (entry.kills + entry.assists) / Math.max(entry.deaths, 1),
    vspm: entry.visionMinutes > 0 ? entry.vision / entry.visionMinutes : null
  }
}

// 分值 = 10 + 80 × 在样本里的百分位：最弱 10、最强 90、中位 50
function radarScore(value, peers) {
  if (value === null || !peers.length) return null
  if (peers.length === 1) return 50
  const below = peers.filter((item) => item < value).length
  return Math.round(RADAR_SCORE_FLOOR + RADAR_SCORE_SPAN * below / (peers.length - 1))
}

function buildRadar(records, playerId, position) {
  const entries = radarEntriesFromRecords(records)
  const mine = radarValues(entries.get(playerId))
  if (!mine) return null
  const peers = []
  for (const [id, entry] of entries) {
    const values = radarValues(entry)
    if (!values) continue
    peers.push({ id, position: entry.latestPosition, values })
  }
  const samePosition = position ? peers.filter((peer) => peer.position === position) : []
  const byPosition = samePosition.length >= RADAR_MIN_SAMPLE
  const sample = byPosition ? samePosition : peers
  if (sample.length < RADAR_MIN_PEERS) return null
  return {
    scope: byPosition ? 'position' : 'all',
    sampleSize: sample.length,
    dimensions: RADAR_DIMENSIONS.map((key) => {
      const peersValues = sample.map((peer) => peer.values[key]).filter((value) => value !== null)
      return { key, value: mine[key], score: radarScore(mine[key], peersValues) }
    })
  }
}

// 英雄池 / 位置分布按「全部出场」统计，不受列表分页影响
function championPoolFromRecords(ownRecords, playerId) {
  const pool = new Map()
  for (const record of ownRecords) {
    for (const participant of record.participants) {
      if (participant.playerId !== playerId || !participant.champion) continue
      const entry = pool.get(participant.champion) || { champion: participant.champion, games: 0, wins: 0 }
      entry.games += 1
      if (participant.won === true) entry.wins += 1
      pool.set(participant.champion, entry)
    }
  }
  return [...pool.values()].sort((a, b) => (
    b.games - a.games || b.wins - a.wins || a.champion.localeCompare(b.champion)
  ))
}

function positionShareFromRecords(ownRecords, playerId) {
  const share = new Map()
  for (const record of ownRecords) {
    for (const participant of record.participants) {
      if (participant.playerId !== playerId || !participant.position) continue
      share.set(participant.position, (share.get(participant.position) || 0) + 1)
    }
  }
  return [...share.entries()]
    .map(([position, games]) => ({ position, games }))
    .sort((a, b) => b.games - a.games)
}

function tournamentCountFromRecords(ownRecords) {
  return new Set(ownRecords.map((record) => record.tournamentName).filter(Boolean)).size
}

async function allRegisteredPlayers(db) {
  const items = []
  let offset = 0
  for (;;) {
    const result = await db.collection('esports_players')
      .orderBy('createdAt', 'asc').skip(offset).limit(100).get()
    items.push(...result.data)
    if (result.data.length < 100) return items
    offset += result.data.length
  }
}

async function listPlayers(data, context) {
  const position = data.position || ''
  if (position && !['top', 'jungle', 'mid', 'bot', 'support'].includes(position)) {
    throw new ApiError('VALIDATION_ERROR', '位置无效')
  }
  const search = data.search || ''
  if (search && !/^[\u4e00-\u9fa5a-zA-Z0-9+]{3,16}#[a-zA-Z0-9]{3,5}$/.test(search)) {
    throw new ApiError('VALIDATION_ERROR', '请输入完整游戏 ID')
  }
  const [players, records] = await Promise.all([
    allRegisteredPlayers(context.db),
    allPublicPublishedRecords(context)
  ])
  const weekStart = Date.now() - WEEK_MS
  const stats = statsFromRecords(records, { since: weekStart })
  const playerMap = new Map(players.map((item) => [item._id, item]))
  const ids = new Set([...playerMap.keys(), ...stats.keys()])
  // 每个选手最近一次出场：先一次扫完建 Map，不在选手循环里反复 flatMap
  const latestByPlayer = new Map()
  for (const record of records) {
    for (const participant of record.participants) {
      if (!participant.playerId) continue
      const current = latestByPlayer.get(participant.playerId)
      if (!current || (participant.publishedAt || 0) > (current.publishedAt || 0)) {
        latestByPlayer.set(participant.playerId, participant)
      }
    }
  }
  const items = []
  for (const playerId of ids) {
    const player = playerMap.get(playerId)
    const latestParticipant = latestByPlayer.get(playerId)
    const profile = publicProfile(player || latestParticipant?.profileSnapshot)
    const primaryPosition = player?.primaryPosition || latestParticipant?.position || null
    if (position && primaryPosition !== position) continue
    if (search) {
      const [name, tag] = search.split('#')
      const key = `${name.normalize('NFKC')}#${tag.normalize('NFKC')}`.toLowerCase()
      const currentKey = player?.gameIdKey || latestParticipant?.profileSnapshot?.gameIdKey
      if (currentKey !== key) continue
    }
    items.push({
      id: playerId,
      profile,
      primaryPosition,
      hasAppeared: stats.has(playerId),
      stats: mapStats(stats.get(playerId))
    })
  }
  items.sort((a, b) => b.stats.games - a.stats.games || a.profile.gameId.localeCompare(b.profile.gameId, 'zh-CN'))
  const { offset, limit } = pagination(data)
  const pageItems = items.slice(offset, offset + limit)
  await addAvatarUrls(pageItems.map((item) => item.profile), context)
  return {
    items: pageItems,
    total: items.length,
    weekStart,
    nextOffset: offset + limit < items.length ? offset + limit : null
  }
}

async function getPlayerDetail(data, context) {
  const playerId = typeof data.playerId === 'string' ? data.playerId : ''
  if (!playerId) throw new ApiError('VALIDATION_ERROR', '选手不能为空')
  const [player, records] = await Promise.all([
    context.findById('esports_players', playerId),
    allPublicPublishedRecords(context)
  ])
  const ownRecords = records.map((record) => ({
    ...record,
    participants: record.participants.filter((participant) => participant.playerId === playerId)
  })).filter((record) => record.participants.length)
  if (!player && !ownRecords.length) throw new ApiError('NOT_FOUND', '选手不存在或没有公开记录')
  const latestParticipant = ownRecords.flatMap((record) => record.participants)
    .sort((a, b) => (b.publishedAt || 0) - (a.publishedAt || 0))[0]
  const profile = publicProfile(player || latestParticipant?.profileSnapshot)
  const stats = mapStats(statsFromRecords(ownRecords).get(playerId))
  const appearances = ownRecords.flatMap((record) => record.participants.map((participant) => ({
    gameId: record.game._id,
    matchId: record.match._id,
    tournamentName: record.tournamentName,
    gameNumber: record.game.gameNumber,
    round: record.match.round,
    homeTeamName: record.homeTeamName,
    awayTeamName: record.awayTeamName,
    homeScore: record.match.homeScore,
    awayScore: record.match.awayScore,
    scheduledAt: toIso(record.match.scheduledAt),
    publishedAt: toIso(record.game.publishedAt),
    gameVersion: record.game.gameVersion || null,
    won: participant.won,
    side: participant.side,
    isHome: participant.side === 'home' ? true : participant.side === 'away' ? false : null,
    position: participant.position,
    champion: participant.champion,
    items: participant.items,
    kills: participant.kills,
    deaths: participant.deaths,
    assists: participant.assists,
    cs: participant.cs,
    damage: participant.damage,
    gold: participant.gold
  }))).sort((a, b) => Date.parse(b.publishedAt || 0) - Date.parse(a.publishedAt || 0))
  await addAvatarUrls([profile], context)
  const { offset, limit } = pagination(data)
  const primaryPosition = player?.primaryPosition || latestParticipant?.position || null
  return {
    profile,
    primaryPosition,
    stats,
    tournamentCount: tournamentCountFromRecords(ownRecords),
    championPool: championPoolFromRecords(ownRecords, playerId),
    positionShare: positionShareFromRecords(ownRecords, playerId),
    radar: buildRadar(records, playerId, primaryPosition),
    items: appearances.slice(offset, offset + limit),
    total: appearances.length,
    nextOffset: offset + limit < appearances.length ? offset + limit : null
  }
}

module.exports = { getPlayerDetail, listPlayers }
