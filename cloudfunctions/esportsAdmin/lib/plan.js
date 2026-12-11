const {
  ApiError,
  audit,
  deterministicId,
  findById,
  integerValue,
  optionalString,
  requiredString,
  timestampValue,
  toIso
} = require('./shared')
const {
  aggregateStageRounds,
  pairSeats,
  rankSeats,
  roundRobinSeatRounds,
  singleEliminationFromPairs,
  slotSeats
} = require('./schedule-engine')
const { calculateStandings } = require('./rankings')

const GROUP_LETTERS = 'ABCDEFGHIJKLMNOP'
const MAX_STAGES = 6

function groupName(index) {
  return `${GROUP_LETTERS[index] || index + 1} 组`
}

const SLOT_MINUTES_BY_BEST_OF = { 1: 60, 3: 120, 5: 180 }

function normalizeStageInput(raw, index) {
  const format = raw.format
  if (!['round_robin', 'single_elimination'].includes(format)) {
    throw new ApiError('VALIDATION_ERROR', `第 ${index + 1} 个阶段赛制无效`)
  }
  const bestOf = raw.bestOf
  if (![1, 3, 5].includes(bestOf)) throw new ApiError('VALIDATION_ERROR', `第 ${index + 1} 个阶段 BO 只支持 1、3、5`)
  const startAt = timestampValue(raw.startAt, '开始时间')
  if (startAt === null) throw new ApiError('VALIDATION_ERROR', `第 ${index + 1} 个阶段开始时间不能为空`)
  const groupCount = format === 'round_robin' ? integerValue(raw.groupCount, '分组数量', 1, 8, 1) : 1
  const teamsPerGroup = integerValue(raw.teamsPerGroup, '每组队伍数量', 2, 10, null)
  if (teamsPerGroup === null) throw new ApiError('VALIDATION_ERROR', `第 ${index + 1} 个阶段必须填写每组队伍数量`)
  const advanceTopN = raw.advanceTopN === undefined || raw.advanceTopN === null || raw.advanceTopN === ''
    ? null
    : integerValue(raw.advanceTopN, '出线名额', 1, teamsPerGroup, null)
  const roundStartAt = Array.isArray(raw.roundStartAt)
    ? raw.roundStartAt.map((value) => (value === undefined || value === null || value === '' ? null : timestampValue(value, '轮次开始时间')))
    : []
  return {
    index,
    name: requiredString(raw.name, '阶段名称', 60),
    nameKey: requiredString(raw.name, '阶段名称', 60).normalize('NFKC').toLowerCase(),
    format,
    bestOf,
    startAt,
    roundStartAt,
    roundOrder: format === 'round_robin' && groupCount > 1 && raw.roundOrder === 'by_group' ? 'by_group' : 'interleave',
    groupCount,
    teamsPerGroup,
    advanceTopN,
    advancePairing: raw.advancePairing === 'adjacent' ? 'adjacent' : 'cross',
    matchDurationMin: SLOT_MINUTES_BY_BEST_OF[bestOf],
    breakMin: 0,
    winPoints: integerValue(raw.winPoints, '胜场积分', 0, 20, 1),
    venue: optionalString(raw.venue, '场地', 80)
  }
}

