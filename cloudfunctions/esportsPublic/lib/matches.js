const { ApiError, toIso } = require('./shared')
const { calculateStandings } = require('./standings')

function publicProfile(snapshot) {
  const profile = snapshot || {}
  return {
    nickname: profile.nickname || '未命名选手',
    gameId: profile.displayGameId || '未绑定游戏 ID',
    currentRankLabel: profile.currentRankLabel || '暂未设置'
  }
}

async function buildContext(db, tournamentId) {
  const [stages, groups, teams] = await Promise.all([
    db.collection('esports_stages').where({ tournamentId }).limit(200).get(),
    db.collection('esports_groups').where({ tournamentId }).limit(200).get(),
    db.collection('esports_teams').where({ tournamentId }).limit(500).get()
  ])
  const stageById = new Map(stages.data.map((stage) => [stage._id, stage]))
  const teamById = new Map(teams.data.map((team) => [team._id, team]))
  const groupNames = new Map()
  for (const group of groups.data) groupNames.set(group._id, group.name)
  for (const stage of stages.data) {
    for (const group of stage.groups || []) groupNames.set(group.groupId, group.name)
  }
  const stageNames = new Map(stages.data.map((stage) => [stage._id, stage.name]))
  return { stageById, teamById, groupNames, stageNames }
}

function sourceLabel(source, ctx) {
  if (!source) return null
  if (source.type === 'slot') {
    const groupName = source.groupId ? ctx.groupNames.get(source.groupId) : ''
    return groupName ? `${groupName}席位 ${source.slot}` : `待定战队 ${source.slot}`
  }
  if (source.type === 'group_rank') {
    const stageName = ctx.stageNames.get(source.stageId) || '上一阶段'
    const groupName = ctx.groupNames.get(source.groupId) || ''
    return `${stageName} ${groupName}第 ${source.rank} 名`.replace(/\s+/g, ' ').trim()
  }
  if (source.type === 'winner') return '上一场胜者'
  if (source.type === 'seed') return `种子 ${source.seed}`
  return null
}

function publicTeamName(match, side, ctx) {
  const teamId = match[`${side}TeamId`]
  const team = teamId ? ctx.teamById.get(teamId) : null
  if (team) return team.name
  const label = sourceLabel(match[`${side}Source`], ctx)
  if (label) return label
  return match.isBye && !teamId ? '轮空' : '待定'
}

async function visibleTournament(findById, tournamentId) {
  const tournament = await findById('esports_tournaments', tournamentId)
  if (!tournament || tournament.visibility !== 'visible') {
    throw new ApiError('NOT_FOUND', '赛事不存在或尚未公开')
  }
  return tournament
}

function publicMatch(match, ctx, tournamentName = '') {
  const stage = match.stageId ? ctx.stageById.get(match.stageId) || null : null
  return {
    id: match._id,
    tournamentId: match.tournamentId,
    tournamentName,
    stageId: match.stageId || null,
    stageName: stage ? stage.name : '',
    groupId: match.groupId || null,
    groupName: match.groupId ? ctx.groupNames.get(match.groupId) || '' : '',
    round: match.round,
    roundNo: match.roundNo || null,
    homeTeamId: match.homeTeamId,
    homeTeamName: publicTeamName(match, 'home', ctx),
    awayTeamId: match.awayTeamId,
    awayTeamName: publicTeamName(match, 'away', ctx),
    isBye: Boolean(match.isBye),
    planning: match.publishStatus !== 'published',
    bestOf: match.bestOf,
    scheduledAt: toIso(match.scheduledAt),
    status: match.status,
    publishStatus: match.publishStatus,
    homeScore: match.homeScore,
    awayScore: match.awayScore,
    publishedAt: toIso(match.publishedAt)
  }
}

