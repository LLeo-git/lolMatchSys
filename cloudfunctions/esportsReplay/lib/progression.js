const { ApiError, findById } = require('./shared')

function calculateStandings(stage, matches, teamNames = new Map()) {
  const ids = new Set(stage.teamIds || [])
  for (const match of matches) {
    if (match.homeTeamId) ids.add(match.homeTeamId)
    if (match.awayTeamId) ids.add(match.awayTeamId)
  }
  const items = new Map([...ids].map((id) => [id, {
    teamId: id,
    teamName: teamNames.get(id) || '待定',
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
  return standings
}

function stageMatchesCompleted(matches) {
  const playable = matches.filter((match) => !match.isBye)
  return playable.length > 0 && playable.every((match) => match.publishStatus === 'published' && match.status === 'completed')
}

async function teamNames(db, stage, matches) {
  const ids = new Set(stage.teamIds || [])
  for (const match of matches) {
    if (match.homeTeamId) ids.add(match.homeTeamId)
    if (match.awayTeamId) ids.add(match.awayTeamId)
  }
  const teams = await Promise.all([...ids].map((id) => findById(db, 'esports_teams', id)))
  return new Map(teams.filter(Boolean).map((team) => [team._id, team.name]))
}

async function resolveRankAdvancements(transaction, sourceStageId, now) {
  const source = await findById(transaction, 'esports_stages', sourceStageId)
  if (!source || source.format !== 'round_robin') return
  const targets = await transaction.collection('esports_stages').where({ advanceFromStageId: sourceStageId }).limit(100).get()
  if (!targets.data.length) return
  const matches = (await transaction.collection('esports_matches').where({ stageId: sourceStageId }).limit(500).get()).data
  const standings = calculateStandings(source, matches, await teamNames(transaction, source, matches))
  const complete = stageMatchesCompleted(matches)
  for (const stage of targets.data) {
    const targetMatches = await transaction.collection('esports_matches').where({ stageId: stage._id }).limit(500).get()
    for (const match of targetMatches.data) {
      for (const side of ['home', 'away']) {
        const teamField = `${side}TeamId`
        const sourceField = `${side}Source`
        const slot = match[sourceField]
        if (!slot || slot.type !== 'group_rank' || slot.stageId !== sourceStageId) continue
        const teamId = complete ? standings[slot.rank - 1]?.teamId || null : null
        if ((match[teamField] || null) === teamId) continue
        if (match.publishStatus === 'published' || match.status === 'completed') {
          throw new ApiError('INVALID_STATE', '排名晋级目标已发布或完成，不能自动覆盖')
        }
        await transaction.collection('esports_matches').doc(match._id).update({
          [teamField]: teamId,
          updatedAt: now
        })
      }
    }
  }
}

async function syncAdvancement(transaction, match, winnerTeamId, now) {
  if (match.nextMatchId) {
    const next = await findById(transaction, 'esports_matches', match.nextMatchId)
    if (next && next.status !== 'void') {
      const field = match.nextSlot === 'away' ? 'awayTeamId' : 'homeTeamId'
      const sourceField = match.nextSlot === 'away' ? 'awaySource' : 'homeSource'
      if (next[field] !== winnerTeamId) {
        if (next.publishStatus === 'published' || next.status === 'completed') {
          throw new ApiError('INVALID_STATE', '后续对阵已发布或完成，请先处理后续对阵再修改前序成绩')
        }
        await transaction.collection('esports_matches').doc(next._id).update({
          [field]: winnerTeamId || null,
          [sourceField]: winnerTeamId ? { type: 'team', teamId: winnerTeamId } : { type: 'winner', matchId: match._id },
          updatedAt: now
        })
        if (!winnerTeamId) await syncAdvancement(transaction, { ...next, [field]: null }, null, now)
      }
    }
  }
  if (match.stageId) await resolveRankAdvancements(transaction, match.stageId, now)
}

module.exports = { syncAdvancement }
