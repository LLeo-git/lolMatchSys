const {
  ApiError,
  audit,
  deterministicId,
  findById,
  integerValue,
  optionalId,
  optionalString,
  pagination,
  requiredString,
  rollbackTransaction,
  timestampValue,
  toIso
} = require('./shared')
const { assertRankSourceReady, assertTeamTimeAvailable } = require('./stages')

function sourceLabel(source, groupNames, stageNames) {
  if (!source) return null
  if (source.type === 'slot') {
    const groupName = source.groupId ? groupNames.get(source.groupId) : ''
    return groupName ? `${groupName}席位 ${source.slot}` : `待定战队 ${source.slot}`
  }
  if (source.type === 'group_rank') {
    const stageName = stageNames.get(source.stageId) || '上一阶段'
    const groupName = groupNames.get(source.groupId) || ''
    return `${stageName} ${groupName}第 ${source.rank} 名`.replace(/\s+/g, ' ').trim()
  }
  if (source.type === 'winner') return '上一场胜者'
  if (source.type === 'seed') return `种子 ${source.seed}`
  return null
}

async function createMatchMapper(db, tournamentId) {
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
  return (match) => {
    const stage = match.stageId ? stageById.get(match.stageId) || null : null
    const homeTeam = match.homeTeamId ? teamById.get(match.homeTeamId) || null : null
    const awayTeam = match.awayTeamId ? teamById.get(match.awayTeamId) || null : null
    return {
      id: match._id,
      tournamentId: match.tournamentId,
      stageId: match.stageId || null,
      stageName: stage ? stage.name : '旧版手工赛程',
      stageFormat: stage ? stage.format : 'manual',
      planning: Boolean(stage?.planning && match.planning),
      groupId: match.groupId || null,
      groupName: match.groupId ? groupNames.get(match.groupId) || '' : '',
      round: match.round,
      roundNo: match.roundNo || null,
      matchIndex: Number.isInteger(match.matchIndex) ? match.matchIndex : null,
      homeTeamId: match.homeTeamId || null,
      homeTeamName: homeTeam
        ? homeTeam.name
        : sourceLabel(match.homeSource, groupNames, stageNames) || (match.isBye ? '轮空' : '待定'),
      awayTeamId: match.awayTeamId || null,
      awayTeamName: awayTeam
        ? awayTeam.name
        : sourceLabel(match.awaySource, groupNames, stageNames) || (match.isBye ? '轮空' : '待定'),
      bestOf: match.bestOf,
      scheduledAt: toIso(match.scheduledAt),
      estimatedDurationMin: match.estimatedDurationMin || 60,
      venue: match.venue || '',
      isBye: Boolean(match.isBye),
      generated: Boolean(match.generated),
      nextMatchId: match.nextMatchId || null,
      nextSlot: match.nextSlot || null,
      scheduleVersion: match.scheduleVersion || 1,
      rescheduleReason: match.rescheduleReason || '',
      status: match.status,
      publishStatus: match.publishStatus,
      homeScore: match.homeScore,
      awayScore: match.awayScore,
      voidReason: match.voidReason || '',
      publishedAt: toIso(match.publishedAt),
      voidedAt: toIso(match.voidedAt),
      createdAt: toIso(match.createdAt),
      updatedAt: toIso(match.updatedAt)
    }
  }
}

async function listMatches(data, context) {
  const tournamentId = requiredString(data.tournamentId, 'tournamentId', 128)
  const publishStatus = data.publishStatus || 'all'
  if (!['draft', 'published', 'all'].includes(publishStatus)) {
    throw new ApiError('VALIDATION_ERROR', '发布状态无效')
  }
  const filter = { tournamentId }
  if (publishStatus !== 'all') filter.publishStatus = publishStatus
  const { offset, limit } = pagination(data)
  const result = await context.db.collection('esports_matches')
    .where(filter)
    .orderBy('scheduledAt', 'asc')
    .skip(offset)
    .limit(limit)
    .get()
  const map = await createMatchMapper(context.db, tournamentId)
  return {
    items: result.data.map((match) => map(match)),
    nextOffset: result.data.length === limit ? offset + limit : null
  }
}

async function getMatch(data, context) {
  const matchId = requiredString(data.matchId, 'matchId', 128)
  const match = await findById(context.db, 'esports_matches', matchId)
  if (!match) throw new ApiError('NOT_FOUND', '对阵不存在')
  const map = await createMatchMapper(context.db, match.tournamentId)
  return { match: map(match) }
}