async function validatePlan(data, context) {
  const tournamentId = requiredString(data.tournamentId, 'tournamentId', 128)
  const tournament = await findById(context.db, 'esports_tournaments', tournamentId)
  if (!tournament) throw new ApiError('NOT_FOUND', '赛事不存在')
  if (!['draft', 'registration', 'signup', 'teaming', 'running'].includes(tournament.stage)) {
    throw new ApiError('INVALID_STATE', '当前赛事阶段不能规划赛程')
  }
  const rawStages = data.stages
  if (!Array.isArray(rawStages) || !rawStages.length || rawStages.length > MAX_STAGES) {
    throw new ApiError('VALIDATION_ERROR', `阶段数量必须为 1 到 ${MAX_STAGES}`)
  }
  const stages = rawStages.map((raw, index) => normalizeStageInput(raw, index))
  const nameKeys = new Set()
  for (const stage of stages) {
    if (nameKeys.has(stage.nameKey)) throw new ApiError('CONFLICT', `阶段名称「${stage.name}」重复`)
    nameKeys.add(stage.nameKey)
  }
  for (let index = 0; index < stages.length; index += 1) {
    const stage = stages[index]
    const next = stages[index + 1]
    if (index > 0 && stage.format === 'round_robin') {
      throw new ApiError('VALIDATION_ERROR', '小组循环赛只能作为第一个阶段，后续阶段请使用单败淘汰')
    }
    if (!next) {
      if (stage.advanceTopN !== null) throw new ApiError('VALIDATION_ERROR', `「${stage.name}」是最后一个阶段，不需要填写出线名额`)
      continue
    }
    if (stage.format !== 'round_robin') {
      throw new ApiError('VALIDATION_ERROR', `「${stage.name}」是单败淘汰，不能再晋级到下一阶段`)
    }
    if (stage.advanceTopN === null) throw new ApiError('VALIDATION_ERROR', `「${stage.name}」需要填写每组出线名额`)
    const qualified = stage.groupCount * stage.advanceTopN
    if (qualified < 2) throw new ApiError('VALIDATION_ERROR', `「${stage.name}」出线队伍不足 2 支，无法进入下一阶段`)
    if (next.teamsPerGroup !== qualified) {
      throw new ApiError('VALIDATION_ERROR', `「${next.name}」的队伍数量必须等于「${stage.name}」的出线队伍数（${qualified}）`)
    }
  }
  return { tournament, stages }
}

function seatLabel(source, groupNames, stageNames) {
  if (!source) return '轮空'
  if (source.type === 'slot') {
    const groupName = source.groupId ? groupNames.get(source.groupId) : ''
    return groupName ? `${groupName}席位 ${source.slot}` : `待定战队 ${source.slot}`
  }
  if (source.type === 'group_rank') {
    const stageName = stageNames.get(source.stageId) || '上一阶段'
    const group = groupNames.get(source.groupId) || ''
    return `${stageName} ${group}第 ${source.rank} 名`.replace(/\s+/g, ' ').trim()
  }
  if (source.type === 'winner') return '上一场胜者'
  return '待定'
}

function byGroupRounds(groupRounds) {
  return groupRounds.map((group, index) => {
    const roundNo = index + 1
    const matches = group.rounds.flatMap((round) => round.matches).map((match, matchIndex) => ({
      ...match,
      key: `g${group.groupIndex}${match.key}`,
      groupId: group.groupId,
      groupIndex: group.groupIndex,
      roundNo,
      matchIndex: matchIndex + 1
    }))
    return { roundNo, matches }
  })
}

function roundLabel(round, groupNames) {
  const names = [...new Set(round.matches.map((match) => groupNames.get(match.groupId)).filter(Boolean))]
  return names.length ? `第 ${round.roundNo} 轮（${names.join(' + ')}）` : `第 ${round.roundNo} 轮`
}

function buildStageRounds(stage, previous, groupIds) {
  if (stage.format === 'round_robin') {
    const groupRounds = groupIds.map((groupId, groupIndex) => ({
      groupIndex,
      groupId,
      rounds: roundRobinSeatRounds(slotSeats(groupIndex, groupId, stage.teamsPerGroup))
    }))
    const rounds = stage.roundOrder === 'by_group' ? byGroupRounds(groupRounds) : aggregateStageRounds(groupRounds)
    return { rounds, warnings: [] }
  }
  let seats
  if (previous) {
    seats = rankSeats(previous.stageId, previous.groups, previous.advanceTopN)
  } else {
    seats = slotSeats(0, groupIds[0], stage.teamsPerGroup)
  }
  const paired = pairSeats(seats, { avoidSameGroup: stage.advancePairing !== 'adjacent' })
  const warnings = []
  if (!paired.sameGroupAvoided) warnings.push('当前分组与出线名额组合无法完全避免同组相遇，已按最接近的方式配对')
  const rounds = singleEliminationFromPairs(paired.pairs).map((round) => ({
    roundNo: round.roundNo,
    matches: round.matches.map((match) => ({ ...match, groupId: groupIds[0], groupIndex: 0 }))
  }))
  return { rounds, warnings }
}

