const { ApiError, audit, findById, integerValue, optionalId, requiredString, timestampValue, toIso } = require('./shared')
const { assertPublishable, publishMatch } = require('./matches')
const { allTournamentMatches } = require('./stages')
const { calculateStandings } = require('./rankings')

async function publishStageRound(data, context) {
  const stageId = requiredString(data.stageId, 'stageId', 128)
  const roundNo = integerValue(data.roundNo, '轮次', 1, 1000)
  const result = await context.db.collection('esports_matches')
    .where({ stageId, roundNo, publishStatus: 'draft' }).limit(100).get()
  const drafts = result.data.filter((match) => !match.isBye)
  if (!drafts.length) throw new ApiError('INVALID_STATE', '该轮次没有可发布草稿')
  for (const match of drafts) {
    if (match.homeTeamId && match.awayTeamId) await assertPublishable(context.db, match)
  }
  const unresolved = drafts.find((match) => !match.homeTeamId || !match.awayTeamId)
  if (unresolved) throw new ApiError('INVALID_STATE', '该轮次仍有未确定双方的对阵')
  const items = []
  for (const match of drafts) items.push((await publishMatch({ matchId: match._id }, context)).match)
  await audit(context.db, context, 'publishStageRound', 'stage', stageId, ['roundNo', 'publishStatus'], {
    roundNo,
    matchCount: items.length
  })
  return { stageId, roundNo, items }
}

async function getStageStandings(data, context) {
  const stageId = requiredString(data.stageId, 'stageId', 128)
  const stage = await findById(context.db, 'esports_stages', stageId)
  if (!stage || stage.format !== 'round_robin') throw new ApiError('INVALID_STATE', '只有单循环阶段提供积分榜')
  const groupId = optionalId(data.groupId, 'groupId')
  const groups = stage.groups || []
  if (groupId && !groups.some((group) => group.groupId === groupId)) {
    throw new ApiError('VALIDATION_ERROR', '该阶段没有这个分组')
  }
  const result = await context.db.collection('esports_matches').where({ stageId }).limit(500).get()
  const matches = groupId ? result.data.filter((match) => (match.groupId || null) === groupId) : result.data
  const ids = new Set(groupId ? [] : (stage.teamIds || []))
  for (const match of matches) {
    if (match.homeTeamId) ids.add(match.homeTeamId)
    if (match.awayTeamId) ids.add(match.awayTeamId)
  }
  const teams = await Promise.all([...ids].map((id) => findById(context.db, 'esports_teams', id)))
  const teamNames = new Map(teams.filter(Boolean).map((team) => [team._id, team.name]))
  const standings = calculateStandings({ ...stage, teamIds: [...ids] }, matches, teamNames, { slots: true })
  return {
    stage: { id: stage._id, name: stage.name, winPoints: stage.winPoints ?? 1 },
    groupId: groupId || null,
    groups,
    items: standings.map(({ results, ...item }, index) => ({ ...item, rank: index + 1 })),
    tiebreakers: ['积分', '净胜局', '胜场数', '相互战绩', '队名']
  }
}

function overlaps(left, right) {
  return left.start < right.end && right.start < left.end
}

async function rescheduleStage(data, context) {
  const stageId = requiredString(data.stageId, 'stageId', 128)
  const roundNo = integerValue(data.roundNo, '轮次', 1, 1000, null)
  const fromMatchId = optionalId(data.fromMatchId, 'fromMatchId')
  const startAt = timestampValue(data.startAt, 'startAt')
  if (startAt === null) throw new ApiError('VALIDATION_ERROR', '新的开始时间不能为空')
  const reason = requiredString(data.reason, '改期原因', 200)
  const stage = await findById(context.db, 'esports_stages', stageId)
  if (!stage) throw new ApiError('NOT_FOUND', '阶段不存在')
  const stageMatches = (await context.db.collection('esports_matches').where({ stageId }).limit(500).get()).data
  const anchor = fromMatchId ? stageMatches.find((match) => match._id === fromMatchId) : null
  if (fromMatchId && !anchor) throw new ApiError('NOT_FOUND', '起始对阵不存在')
  const anchorAt = anchor ? Number(anchor.scheduledAt || 0) : null
  const targets = stageMatches
    .filter((match) => !match.isBye && match.status === 'scheduled')
    .filter((match) => (roundNo === null || match.roundNo === roundNo)
      && (anchorAt === null || Number(match.scheduledAt || 0) >= anchorAt))
    .sort((left, right) => (Number(left.scheduledAt || 0) - Number(right.scheduledAt || 0))
      || (left.roundNo - right.roundNo)
      || (left.matchIndex - right.matchIndex))
  if (!targets.length) throw new ApiError('INVALID_STATE', '所选范围内没有可调整时间的对阵')
  const earliest = Number(targets[0].scheduledAt || 0)
  const delta = startAt - earliest
  const plan = targets.map((match) => ({
    match,
    scheduledAt: Number(match.scheduledAt || 0) + delta,
    estimatedDurationMin: match.estimatedDurationMin || 60
  }))
  const windows = plan.map(({ match, scheduledAt, estimatedDurationMin }) => ({
    id: match._id,
    teams: [match.homeTeamId, match.awayTeamId].filter(Boolean),
    start: scheduledAt,
    end: scheduledAt + estimatedDurationMin * 60 * 1000
  }))
  for (let index = 0; index < windows.length; index += 1) {
    for (let other = index + 1; other < windows.length; other += 1) {
      const left = windows[index]
      const right = windows[other]
      if (!left.teams.length || !right.teams.length) continue
      if (!left.teams.some((teamId) => right.teams.includes(teamId))) continue
      if (overlaps(left, right)) throw new ApiError('SCHEDULE_CONFLICT', '调整后同一战队存在时间冲突，请检查时间设置')
    }
  }
  const movingIds = new Set(targets.map((match) => match._id))
  const others = (await allTournamentMatches(context.db, stage.tournamentId))
    .filter((match) => match.status !== 'void' && !match.isBye && !movingIds.has(match._id))
  for (const { match, scheduledAt, estimatedDurationMin } of plan) {
    const teamIds = [match.homeTeamId, match.awayTeamId].filter(Boolean)
    if (!teamIds.length) continue
    const start = scheduledAt
    const end = start + estimatedDurationMin * 60 * 1000
    const conflict = others.find((other) => {
      if (![other.homeTeamId, other.awayTeamId].some((teamId) => teamIds.includes(teamId))) return false
      const otherStart = Number(other.scheduledAt || 0)
      const otherEnd = otherStart + (other.estimatedDurationMin || 60) * 60 * 1000
      return overlaps({ start, end }, { start: otherStart, end: otherEnd })
    })
    if (conflict) throw new ApiError('SCHEDULE_CONFLICT', '调整后与本届其他对阵时间冲突，请重新选择时间')
  }
  const now = Date.now()
  for (const { match, scheduledAt } of plan) {
    await context.db.collection('esports_matches').doc(match._id).update({
      scheduledAt,
      scheduleVersion: (match.scheduleVersion || 1) + 1,
      rescheduleReason: reason,
      updatedAt: now
    })
  }
  await audit(context.db, context, 'rescheduleStage', 'stage', stageId, ['scheduledAt', 'scheduleVersion', 'rescheduleReason'], {
    roundNo,
    fromMatchId,
    reason,
    matchCount: plan.length,
    before: { startAt: toIso(earliest) },
    after: { startAt: toIso(startAt) }
  })
  return { stageId, roundNo, fromMatchId, updatedCount: plan.length }
}

module.exports = { getStageStandings, publishStageRound, rescheduleStage }