function matchValues(data) {
  const tournamentId = requiredString(data.tournamentId, 'tournamentId', 128)
  const homeTeamId = requiredString(data.homeTeamId, 'homeTeamId', 128)
  const awayTeamId = requiredString(data.awayTeamId, 'awayTeamId', 128)
  if (homeTeamId === awayTeamId) throw new ApiError('VALIDATION_ERROR', '双方不能是同一战队')
  const round = requiredString(data.round, '轮次', 60)
  if (![1, 3, 5].includes(data.bestOf)) throw new ApiError('VALIDATION_ERROR', 'BO 只支持 1、3、5')
  const scheduledAt = timestampValue(data.scheduledAt, 'scheduledAt')
  if (scheduledAt === null) throw new ApiError('VALIDATION_ERROR', '比赛时间不能为空')
  const estimatedDurationMin = integerValue(data.estimatedDurationMin, '单场预计时长', 15, 360, 60)
  return {
    tournamentId,
    stageId: optionalId(data.stageId, 'stageId'),
    groupId: optionalId(data.groupId, 'groupId'),
    round,
    roundNo: integerValue(data.roundNo, '轮次编号', 1, 1000, null),
    homeTeamId,
    awayTeamId,
    bestOf: data.bestOf,
    scheduledAt,
    estimatedDurationMin,
    venue: optionalString(data.venue, '场地', 80)
  }
}

async function validateMatchRelations(db, values) {
  const [homeTeam, awayTeam, group, stage] = await Promise.all([
    findById(db, 'esports_teams', values.homeTeamId),
    findById(db, 'esports_teams', values.awayTeamId),
    values.groupId ? findById(db, 'esports_groups', values.groupId) : null,
    values.stageId ? findById(db, 'esports_stages', values.stageId) : null
  ])
  if (!homeTeam || !awayTeam || homeTeam.status === 'disbanded' || awayTeam.status === 'disbanded') {
    throw new ApiError('VALIDATION_ERROR', '双方战队必须有效且未解散')
  }
  if (homeTeam.tournamentId !== values.tournamentId || awayTeam.tournamentId !== values.tournamentId) {
    throw new ApiError('VALIDATION_ERROR', '双方战队必须属于同一赛事')
  }
  if (values.groupId && (!group || group.tournamentId !== values.tournamentId)) {
    throw new ApiError('VALIDATION_ERROR', '分组与对阵不属于同一赛事')
  }
  if (values.stageId && (!stage || stage.tournamentId !== values.tournamentId)) {
    throw new ApiError('VALIDATION_ERROR', '阶段与对阵不属于同一赛事')
  }
  if (stage && (stage.groupId || null) !== (values.groupId || null)) {
    throw new ApiError('VALIDATION_ERROR', '对阵分组必须与阶段分组一致')
  }
  if (values.groupId && (homeTeam.groupId !== values.groupId || awayTeam.groupId !== values.groupId)) {
    throw new ApiError('VALIDATION_ERROR', '双方战队必须属于所选分组')
  }
}

async function assertManualMatchAvailable(db, values, excludeId = '') {
  const result = await db.collection('esports_matches')
    .where({ tournamentId: values.tournamentId }).limit(1000).get()
  const pair = [values.homeTeamId, values.awayTeamId]
  const duplicate = result.data.find((match) => match._id !== excludeId && match.status !== 'void'
    && (match.stageId || null) === (values.stageId || null)
    && match.round === values.round
    && [match.homeTeamId, match.awayTeamId].every((id) => pair.includes(id)))
  if (duplicate) throw new ApiError('DUPLICATE_MATCH', '同阶段同轮次已存在相同对阵')
  await assertTeamTimeAvailable(db, values.tournamentId, pair, values.scheduledAt, values.estimatedDurationMin, excludeId)
}