function scheduleRounds(rounds, stage) {
  const stepMs = (stage.matchDurationMin + stage.breakMin) * 60 * 1000
  let cursor = stage.startAt
  return rounds.map((round, index) => {
    const override = stage.roundStartAt[index]
    if (override && override > cursor) cursor = override
    const matches = round.matches.map((match) => {
      const scheduledAt = cursor
      if (!match.isBye) cursor += stepMs
      return {
        ...match,
        roundName: `第 ${round.roundNo} 轮`,
        bestOf: stage.bestOf,
        scheduledAt,
        estimatedDurationMin: stage.matchDurationMin
      }
    })
    if (round.matches.length && round.matches.every((match) => match.isBye)) cursor += stepMs
    return { ...round, matches }
  })
}

function buildPlan(config, context) {
  const planBatchId = deterministicId('plan', context.uid, config.clientActionId)
  const groupNames = new Map()
  const stageNames = new Map()
  const built = []
  for (const stage of config.stages) {
    const stageId = deterministicId('stage', context.uid, `${config.clientActionId}#${stage.index}`)
    stageNames.set(stageId, stage.name)
    const groups = Array.from({ length: stage.groupCount }, (_, index) => {
      const groupId = deterministicId('pgroup', stageId, String(index))
      const name = groupName(index)
      groupNames.set(groupId, name)
      return { index, groupId, name }
    })
    built.push({ stage, stageId, groups })
  }
  for (let index = 0; index < built.length; index += 1) {
    const current = built[index]
    const previous = index > 0 ? built[index - 1] : null
    const previousStage = previous
      ? {
        stageId: previous.stageId,
        groups: previous.groups,
        advanceTopN: previous.stage.advanceTopN
      }
      : null
    const { rounds, warnings } = buildStageRounds(current.stage, previousStage, current.groups.map((group) => group.groupId))
    const scheduled = scheduleRounds(rounds, current.stage)
    const matches = scheduled.flatMap((round) => round.matches)
    const endAt = matches.reduce((latest, match) => {
      const value = Number(match.scheduledAt || 0) + (match.estimatedDurationMin || 60) * 60 * 1000
      return value > latest ? value : latest
    }, 0)
    current.rounds = scheduled
    current.warnings = warnings
    current.endAt = endAt
    current.advanceFromStageId = previous ? previous.stageId : null
    current.advanceTopN = previous ? previous.stage.advanceTopN : null
  }
  const conflicts = []
  for (let index = 1; index < built.length; index += 1) {
    const previous = built[index - 1]
    const current = built[index]
    if (current.stage.startAt < previous.endAt) {
      conflicts.push(`「${current.stage.name}」开始时间早于「${previous.stage.name}」结束时间（${toIso(previous.endAt)}）`)
    }
  }
  return { planBatchId, built, groupNames, stageNames, conflicts }
}

function planView(plan) {
  return {
    planBatchId: plan.planBatchId,
    conflicts: plan.conflicts,
    stages: plan.built.map((item) => ({
      index: item.stage.index,
      stageId: item.stageId,
      name: item.stage.name,
      format: item.stage.format,
      bestOf: item.stage.bestOf,
      groupCount: item.stage.groupCount,
      teamsPerGroup: item.stage.teamsPerGroup,
      advanceTopN: item.stage.advanceTopN,
      advanceFromStageId: item.advanceFromStageId,
      advancePairing: item.stage.advancePairing,
      roundOrder: item.stage.roundOrder,
      startAt: toIso(item.stage.startAt),
      endAt: toIso(item.endAt),
      venue: item.stage.venue,
      warnings: item.warnings,
      groups: item.groups,
      rounds: item.rounds.map((round) => ({
        roundNo: round.roundNo,
        label: roundLabel(round, plan.groupNames),
        matches: round.matches.map((match) => ({
          key: match.key,
          roundNo: match.roundNo,
          matchIndex: match.matchIndex,
          groupId: match.groupId,
          groupName: plan.groupNames.get(match.groupId) || '',
          isBye: Boolean(match.isBye),
          bestOf: match.bestOf,
          scheduledAt: toIso(match.scheduledAt),
          homeLabel: seatLabel(match.homeSource, plan.groupNames, plan.stageNames),
          awayLabel: match.isBye ? '轮空' : seatLabel(match.awaySource, plan.groupNames, plan.stageNames)
        }))
      }))
    }))
  }
}

async function previewTournamentPlan(data, context) {
  const config = await validatePlan(data, context)
  const plan = buildPlan({ ...config, clientActionId: data.clientActionId || 'preview' }, context)
  return planView(plan)
}

