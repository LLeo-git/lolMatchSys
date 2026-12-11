const { ApiError, toIso } = require('./shared')

async function listMyMatches(data, context) {
  const tournamentId = data.tournamentId === undefined || data.tournamentId === null ? '' : data.tournamentId
  if (typeof tournamentId !== 'string') throw new ApiError('VALIDATION_ERROR', '赛事参数无效')
  const offset = Number.isInteger(data.offset) && data.offset >= 0 ? data.offset : 0
  const limit = Number.isInteger(data.limit) && data.limit > 0 ? Math.min(data.limit, 50) : 20
  const filter = { playerId: context.playerId }
  if (tournamentId) filter.tournamentId = tournamentId
  const result = await context.db.collection('esports_game_participants')
    .where(filter).orderBy('publishedAt', 'desc').skip(offset).limit(limit).get()
  const items = []
  for (const participant of result.data) {
    const game = await context.db.collection('esports_games').doc(participant.gameId).get()
      .then((value) => Array.isArray(value.data) ? value.data[0] : value.data)
      .catch((error) => {
        if (error.code === 'DOCUMENT_NOT_FOUND' || error.message === 'Document not found') return null
        throw error
      })
    if (!game || game.publishStatus !== 'published' || game.replayJobId !== participant.replayJobId) continue
    const match = await context.db.collection('esports_matches').doc(game.matchId).get()
      .then((value) => Array.isArray(value.data) ? value.data[0] : value.data)
      .catch((error) => {
        if (error.code === 'DOCUMENT_NOT_FOUND' || error.message === 'Document not found') return null
        throw error
      })
    if (!match || match.publishStatus !== 'published' || match.status === 'void') continue
    const tournament = await context.db.collection('esports_tournaments').doc(match.tournamentId).get()
      .then((value) => Array.isArray(value.data) ? value.data[0] : value.data)
      .catch((error) => {
        if (error.code === 'DOCUMENT_NOT_FOUND' || error.message === 'Document not found') return null
        throw error
      })
    if (!tournament || tournament.visibility !== 'visible') continue
    const [homeTeam, awayTeam] = await Promise.all([
      context.db.collection('esports_teams').doc(match.homeTeamId).get(),
      context.db.collection('esports_teams').doc(match.awayTeamId).get()
    ])
    const home = Array.isArray(homeTeam.data) ? homeTeam.data[0] : homeTeam.data
    const away = Array.isArray(awayTeam.data) ? awayTeam.data[0] : awayTeam.data
    items.push({
      gameId: game._id,
      matchId: match._id,
      tournamentName: tournament.name,
      round: match.round,
      gameNumber: game.gameNumber,
      homeTeamName: home?.name || '战队不存在',
      awayTeamName: away?.name || '战队不存在',
      homeScore: match.homeScore,
      awayScore: match.awayScore,
      scheduledAt: toIso(match.scheduledAt),
      publishedAt: toIso(game.publishedAt),
      won: participant.won,
      side: participant.side,
      position: participant.position,
      champion: participant.champion,
      kills: participant.kills,
      deaths: participant.deaths,
      assists: participant.assists,
      cs: participant.cs,
      damage: participant.damage,
      gold: participant.gold
    })
  }
  return { items, nextOffset: result.data.length === limit ? offset + limit : null }
}

module.exports = { listMyMatches }