async function saveMatch(data, context) {
  const values = matchValues(data)
  const matchId = data.matchId
    ? requiredString(data.matchId, 'matchId', 128)
    : deterministicId('match', context.uid, data.clientActionId)
  const now = Date.now()
  const ref = context.db.collection('esports_matches').doc(matchId)
  const existing = await findById(context.db, 'esports_matches', matchId)
  if (existing && existing.generated) throw new ApiError('INVALID_STATE', '系统生成对阵不能手工改写，请使用改期或重新生成流程')
  if (existing && existing.publishStatus === 'published') {
    throw new ApiError('INVALID_STATE', '已发布对阵不能直接编辑，请先作废')
  }
  if (existing && existing.status === 'void') throw new ApiError('INVALID_STATE', '已作废对阵不能直接恢复')
  if (existing && !data.matchId) return getMatch({ matchId }, context)
  await validateMatchRelations(context.db, values)
  await assertManualMatchAvailable(context.db, values, matchId)
  const fields = {
    ...values,
    status: 'scheduled',
    publishStatus: 'draft',
    homeScore: existing ? existing.homeScore : 0,
    awayScore: existing ? existing.awayScore : 0,
    voidReason: '',
    publishedAt: null,
    voidedAt: null,
    createdByUid: existing ? existing.createdByUid : context.uid,
    updatedAt: now
  }
  if (existing) await ref.update(fields)
  else await ref.create({ _id: matchId, ...fields, schemaVersion: 1, createdAt: now })
  await audit(context.db, context, 'saveMatch', 'match', matchId, ['groupId', 'round', 'homeTeamId', 'awayTeamId', 'bestOf', 'scheduledAt'])
  return getMatch({ matchId }, context)
}

async function activeMembers(db, teamId) {
  const result = await db.collection('esports_team_members')
    .where({ teamId, status: 'active' })
    .orderBy('joinedAt', 'asc')
    .limit(6)
    .get()
  return result.data
}

async function assertPublishable(db, match) {
  if (match.isBye) throw new ApiError('INVALID_STATE', '轮空对阵无需发布')
  if (!match.homeTeamId || !match.awayTeamId) throw new ApiError('INVALID_STATE', '双方战队尚未确定，不能发布')
  const tournament = await findById(db, 'esports_tournaments', match.tournamentId)
  if (!tournament || !['registration', 'signup', 'teaming', 'running'].includes(tournament.stage)) {
    throw new ApiError('INVALID_STATE', '只有报名并组队或比赛阶段可以发布对阵')
  }
  const homeTeam = await findById(db, 'esports_teams', match.homeTeamId)
  const awayTeam = await findById(db, 'esports_teams', match.awayTeamId)
  if (!homeTeam || !awayTeam || homeTeam.status !== 'locked' || awayTeam.status !== 'locked') {
    throw new ApiError('INVALID_STATE', '双方战队都必须先锁定阵容')
  }
  const stage = match.stageId ? await findById(db, 'esports_stages', match.stageId) : null
  const planStage = Boolean(stage?.groups?.length)
  if (planStage) {
    // 整届规划阶段的分组由席位绑定保证，不套用赛事级分组校验
  } else if (match.groupId) {
    if (homeTeam.groupId !== match.groupId || awayTeam.groupId !== match.groupId) {
      throw new ApiError('INVALID_STATE', '双方战队必须属于对阵指定分组')
    }
  } else if (stage?.format !== 'single_elimination' && (homeTeam.groupId || awayTeam.groupId)) {
    throw new ApiError('INVALID_STATE', '非分组对阵的双方都不能已分组')
  }
  const homeMembers = await activeMembers(db, homeTeam._id)
  const awayMembers = await activeMembers(db, awayTeam._id)
  if (homeMembers.length !== 5 || awayMembers.length !== 5) {
    throw new ApiError('INVALID_STATE', '双方都必须有完整的 5 人阵容才能发布')
  }
  for (const [source, teamId] of [[match.homeSource, match.homeTeamId], [match.awaySource, match.awayTeamId]]) {
    if (!source) continue
    if (source.type === 'group_rank') {
      await assertRankSourceReady(db, source, teamId)
      continue
    }
    if (source.type !== 'winner') continue
    const previous = await findById(db, 'esports_matches', source.matchId)
    if (!previous || previous.status !== 'completed') throw new ApiError('INVALID_STATE', '前序对阵尚未完成，不能发布后续对阵')
    const previousWinner = previous.homeScore > previous.awayScore ? previous.homeTeamId : previous.awayTeamId
    if (previousWinner !== teamId) throw new ApiError('INVALID_STATE', '参赛战队与前序胜者不一致')
  }
  await assertTeamTimeAvailable(db, match.tournamentId, [match.homeTeamId, match.awayTeamId], match.scheduledAt, match.estimatedDurationMin || 60, match._id)
}