function matchDocument(config, context, item, match, stageId, now) {
  const { tournament } = config
  const sourceWithIds = (source) => (source && source.type === 'winner'
    ? { ...source, matchId: deterministicId('match', stageId, source.matchKey) }
    : source)
  return {
    _id: deterministicId('match', stageId, match.key),
    tournamentId: tournament._id,
    stageId,
    groupId: match.groupId || null,
    round: `第 ${match.roundNo} 轮`,
    roundNo: match.roundNo,
    matchIndex: match.matchIndex,
    homeTeamId: null,
    awayTeamId: null,
    homeSource: sourceWithIds(match.homeSource) || null,
    awaySource: sourceWithIds(match.awaySource) || null,
    homeSlot: match.homeSource?.type === 'slot' ? match.homeSource.slot : null,
    awaySlot: match.awaySource?.type === 'slot' ? match.awaySource.slot : null,
    bestOf: match.bestOf,
    scheduledAt: match.scheduledAt,
    estimatedDurationMin: match.estimatedDurationMin,
    venue: item.stage.venue,
    status: match.isBye ? 'completed' : 'scheduled',
    publishStatus: 'draft',
    homeScore: 0,
    awayScore: 0,
    winnerTeamId: null,
    isBye: Boolean(match.isBye),
    nextMatchId: match.nextKey ? deterministicId('match', stageId, match.nextKey) : null,
    nextSlot: match.nextSlot || null,
    generated: true,
    planning: true,
    planBatchId: item.planBatchId,
    scheduleVersion: 1,
    rescheduleReason: '',
    voidReason: '',
    publishedAt: null,
    voidedAt: null,
    createdByUid: context.uid,
    schemaVersion: 1,
    createdAt: now,
    updatedAt: now
  }
}

async function generateTournamentPlan(data, context) {
  const clientActionId = requiredString(data.clientActionId, 'clientActionId', 128)
  const config = await validatePlan(data, context)
  const plan = buildPlan({ ...config, clientActionId }, context)
  if (plan.conflicts.length) throw new ApiError('SCHEDULE_CONFLICT', plan.conflicts.join('；'))
  const existing = await context.db.collection('esports_stages').where({ planBatchId: plan.planBatchId }).limit(MAX_STAGES).get()
  if (existing.data.length) return planView(plan)
  const now = Date.now()
  for (const item of plan.built) {
    item.planBatchId = plan.planBatchId
    const matches = item.rounds.flatMap((round) => round.matches)
    const created = []
    for (const match of matches) {
      const doc = matchDocument(config, context, item, match, item.stageId, now)
      try {
        await context.db.collection('esports_matches').doc(doc._id).create(doc)
        created.push(doc._id)
      } catch (error) {
        if (!/exist/i.test(String(error.message || ''))) throw error
      }
    }
    const stageDoc = {
      _id: item.stageId,
      tournamentId: config.tournament._id,
      name: item.stage.name,
      nameKey: item.stage.nameKey,
      format: item.stage.format,
      groupId: null,
      groupIds: item.groups.map((group) => group.groupId),
      groups: item.groups,
      groupCount: item.stage.groupCount,
      teamsPerGroup: item.stage.teamsPerGroup,
      advanceFromStageId: item.advanceFromStageId,
      advanceTopN: item.advanceTopN,
      advancePairing: item.stage.advancePairing,
      roundOrder: item.stage.roundOrder,
      bestOf: item.stage.bestOf,
      matchDurationMin: item.stage.matchDurationMin,
      breakMin: item.stage.breakMin,
      winPoints: item.stage.winPoints,
      venue: item.stage.venue,
      teamIds: [],
      planning: true,
      expectedTeamCount: item.stage.groupCount * item.stage.teamsPerGroup,
      planBatchId: plan.planBatchId,
      planPublishStatus: 'draft',
      planPublishedAt: null,
      status: 'draft',
      createdByUid: context.uid,
      schemaVersion: 1,
      createdAt: now,
      updatedAt: now
    }
    try {
      await context.db.collection('esports_stages').doc(item.stageId).create(stageDoc)
    } catch (error) {
      if (!/exist/i.test(String(error.message || ''))) throw error
    }
    item.matchCount = created.length
  }
  await audit(context.db, context, 'generateTournamentPlan', 'tournament', config.tournament._id, ['stages', 'matches'], {
    planBatchId: plan.planBatchId,
    stageCount: plan.built.length,
    matchCount: plan.built.reduce((total, item) => total + (item.matchCount || 0), 0)
  })
  return planView(plan)
}

