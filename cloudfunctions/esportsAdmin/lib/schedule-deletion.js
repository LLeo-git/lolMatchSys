const { ApiError, audit, findById, requiredString } = require('./shared')

async function deleteSchedule(data, context) {
  const tournamentId = requiredString(data.tournamentId, 'tournamentId', 128)
  const stageId = data.stageId ? requiredString(data.stageId, 'stageId', 128) : null
  const tournament = await findById(context.db, 'esports_tournaments', tournamentId)
  if (!tournament) throw new ApiError('NOT_FOUND', '赛事不存在')

  let stages = []
  if (stageId) {
    const stage = await findById(context.db, 'esports_stages', stageId)
    if (!stage || stage.tournamentId !== tournamentId) throw new ApiError('NOT_FOUND', '阶段不存在')
    stages = [stage]
  } else {
    stages = (await context.db.collection('esports_stages').where({ tournamentId }).limit(200).get()).data
  }

  const matches = (await context.db.collection('esports_matches')
    .where(stageId ? { stageId } : { tournamentId })
    .limit(1000)
    .get()).data
  const protectedMatches = matches.filter((match) => match.publishStatus === 'published'
    || (match.status === 'completed' && !match.isBye))
  if (protectedMatches.length) {
    throw new ApiError(
      'INVALID_STATE',
      `有 ${protectedMatches.length} 场对阵已正式发布或已完成，请先作废或撤回后再删除赛程`
    )
  }

  let removedMatches = 0
  for (const match of matches) {
    await context.db.collection('esports_matches').doc(match._id).remove()
    removedMatches += 1
  }
  for (const stage of stages) {
    await context.db.collection('esports_stages').doc(stage._id).remove()
  }

  await audit(context.db, context, 'deleteSchedule', stageId ? 'stage' : 'tournament', stageId || tournamentId, ['stages', 'matches'], {
    tournamentId,
    stageId,
    stageCount: stages.length,
    matchCount: removedMatches
  })
  return { tournamentId, stageId, stageCount: stages.length, matchCount: removedMatches }
}

module.exports = { deleteSchedule }