async function publishMatch(data, context) {
  const matchId = requiredString(data.matchId, 'matchId', 128)
  const now = Date.now()
  const transaction = await context.db.startTransaction()
  try {
    const ref = transaction.collection('esports_matches').doc(matchId)
    const match = await findById(transaction, 'esports_matches', matchId)
    if (!match) throw new ApiError('NOT_FOUND', '对阵不存在')
    if (match.status === 'void') throw new ApiError('INVALID_STATE', '已作废对阵不能发布')
    if (match.publishStatus === 'published') {
      await rollbackTransaction(transaction, 'duplicate-publish-match')
      return getMatch({ matchId }, context)
    }
    await assertPublishable(transaction, match)
    await ref.update({ publishStatus: 'published', publishedAt: now, updatedAt: now })
    await transaction.commit()
    await audit(context.db, context, 'publishMatch', 'match', matchId, ['publishStatus', 'publishedAt'])
    return getMatch({ matchId }, context)
  } catch (error) {
    await rollbackTransaction(transaction, error.message)
    throw error
  }
}

async function voidMatch(data, context) {
  const matchId = requiredString(data.matchId, 'matchId', 128)
  const reason = requiredString(data.reason, '作废原因', 200)
  const now = Date.now()
  const transaction = await context.db.startTransaction()
  try {
    const ref = transaction.collection('esports_matches').doc(matchId)
    const match = await findById(transaction, 'esports_matches', matchId)
    if (!match) throw new ApiError('NOT_FOUND', '对阵不存在')
    if (match.status === 'void') {
      await rollbackTransaction(transaction, 'duplicate-void-match')
      return getMatch({ matchId }, context)
    }
    if (match.status === 'completed') throw new ApiError('INVALID_STATE', '已完成对阵不能直接作废，请通过成绩撤回或替换进行纠错')
    if (match.nextMatchId) {
      const next = await findById(transaction, 'esports_matches', match.nextMatchId)
      if (next && next.status !== 'void') throw new ApiError('INVALID_STATE', '请先处理受影响的后续对阵')
    }
    if (match.publishStatus !== 'published') throw new ApiError('INVALID_STATE', '草稿对阵无需作废')
    await ref.update({ status: 'void', voidReason: reason, voidedAt: now, updatedAt: now })
    await transaction.commit()
    await audit(context.db, context, 'voidMatch', 'match', matchId, ['status', 'voidReason', 'voidedAt'])
    return getMatch({ matchId }, context)
  } catch (error) {
    await rollbackTransaction(transaction, error.message)
    throw error
  }
}

async function rescheduleMatch(data, context) {
  const matchId = requiredString(data.matchId, 'matchId', 128)
  const scheduledAt = timestampValue(data.scheduledAt, 'scheduledAt')
  if (scheduledAt === null) throw new ApiError('VALIDATION_ERROR', '比赛时间不能为空')
  const now = Date.now()
  const transaction = await context.db.startTransaction()
  try {
    const ref = transaction.collection('esports_matches').doc(matchId)
    const match = await findById(transaction, 'esports_matches', matchId)
    if (!match) throw new ApiError('NOT_FOUND', '对阵不存在')
    if (match.isBye) throw new ApiError('INVALID_STATE', '轮空对阵无需改期')
    if (match.status === 'void') throw new ApiError('INVALID_STATE', '已作废对阵不能改期')
    if (match.status !== 'scheduled') throw new ApiError('INVALID_STATE', '已完成对阵不能改期')
    const reason = match.publishStatus === 'published'
      ? requiredString(data.reason, '改期原因', 200)
      : optionalString(data.reason, '改期原因', 200) || '草稿阶段调整时间'
    const venue = data.venue === undefined || data.venue === null
      ? (match.venue || '')
      : optionalString(data.venue, '场地', 80)
    await assertTeamTimeAvailable(transaction, match.tournamentId, [match.homeTeamId, match.awayTeamId], scheduledAt, match.estimatedDurationMin || 60, matchId)
    const scheduleVersion = (match.scheduleVersion || 1) + 1
    await ref.update({
      scheduledAt,
      venue,
      scheduleVersion,
      rescheduleReason: reason,
      updatedAt: now
    })
    await transaction.commit()
    await audit(context.db, context, 'rescheduleMatch', 'match', matchId, ['scheduledAt', 'venue', 'scheduleVersion', 'rescheduleReason'], {
      before: { scheduledAt: toIso(match.scheduledAt), venue: match.venue || '', scheduleVersion: match.scheduleVersion || 1 },
      after: { scheduledAt: toIso(scheduledAt), venue, scheduleVersion },
      reason
    })
    return getMatch({ matchId }, context)
  } catch (error) {
    await rollbackTransaction(transaction, error.message)
    throw error
  }
}

module.exports = { assertPublishable, getMatch, listMatches, publishMatch, rescheduleMatch, saveMatch, voidMatch }