async function deleteTournamentPlan(data, context) {
  const planBatchId = requiredString(data.planBatchId, 'planBatchId', 128)
  const stages = (await context.db.collection('esports_stages').where({ planBatchId }).limit(MAX_STAGES).get()).data
  if (!stages.length) throw new ApiError('NOT_FOUND', '没有找到该批次的规划赛程')
  const tournamentId = stages[0].tournamentId
  for (const stage of stages) {
    const matches = (await context.db.collection('esports_matches').where({ stageId: stage._id }).limit(500).get()).data
    if (matches.some((match) => match.publishStatus === 'published' || (match.status === 'completed' && !match.isBye))) {
      throw new ApiError('INVALID_STATE', `「${stage.name}」已有正式发布或完成的对阵，不能整批重做`)
    }
  }
  let removedMatches = 0
  for (const stage of stages) {
    const matches = (await context.db.collection('esports_matches').where({ stageId: stage._id }).limit(500).get()).data
    for (const match of matches) {
      await context.db.collection('esports_matches').doc(match._id).remove()
      removedMatches += 1
    }
    await context.db.collection('esports_stages').doc(stage._id).remove()
  }
  await audit(context.db, context, 'deleteTournamentPlan', 'tournament', tournamentId, ['stages', 'matches'], {
    planBatchId,
    stageCount: stages.length,
    matchCount: removedMatches
  })
  return { planBatchId, stageCount: stages.length, matchCount: removedMatches }
}

async function setTournamentPlanPublishStatus(data, context) {
  const planBatchId = requiredString(data.planBatchId, 'planBatchId', 128)
  const publishStatus = requiredString(data.publishStatus, '发布状态', 20)
  if (!['published', 'withdrawn'].includes(publishStatus)) throw new ApiError('VALIDATION_ERROR', '预告发布状态无效')
  const stages = (await context.db.collection('esports_stages').where({ planBatchId }).limit(MAX_STAGES).get()).data
  if (!stages.length) throw new ApiError('NOT_FOUND', '没有找到该批次的规划赛程')
  const now = Date.now()
  for (const stage of stages) {
    if (!stage.planning) continue
    await context.db.collection('esports_stages').doc(stage._id).update({
      planPublishStatus: publishStatus,
      planPublishedAt: publishStatus === 'published' ? now : stage.planPublishedAt || null,
      updatedAt: now
    })
  }
  await audit(context.db, context, 'setTournamentPlanPublishStatus', 'tournament', stages[0].tournamentId, ['planPublishStatus'], {
    planBatchId,
    publishStatus,
    stageCount: stages.length
  })
  return { planBatchId, publishStatus, stageCount: stages.length }
}