function publicParticipant(participant) {
  return {
    // 已映射到选手档案时才有 playerId，对局页据此跳转选手详情（playerId 本身已在公开报名名单中公开）
    playerId: participant.playerId || null,
    rawGameId: participant.rawGameId || null,
    mappingStatus: participant.mappingStatus,
    side: participant.side,
    position: participant.position,
    champion: participant.champion,
    items: participant.items || [],
    kills: participant.kills,
    deaths: participant.deaths,
    assists: participant.assists,
    cs: participant.cs,
    damage: participant.damage,
    gold: participant.gold,
    level: participant.level,
    visionScore: participant.visionScore,
    won: participant.won,
    profile: publicProfile(participant.profileSnapshot || {
      nickname: participant.rawGameName,
      displayGameId: participant.rawGameId
    })
  }
}

async function publicGames(db, match, findById) {
  const result = await db.collection('esports_games')
    .where({ matchId: match._id, publishStatus: 'published' })
    .orderBy('gameNumber', 'asc')
    .limit(5)
    .get()
  const games = []
  for (const game of result.data) {
    const replayJob = game.replayJobId && !game.gameVersion
      ? await findById('esports_replay_jobs', game.replayJobId)
      : null
    const participants = game.replayJobId ? await db.collection('esports_game_participants')
      .where({ replayJobId: game.replayJobId }).limit(20).get() : { data: [] }
    games.push({
      id: game._id,
      gameNumber: game.gameNumber,
      sourceType: game.sourceType,
      winnerSide: game.winnerTeamId === match.homeTeamId ? 'home' : 'away',
      forfeitSide: game.sourceType === 'forfeit'
        ? game.forfeitTeamId === match.homeTeamId ? 'home' : 'away'
        : null,
      homeSide: game.homeSide || null,
      durationMs: game.durationMs,
      gameVersion: game.gameVersion || replayJob?.preview?.gameVersion || null,
      teamStats: game.teamStats || null,
      publishedAt: toIso(game.publishedAt),
      participants: participants.data.map(publicParticipant)
        .sort((a, b) => a.side.localeCompare(b.side) || a.rawGameId?.localeCompare(b.rawGameId || '') || 0)
    })
  }
  return games
}

function pagination(data) {
  const offset = Number.isInteger(data.offset) && data.offset >= 0 ? data.offset : 0
  const limit = Number.isInteger(data.limit) && data.limit > 0 ? Math.min(data.limit, 50) : 20
  return { offset, limit }
}

