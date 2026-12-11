function calculateStandings(stage, matches, teamNames = new Map(), options = {}) {
  const ids = new Set(stage.teamIds || [])
  const slotIds = new Set()
  for (const match of matches) {
    if (match.homeTeamId) ids.add(match.homeTeamId)
    else if (options.slots && match.homeSlot) slotIds.add(`slot_${match.homeSlot}`)
    if (match.awayTeamId) ids.add(match.awayTeamId)
    else if (options.slots && match.awaySlot) slotIds.add(`slot_${match.awaySlot}`)
  }
  const slotLabel = options.slotLabel || '待定战队'
  const items = new Map([...ids, ...slotIds].map((id) => [id, {
    teamId: id,
    teamName: teamNames.get(id) || (/^slot_\d+$/.test(id) ? `${slotLabel} ${id.slice(5)}` : '待定'),
    played: 0,
    wins: 0,
    losses: 0,
    points: 0,
    gameWins: 0,
    gameLosses: 0,
    gameDiff: 0,
    results: []
  }]))
  for (const match of matches) {
    if (match.status !== 'completed' || match.publishStatus !== 'published' || match.isBye) continue
    const home = items.get(match.homeTeamId)
    const away = items.get(match.awayTeamId)
    if (!home || !away) continue
    home.played += 1; away.played += 1
    home.gameWins += match.homeScore; home.gameLosses += match.awayScore
    away.gameWins += match.awayScore; away.gameLosses += match.homeScore
    const homeWon = match.homeScore > match.awayScore
    if (homeWon) {
      home.wins += 1; home.points += stage.winPoints ?? 1; away.losses += 1
    } else {
      away.wins += 1; away.points += stage.winPoints ?? 1; home.losses += 1
    }
    home.results.push({ opponentId: away.teamId, won: homeWon })
    away.results.push({ opponentId: home.teamId, won: !homeWon })
  }
  const standings = [...items.values()].map((item) => ({ ...item, gameDiff: item.gameWins - item.gameLosses }))
  standings.sort((left, right) => {
    if (left.points !== right.points) return right.points - left.points
    if (left.gameDiff !== right.gameDiff) return right.gameDiff - left.gameDiff
    if (left.wins !== right.wins) return right.wins - left.wins
    const direct = left.results.find((item) => item.opponentId === right.teamId)
    if (direct) return direct.won ? -1 : 1
    return left.teamName.localeCompare(right.teamName, 'zh-CN')
  })
  return standings.map(({ results, ...item }, index) => ({ ...item, rank: index + 1 }))
}

module.exports = { calculateStandings }