async function bindPlanTeams(data, context) {
  const stageId = requiredString(data.stageId, 'stageId', 128)
  const stage = await findById(context.db, 'esports_stages', stageId)
  if (!stage || !stage.planning) throw new ApiError('INVALID_STATE', '只有规划赛程需要绑定席位')
  const groups = stage.groups || []
  if (!groups.length) throw new ApiError('INVALID_STATE', '该阶段没有分组信息')
  const bindings = data.bindings
  if (!Array.isArray(bindings) || bindings.length !== groups.length) {
    throw new ApiError('VALIDATION_ERROR', `请为 ${groups.length} 个分组分别选择战队`)
  }
  const byGroup = new Map()
  for (const binding of bindings) {
    const groupId = requiredString(binding.groupId, 'groupId', 128)
    const teamIds = binding.teamIds
    if (!Array.isArray(teamIds) || teamIds.length !== stage.teamsPerGroup || new Set(teamIds).size !== teamIds.length) {
      throw new ApiError('VALIDATION_ERROR', `每个分组必须按席位顺序选择 ${stage.teamsPerGroup} 支不重复战队`)
    }
    byGroup.set(groupId, teamIds)
  }
  const allTeamIds = [...byGroup.values()].flat()
  if (new Set(allTeamIds).size !== allTeamIds.length) throw new ApiError('VALIDATION_ERROR', '同一支战队不能出现在多个分组或席位')
  const teams = await Promise.all(allTeamIds.map((teamId) => findById(context.db, 'esports_teams', teamId)))
  for (const team of teams) {
    if (!team || team.tournamentId !== stage.tournamentId || team.status === 'disbanded') {
      throw new ApiError('VALIDATION_ERROR', '绑定战队必须属于本届且未解散')
    }
  }
  const matches = (await context.db.collection('esports_matches').where({ stageId }).limit(500).get()).data
  if (matches.some((match) => match.publishStatus === 'published' || (match.status === 'completed' && !match.isBye))) {
    throw new ApiError('INVALID_STATE', '已有正式对阵发布或完成，不能重新绑定席位')
  }
  const now = Date.now()
  for (const match of matches) {
    const updates = { updatedAt: now }
    for (const side of ['home', 'away']) {
      const source = match[`${side}Source`]
      if (!source || source.type !== 'slot' || !byGroup.has(source.groupId)) continue
      const teamId = byGroup.get(source.groupId)[source.slot - 1]
      updates[`${side}TeamId`] = teamId
      updates[`${side}Source`] = { type: 'team', teamId }
    }
    if (Object.keys(updates).length > 1) {
      await context.db.collection('esports_matches').doc(match._id).update(updates)
    }
  }
  await context.db.collection('esports_stages').doc(stageId).update({ teamIds: allTeamIds, updatedAt: now })
  await audit(context.db, context, 'bindPlanTeams', 'stage', stageId, ['teamIds', 'homeTeamId', 'awayTeamId'], { teamIds: allTeamIds })
  return { stageId, teamCount: allTeamIds.length }
}

async function groupStandings(db, stage, groupId) {
  const all = (await db.collection('esports_matches').where({ stageId: stage._id }).limit(500).get()).data
  const matches = (stage.groups || []).length
    ? all.filter((match) => (match.groupId || null) === (groupId || null))
    : all
  const ids = new Set()
  for (const match of matches) {
    if (match.homeTeamId) ids.add(match.homeTeamId)
    if (match.awayTeamId) ids.add(match.awayTeamId)
  }
  const teams = await Promise.all([...ids].map((teamId) => findById(db, 'esports_teams', teamId)))
  const teamNames = new Map(teams.filter(Boolean).map((team) => [team._id, team.name]))
  const playable = matches.filter((match) => !match.isBye)
  const complete = playable.length > 0
    && playable.every((match) => match.publishStatus === 'published' && match.status === 'completed')
  return { complete, standings: calculateStandings({ ...stage, teamIds: [...ids] }, matches, teamNames) }
}

async function resolvePlanAdvancements(db, sourceStageId, now) {
  const source = await findById(db, 'esports_stages', sourceStageId)
  if (!source || source.format !== 'round_robin') return
  const targets = (await db.collection('esports_stages').where({ advanceFromStageId: sourceStageId }).limit(20).get()).data
  if (!targets.length) return
  const cache = new Map()
  const resolve = async (groupId) => {
    if (!cache.has(groupId)) cache.set(groupId, await groupStandings(db, source, groupId))
    return cache.get(groupId)
  }
  for (const stage of targets) {
    const matches = (await db.collection('esports_matches').where({ stageId: stage._id }).limit(500).get()).data
    for (const match of matches) {
      for (const side of ['home', 'away']) {
        const source0 = match[`${side}Source`]
        if (!source0 || source0.type !== 'group_rank' || source0.stageId !== sourceStageId) continue
        const context0 = await resolve(source0.groupId || null)
        const teamId = context0.complete ? context0.standings[source0.rank - 1]?.teamId || null : null
        const teamField = `${side}TeamId`
        if ((match[teamField] || null) === teamId) continue
        if (match.publishStatus === 'published' || match.status === 'completed') {
          throw new ApiError('INVALID_STATE', '排名晋级目标已发布或完成，不能自动覆盖')
        }
        await db.collection('esports_matches').doc(match._id).update({ [teamField]: teamId, updatedAt: now })
      }
    }
  }
}

module.exports = {
  bindPlanTeams,
  deleteTournamentPlan,
  generateTournamentPlan,
  previewTournamentPlan,
  resolvePlanAdvancements,
  setTournamentPlanPublishStatus,
  validatePlan
}
