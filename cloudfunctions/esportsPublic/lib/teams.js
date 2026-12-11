const { ApiError, toIso } = require('./shared')

function publicProfile(snapshot) {
  const profile = snapshot || {}
  return {
    nickname: profile.nickname || '未命名选手',
    gameId: profile.displayGameId || '未绑定游戏 ID',
    currentRankLabel: profile.currentRankLabel || '暂未设置'
  }
}

async function visibleTournament(findById, tournamentId) {
  const tournament = await findById('esports_tournaments', tournamentId)
  if (!tournament || tournament.visibility !== 'visible') {
    throw new ApiError('NOT_FOUND', '赛事不存在或尚未公开')
  }
}

function pagination(data) {
  const offset = Number.isInteger(data.offset) && data.offset >= 0 ? data.offset : 0
  const limit = Number.isInteger(data.limit) && data.limit > 0 ? Math.min(data.limit, 50) : 20
  return { offset, limit }
}

async function listTeams(data, context) {
  if (typeof data.tournamentId !== 'string' || !data.tournamentId) {
    throw new ApiError('VALIDATION_ERROR', 'tournamentId 不能为空')
  }
  await visibleTournament(context.findById, data.tournamentId)
  const status = data.status || 'all'
  if (!['forming', 'locked', 'all'].includes(status)) {
    throw new ApiError('VALIDATION_ERROR', '战队状态无效')
  }
  const filter = { tournamentId: data.tournamentId }
  if (status === 'all') filter.status = context.db.command.in(['forming', 'locked'])
  else filter.status = status
  const { offset, limit } = pagination(data)
  const result = await context.db.collection('esports_teams')
    .where(filter)
    .orderBy('updatedAt', 'desc')
    .skip(offset)
    .limit(limit)
    .get()
  const items = await Promise.all(result.data.map(async (team) => {
    const count = await context.db.collection('esports_team_members')
      .where({ teamId: team._id, status: 'active' })
      .count()
    return {
      id: team._id,
      name: team.name,
      status: team.status,
      memberCount: count.total,
      maxMembers: 5,
      updatedAt: toIso(team.updatedAt)
    }
  }))
  return { items, nextOffset: result.data.length === limit ? offset + limit : null }
}

async function getTeamDetail(data, context) {
  if (typeof data.teamId !== 'string' || !data.teamId) {
    throw new ApiError('VALIDATION_ERROR', 'teamId 不能为空')
  }
  const team = await context.findById('esports_teams', data.teamId)
  if (!team || team.status === 'disbanded') throw new ApiError('NOT_FOUND', '战队不存在或已解散')
  await visibleTournament(context.findById, team.tournamentId)
  const result = await context.db.collection('esports_team_members')
    .where({ teamId: team._id, status: 'active' })
    .orderBy('joinedAt', 'asc')
    .limit(6)
    .get()
  return {
    team: {
      id: team._id,
      tournamentId: team.tournamentId,
      name: team.name,
      status: team.status,
      memberCount: result.data.length,
      maxMembers: 5,
      updatedAt: toIso(team.updatedAt)
    },
    members: result.data.map((member) => ({
      // 战队页成员可点进选手详情；playerId 已在公开报名名单中公开
      playerId: member.playerId,
      position: member.position,
      joinedAt: toIso(member.joinedAt),
      isCaptain: member.playerId === team.captainPlayerId,
      profile: publicProfile(member.profileSnapshot)
    }))
  }
}

module.exports = { getTeamDetail, listTeams }