async function allPublishedMatches(db, tournamentId) {
  const items = []
  let offset = 0
  for (;;) {
    const result = await db.collection('esports_matches')
      .where({ tournamentId, publishStatus: 'published', status: db.command.neq('void') })
      .orderBy('scheduledAt', 'asc').skip(offset).limit(100).get()
    items.push(...result.data)
    if (result.data.length < 100) return items
    offset += result.data.length
  }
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

async function planningDraftMatches(db, tournamentId) {
  const stageResult = await db.collection('esports_stages').where({ tournamentId }).limit(100).get()
  const stageIds = stageResult.data
    .filter((stage) => stage.planning && stage.planPublishStatus === 'published')
    .map((stage) => stage._id)
  const items = []
  for (const stageId of stageIds) {
    const result = await db.collection('esports_matches').where({ stageId }).limit(500).get()
    items.push(...result.data.filter((match) => match.publishStatus === 'draft' && match.status !== 'void'))
  }
  return items
}

async function listMatches(data, context) {
  const { offset, limit } = pagination(data)
  const hasTournamentId = data.tournamentId !== undefined && data.tournamentId !== null && data.tournamentId !== ''
  if (hasTournamentId && typeof data.tournamentId !== 'string') {
    throw new ApiError('VALIDATION_ERROR', 'tournamentId 无效')
  }
  const tournaments = hasTournamentId
    ? [await visibleTournament(context.findById, data.tournamentId)]
    : await allVisibleTournaments(context.db)
  const groups = await Promise.all(tournaments.map(async (tournament) => {
    const [published, planning, ctx] = await Promise.all([
      allPublishedMatches(context.db, tournament._id),
      planningDraftMatches(context.db, tournament._id),
      buildContext(context.db, tournament._id)
    ])
    const merged = new Map(planning.map((match) => [match._id, match]))
    for (const match of published) merged.set(match._id, match)
    return [...merged.values()].map((match) => ({ match, tournamentName: tournament.name, ctx }))
  }))
  const matches = groups.flat().sort((left, right) => {
    const leftCompleted = left.match.status === 'completed'
    const rightCompleted = right.match.status === 'completed'
    if (leftCompleted !== rightCompleted) return leftCompleted ? 1 : -1
    const timeDifference = Number(left.match.scheduledAt || 0) - Number(right.match.scheduledAt || 0)
    return (leftCompleted ? -timeDifference : timeDifference)
      || String(left.match._id).localeCompare(String(right.match._id))
  })
  const pageItems = matches.slice(offset, offset + limit)
  return {
    items: pageItems.map(({ match, tournamentName, ctx }) => publicMatch(match, ctx, tournamentName)),
    nextOffset: offset + limit < matches.length ? offset + limit : null
  }
}

async function getMatchDetail(data, context) {
  if (typeof data.matchId !== 'string' || !data.matchId) {
    throw new ApiError('VALIDATION_ERROR', 'matchId 不能为空')
  }
  const match = await context.findById('esports_matches', data.matchId)
  if (!match || match.publishStatus !== 'published' || match.status === 'void') {
    throw new ApiError('NOT_FOUND', '对阵不存在或尚未发布')
  }
  const tournament = await visibleTournament(context.findById, match.tournamentId)
  const ctx = await buildContext(context.db, match.tournamentId)
  const result = await Promise.all([
    Promise.resolve(publicMatch(match, ctx, tournament.name)),
    context.db.collection('esports_team_members').where({ teamId: match.homeTeamId, status: 'active' }).orderBy('joinedAt', 'asc').limit(6).get(),
    context.db.collection('esports_team_members').where({ teamId: match.awayTeamId, status: 'active' }).orderBy('joinedAt', 'asc').limit(6).get(),
    publicGames(context.db, match, context.findById)
  ])
  const mapMember = (member) => ({
    position: member.position,
    profile: publicProfile(member.profileSnapshot)
  })
  return {
    match: result[0],
    homeMembers: result[1].data.map(mapMember),
    awayMembers: result[2].data.map(mapMember),
    games: result[3]
  }
}

function publicMatchSource(source) {
  if (!source || typeof source !== 'object') return null
  if (source.type === 'winner') return { type: 'winner', matchId: source.matchId || null }
  if (source.type === 'group_rank') {
    return { type: 'group_rank', stageId: source.stageId || null, rank: source.rank || null }
  }
  if (source.type === 'team') return { type: 'team', teamId: source.teamId || null }
  if (source.type === 'seed') return { type: 'seed', seed: source.seed || null }
  if (source.type === 'slot') return { type: 'slot', slot: source.slot || null }
  return null
}

function scheduleMatch(match, ctx, tournamentName) {
  const item = publicMatch(match, ctx, tournamentName)
  return {
    ...item,
    planning: match.publishStatus !== 'published',
    matchIndex: Number.isInteger(match.matchIndex) ? match.matchIndex : null,
    nextMatchId: match.nextMatchId || null,
    nextSlot: match.nextSlot || null,
    homeSource: publicMatchSource(match.homeSource),
    awaySource: publicMatchSource(match.awaySource),
    winnerTeamId: match.status === 'completed'
      ? match.homeScore > match.awayScore ? match.homeTeamId : match.awayTeamId
      : null
  }
}

async function getTournamentSchedule(data, context) {
  if (typeof data.tournamentId !== 'string' || !data.tournamentId) {
    throw new ApiError('VALIDATION_ERROR', 'tournamentId 不能为空')
  }
  const tournament = await visibleTournament(context.findById, data.tournamentId)
  const [stageResult, publishedMatches] = await Promise.all([
    context.db.collection('esports_stages').where({ tournamentId: tournament._id }).orderBy('createdAt', 'asc').limit(100).get(),
    allPublishedMatches(context.db, tournament._id)
  ])
  const planningStageIds = stageResult.data
    .filter((stage) => stage.planning && stage.planPublishStatus === 'published')
    .map((stage) => stage._id)
  const planningMatches = []
  for (const stageId of planningStageIds) {
    const result = await context.db.collection('esports_matches').where({ stageId }).limit(500).get()
    planningMatches.push(...result.data.filter((match) => match.publishStatus === 'draft' && match.status !== 'void'))
  }
  const matchMap = new Map(planningMatches.map((match) => [match._id, match]))
  for (const match of publishedMatches) matchMap.set(match._id, match)
  const matches = [...matchMap.values()].sort((left, right) => (
    Number(left.scheduledAt || 0) - Number(right.scheduledAt || 0)
    || String(left._id).localeCompare(String(right._id))
  ))
  const stageDocuments = new Map(stageResult.data.map((stage) => [stage._id, stage]))
  const ctx = await buildContext(context.db, tournament._id)
  const grouped = new Map()
  for (const match of matches) {
    const key = stageDocuments.has(match.stageId) ? match.stageId : 'manual'
    if (!grouped.has(key)) grouped.set(key, [])
    grouped.get(key).push(match)
  }
  const stageIds = [...stageDocuments.keys(), 'manual'].filter((id) => grouped.has(id))
  const stages = []
  for (const id of stageIds) {
    const stage = id === 'manual'
      ? { _id: 'manual', name: '赛程', format: 'manual', teamIds: [] }
      : stageDocuments.get(id)
    const stageMatches = grouped.get(id)
    const items = stageMatches.map((match) => scheduleMatch(match, ctx, tournament.name))
    const itemById = new Map(items.map((item) => [item.id, item]))
    const teamNames = new Map()
    for (const match of stageMatches) {
      for (const teamId of [match.homeTeamId, match.awayTeamId]) {
        const team = teamId ? ctx.teamById.get(teamId) : null
        if (team) teamNames.set(team._id, team.name)
      }
    }
    const playable = stageMatches.filter((match) => !match.isBye)
    const planning = stageMatches.some((match) => match.publishStatus !== 'published')
    const stageGroups = stage.groups || []
    const groups = stageGroups.map((group) => {
      const groupMatches = stageMatches.filter((match) => match.groupId === group.groupId)
      const ids = new Set()
      for (const match of groupMatches) {
        if (match.homeTeamId) ids.add(match.homeTeamId)
        if (match.awayTeamId) ids.add(match.awayTeamId)
      }
      return {
        groupId: group.groupId,
        name: group.name,
        matches: groupMatches.map((match) => itemById.get(match._id)),
        standings: stage.format === 'round_robin'
          ? calculateStandings({ ...stage, teamIds: [...ids] }, groupMatches, teamNames, { slots: true, slotLabel: `${group.name}席位` })
          : []
      }
    })
    stages.push({
      id: stage._id,
      name: stage.name,
      format: stage.format,
      planning,
      bestOf: stage.bestOf || null,
      winPoints: stage.winPoints ?? 1,
      advanceFromStageId: stage.advanceFromStageId || null,
      advanceTopN: stage.advanceTopN || null,
      totalCount: playable.length,
      completedCount: playable.filter((match) => match.status === 'completed').length,
      matches: items,
      groups,
      standings: stage.format === 'round_robin' && !groups.length
        ? calculateStandings(stage, stageMatches, teamNames, { slots: true })
        : []
    })
  }
  return {
    tournament: { id: tournament._id, name: tournament.name, type: tournament.type, stage: tournament.stage },
    stages
  }
}

module.exports = { getMatchDetail, getTournamentSchedule, listMatches }
