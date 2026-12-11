const {
  ApiError,
  audit,
  deterministicId,
  findById,
  integerValue,
  optionalId,
  optionalString,
  requiredString,
  rollbackTransaction,
  timestampValue,
  toIso
} = require('./shared')
const { assignSchedule, roundRobinRounds, singleEliminationRounds } = require('./schedule-engine')
const { safeAdvanceStage } = require('./stage-progression')
const { groupStandings, resolvePlanAdvancements } = require('./plan')

function matchIdFor(stageId, key) {
  return deterministicId('match', stageId, key)
}

async function allTournamentMatches(db, tournamentId) {
  const items = []
  let offset = 0
  for (;;) {
    const result = await db.collection('esports_matches').where({ tournamentId }).skip(offset).limit(100).get()
    items.push(...result.data)
    if (result.data.length < 100) return items
    offset += result.data.length
  }
}

async function assertTeamTimeAvailable(db, tournamentId, teamIds, scheduledAt, durationMin, excludeId = '') {
  const existing = await allTournamentMatches(db, tournamentId)
  const start = Number(scheduledAt)
  const end = start + durationMin * 60 * 1000
  const ids = new Set(teamIds.filter(Boolean))
  const conflict = existing.find((match) => {
    if (match._id === excludeId || match.status === 'void' || match.isBye) return false
    if (![match.homeTeamId, match.awayTeamId].some((id) => ids.has(id))) return false
    const otherStart = Number(match.scheduledAt || 0)
    const otherEnd = otherStart + (match.estimatedDurationMin || 60) * 60 * 1000
    return start < otherEnd && otherStart < end
  })
  if (conflict) throw new ApiError('SCHEDULE_CONFLICT', '同一战队在所选时间已有其他对阵，请调整时间')
}

function mapStage(stage) {
  return {
    id: stage._id,
    tournamentId: stage.tournamentId,
    name: stage.name,
    format: stage.format,
    advanceFromStageId: stage.advanceFromStageId || null,
    advanceTopN: stage.advanceTopN || null,
    advancePairing: stage.advancePairing || 'cross',
    roundOrder: stage.roundOrder || 'interleave',
    groupId: stage.groupId || null,
    groupIds: stage.groupIds || (stage.groupId ? [stage.groupId] : []),
    groups: stage.groups || [],
    groupCount: stage.groupCount || (stage.groups ? stage.groups.length : 1),
    teamsPerGroup: stage.teamsPerGroup || null,
    planBatchId: stage.planBatchId || null,
    bestOf: stage.bestOf,
    matchDurationMin: stage.matchDurationMin || 60,
    breakMin: stage.breakMin ?? 15,
    teamIds: stage.teamIds || [],
    status: stage.status,
    planning: Boolean(stage.planning),
    expectedTeamCount: stage.expectedTeamCount || null,
    planPublishStatus: stage.planPublishStatus || 'draft',
    planPublishedAt: toIso(stage.planPublishedAt),
    createdAt: toIso(stage.createdAt),
    updatedAt: toIso(stage.updatedAt)
  }
}

async function listStages(data, context) {
  const tournamentId = requiredString(data.tournamentId, 'tournamentId', 128)
  const result = await context.db.collection('esports_stages')
    .where({ tournamentId }).orderBy('createdAt', 'asc').limit(100).get()
  return { items: result.data.map(mapStage), nextOffset: null }
}

async function validateConfig(data, context) {
  const tournamentId = requiredString(data.tournamentId, 'tournamentId', 128)
  const tournament = await findById(context.db, 'esports_tournaments', tournamentId)
  if (!tournament) throw new ApiError('NOT_FOUND', '赛事不存在')
  const planning = data.planning === true
  const allowedStages = planning
    ? ['draft', 'registration', 'signup', 'teaming', 'running']
    : ['registration', 'signup', 'teaming', 'running']
  if (!allowedStages.includes(tournament.stage)) {
    throw new ApiError('INVALID_STATE', '当前赛事阶段不能生成赛程')
  }
  const name = requiredString(data.name, '阶段名称', 60)
  const format = data.format
  if (!['round_robin', 'single_elimination'].includes(format)) throw new ApiError('VALIDATION_ERROR', '赛制无效')
  const groupId = optionalId(data.groupId, 'groupId')
  if (format === 'round_robin' && !groupId && !planning) throw new ApiError('VALIDATION_ERROR', '单循环必须选择分组')
  const advanceFromStageId = planning ? null : optionalId(data.advanceFromStageId, 'advanceFromStageId')
  const advanceTopN = advanceFromStageId ? integerValue(data.advanceTopN, '晋级人数', 2, 2, 2) : null
  if (advanceFromStageId && format !== 'single_elimination') {
    throw new ApiError('VALIDATION_ERROR', '排名晋级只能用于单败淘汰阶段')
  }
  const sourceStage = advanceFromStageId ? await findById(context.db, 'esports_stages', advanceFromStageId) : null
  if (advanceFromStageId && (!sourceStage || sourceStage.tournamentId !== tournamentId || sourceStage.format !== 'round_robin')) {
    throw new ApiError('VALIDATION_ERROR', '晋级来源必须是同届赛事的单循环阶段')
  }
  const maxTeams = format === 'round_robin' ? 10 : 32
  const expectedTeamCount = planning ? integerValue(data.expectedTeamCount, '预计队伍数量', 2, maxTeams) : null
  const teamIds = advanceFromStageId || planning ? [] : data.teamIds
  if (!advanceFromStageId && !planning && (!Array.isArray(teamIds) || new Set(teamIds).size !== teamIds.length)) {
    throw new ApiError('VALIDATION_ERROR', '参赛队伍无效或重复')
  }
  if (!advanceFromStageId && !planning && (teamIds.length < 2 || teamIds.length > maxTeams)) {
    throw new ApiError('VALIDATION_ERROR', `该赛制参赛队伍数量必须为 2 到 ${maxTeams}`)
  }
  const bestOf = data.bestOf
  if (![1, 3, 5].includes(bestOf)) throw new ApiError('VALIDATION_ERROR', 'BO 只支持 1、3、5')
  const startAt = timestampValue(data.startAt, '开始时间')
  if (startAt === null) throw new ApiError('VALIDATION_ERROR', '开始时间不能为空')
  const matchDurationMin = integerValue(data.matchDurationMin, '单场预计时长', 15, 360, 60)
  const breakMin = integerValue(data.breakMin, '场间缓冲', 0, 120, 15)
  const winPoints = integerValue(data.winPoints, '胜场积分', 0, 20, 1)
  const venue = optionalString(data.venue, '场地', 80)
  const teams = []
  for (const teamId of teamIds) {
    const team = await findById(context.db, 'esports_teams', teamId)
    if (!team || team.tournamentId !== tournamentId || team.status !== 'locked') {
      throw new ApiError('INVALID_STATE', '所有参赛战队都必须属于本届并锁定阵容')
    }
    if (format === 'round_robin' && team.groupId !== groupId) {
      throw new ApiError('VALIDATION_ERROR', '单循环参赛战队必须全部属于所选分组')
    }
    if (groupId && format === 'single_elimination' && team.groupId !== groupId) {
      throw new ApiError('VALIDATION_ERROR', '战队不属于指定分组')
    }
    const members = await context.db.collection('esports_team_members')
      .where({ teamId, status: 'active' }).limit(6).get()
    if (members.data.length !== 5) throw new ApiError('INVALID_STATE', `「${team.name}」必须有完整 5 人阵容`)
    teams.push(team)
  }
  const slotTeamIds = advanceFromStageId
    ? ['__rank_1__', '__rank_2__']
    : planning
      ? Array.from({ length: expectedTeamCount }, (_, index) => `__slot_${index + 1}__`)
      : teamIds
  return { tournament, name, nameKey: name.normalize('NFKC').toLowerCase(), format, groupId, teamIds, slotTeamIds, teams, bestOf, startAt, matchDurationMin, breakMin, winPoints, venue, advanceFromStageId, advanceTopN, planning, expectedTeamCount }
}

function scheduledRounds(config) {
  const teamIds = config.slotTeamIds || config.teamIds
  const rounds = config.format === 'round_robin'
    ? roundRobinRounds(teamIds)
    : singleEliminationRounds(teamIds)
  for (const round of rounds) {
    for (const match of round.matches) {
      for (const side of ['home', 'away']) {
        const field = `${side}TeamId`
        const sourceField = `${side}Source`
        const value = match[field]
        if (typeof value === 'string' && /^__slot_\d+__$/.test(value)) {
          match[field] = null
          match[sourceField] = { type: 'slot', slot: Number(value.match(/\d+/)[0]) }
        }
      }
      if (typeof match.winnerTeamId === 'string' && /^__slot_\d+__$/.test(match.winnerTeamId)) {
        match.winnerTeamId = null
      }
    }
  }
  if (config.advanceFromStageId) {
    for (const round of rounds) {
      for (const match of round.matches) {
        for (const side of ['home', 'away']) {
          const field = `${side}TeamId`
          const sourceField = `${side}Source`
          const matchValue = match[field]
          if (typeof matchValue === 'string' && /^__rank_\d+__$/.test(matchValue)) {
            match[field] = null
            match[sourceField] = {
              type: 'group_rank',
              stageId: config.advanceFromStageId,
              rank: Number(matchValue.match(/\d+/)[0])
            }
          }
        }
      }
    }
  }
  return assignSchedule(rounds, config.startAt, config.matchDurationMin, config.breakMin, config.bestOf)
}

async function assertGenerationAvailable(db, config, rounds) {
  const existing = await allTournamentMatches(db, config.tournament._id)
  const knownMatches = rounds.flatMap((round) => round.matches).filter((match) => !match.isBye && (match.homeTeamId || match.awayTeamId))
  if (config.format === 'round_robin') {
    for (const match of knownMatches) {
      const pair = [match.homeTeamId, match.awayTeamId]
      if (existing.some((item) => item.status !== 'void' && item.groupId === config.groupId
        && [item.homeTeamId, item.awayTeamId].every((id) => pair.includes(id)))) {
        throw new ApiError('DUPLICATE_MATCH', '所选分组已存在相同对阵，不能重复生成')
      }
    }
  }
  for (const match of knownMatches) {
    await assertTeamTimeAvailable(db, config.tournament._id, [match.homeTeamId, match.awayTeamId], match.scheduledAt, match.estimatedDurationMin)
  }
}

function previewTeamName(teamNames, match, side) {
  const teamName = teamNames.get(match[`${side}TeamId`])
  if (teamName) return teamName
  const source = match[`${side}Source`]
  if (source?.type === 'group_rank') return `循环赛第 ${source.rank} 名`
  if (source?.type === 'slot') return `待定战队 ${source.slot}`
  return match.isBye && !match[`${side}TeamId`] ? '轮空' : '待定'
}

function previewResult(config, rounds) {
  const teamNames = new Map(config.teams.map((team) => [team._id, team.name]))
  return {
    stage: {
      name: config.name,
      format: config.format,
      advanceFromStageId: config.advanceFromStageId,
      advanceTopN: config.advanceTopN,
      groupId: config.groupId,
      bestOf: config.bestOf,
      planning: config.planning,
      expectedTeamCount: config.expectedTeamCount,
      matchDurationMin: config.matchDurationMin,
      breakMin: config.breakMin,
      venue: config.venue
    },
    rounds: rounds.map((round) => ({
      roundNo: round.roundNo,
      matches: round.matches.map((match) => ({
        ...match,
        homeTeamName: previewTeamName(teamNames, match, 'home'),
        awayTeamName: previewTeamName(teamNames, match, 'away'),
        scheduledAt: toIso(match.scheduledAt)
      }))
    }))
  }
}

async function previewStageSchedule(data, context) {
  const config = await validateConfig(data, context)
  const rounds = scheduledRounds(config)
  await assertGenerationAvailable(context.db, config, rounds)
  return previewResult(config, rounds)
}

async function getStageSchedule(data, context) {
  const stageId = requiredString(data.stageId, 'stageId', 128)
  const stage = await findById(context.db, 'esports_stages', stageId)
  if (!stage) throw new ApiError('NOT_FOUND', '阶段不存在')
  const result = await context.db.collection('esports_matches')
    .where({ stageId }).orderBy('roundNo', 'asc').orderBy('matchIndex', 'asc').limit(500).get()
  return { stage: mapStage(stage), items: result.data.map((match) => ({ id: match._id, roundNo: match.roundNo, matchIndex: match.matchIndex })) }
}

async function generateStageSchedule(data, context) {
  const config = await validateConfig(data, context)
  const clientActionId = requiredString(data.clientActionId, 'clientActionId', 128)
  const stageId = deterministicId('stage', context.uid, clientActionId)
  const existingStage = await findById(context.db, 'esports_stages', stageId)
  if (existingStage) {
    if (config.advanceFromStageId) await resolveRankAdvancements(context.db, config.advanceFromStageId, Date.now())
    return getStageSchedule({ stageId }, context)
  }
  const duplicateName = await context.db.collection('esports_stages')
    .where({ tournamentId: config.tournament._id, nameKey: config.nameKey }).limit(1).get()
  if (duplicateName.data.length) throw new ApiError('CONFLICT', '同届赛事已存在同名阶段')
  const rounds = scheduledRounds(config)
  await assertGenerationAvailable(context.db, config, rounds)
  const now = Date.now()
  const transaction = await context.db.startTransaction()
  try {
    await transaction.collection('esports_stages').doc(stageId).create({
      _id: stageId,
      tournamentId: config.tournament._id,
      name: config.name,
      nameKey: config.nameKey,
      format: config.format,
      advanceFromStageId: config.advanceFromStageId,
      advanceTopN: config.advanceTopN,
      groupId: config.groupId,
      bestOf: config.bestOf,
      matchDurationMin: config.matchDurationMin,
      breakMin: config.breakMin,
      winPoints: config.winPoints,
      venue: config.venue,
      teamIds: config.teamIds,
      planning: config.planning,
      expectedTeamCount: config.expectedTeamCount,
      planPublishStatus: 'draft',
      planPublishedAt: null,
      status: 'draft',
      createdByUid: context.uid,
      schemaVersion: 1,
      createdAt: now,
      updatedAt: now
    })
    for (const round of rounds) {
      for (const match of round.matches) {
        const matchId = matchIdFor(stageId, match.key)
        const sourceWithIds = (source) => source && source.type === 'winner'
          ? { ...source, matchId: matchIdFor(stageId, source.matchKey) }
          : source
        await transaction.collection('esports_matches').doc(matchId).create({
          _id: matchId,
          tournamentId: config.tournament._id,
          stageId,
          groupId: config.groupId,
          round: `第 ${round.roundNo} 轮`,
          roundNo: round.roundNo,
          matchIndex: match.matchIndex,
          homeTeamId: match.homeTeamId,
          awayTeamId: match.awayTeamId,
          homeSource: sourceWithIds(match.homeSource) || null,
          awaySource: sourceWithIds(match.awaySource) || null,
          homeSlot: match.homeSource?.type === 'slot' ? match.homeSource.slot : null,
          awaySlot: match.awaySource?.type === 'slot' ? match.awaySource.slot : null,
          bestOf: config.bestOf,
          scheduledAt: match.scheduledAt,
          estimatedDurationMin: config.matchDurationMin,
          venue: config.venue,
          status: match.isBye ? 'completed' : 'scheduled',
          publishStatus: 'draft',
          homeScore: 0,
          awayScore: 0,
          winnerTeamId: match.winnerTeamId || null,
          isBye: match.isBye,
          nextMatchId: match.nextKey ? matchIdFor(stageId, match.nextKey) : null,
          nextSlot: match.nextSlot || null,
          generated: true,
          planning: config.planning,
          scheduleVersion: 1,
          rescheduleReason: '',
          voidReason: '',
          publishedAt: null,
          voidedAt: null,
          createdByUid: context.uid,
          schemaVersion: 1,
          createdAt: now,
          updatedAt: now
        })
      }
    }
    await transaction.commit()
    if (config.advanceFromStageId) await resolveRankAdvancements(context.db, config.advanceFromStageId, now)
  } catch (error) {
    await rollbackTransaction(transaction, error.message)
    throw error
  }
  await audit(context.db, context, 'generateStageSchedule', 'stage', stageId, ['stage', 'rounds', 'matches'], {
    format: config.format,
    teamCount: config.planning ? config.expectedTeamCount : config.teamIds.length,
    roundCount: rounds.length,
    matchCount: rounds.flatMap((round) => round.matches).length
  })
  await safeAdvanceStage(context, config.tournament._id)
  return getStageSchedule({ stageId }, context)
}

async function resolveRankAdvancements(db, sourceStageId, now) {
  return resolvePlanAdvancements(db, sourceStageId, now)
}

async function assertRankSourceReady(db, source, teamId) {
  const stage = await findById(db, 'esports_stages', source.stageId)
  if (!stage || stage.format !== 'round_robin') throw new ApiError('VALIDATION_ERROR', '晋级来源阶段无效')
  const groupId = (stage.groups || []).length ? source.groupId || null : null
  const result = await groupStandings(db, stage, groupId)
  if (!result.complete) throw new ApiError('INVALID_STATE', '循环赛尚未全部完成，不能发布排名晋级对阵')
  if ((result.standings[source.rank - 1]?.teamId || null) !== teamId) {
    throw new ApiError('INVALID_STATE', '参赛战队与循环赛排名晋级结果不一致')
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

async function setStagePlanPublishStatus(data, context) {
  const stageId = requiredString(data.stageId, 'stageId', 128)
  const publishStatus = requiredString(data.publishStatus, '发布状态', 20)
  if (!['published', 'withdrawn'].includes(publishStatus)) throw new ApiError('VALIDATION_ERROR', '预告发布状态无效')
  const stage = await findById(context.db, 'esports_stages', stageId)
  if (!stage || !stage.planning) throw new ApiError('INVALID_STATE', '只有规划赛程可以发布预告')
  const now = Date.now()
  await context.db.collection('esports_stages').doc(stageId).update({
    planPublishStatus: publishStatus,
    planPublishedAt: publishStatus === 'published' ? now : stage.planPublishedAt || null,
    updatedAt: now
  })
  await audit(context.db, context, 'setStagePlanPublishStatus', 'stage', stageId, ['planPublishStatus'], { publishStatus })
  return getStageSchedule({ stageId }, context)
}

async function bindStageTeams(data, context) {
  const stageId = requiredString(data.stageId, 'stageId', 128)
  const stage = await findById(context.db, 'esports_stages', stageId)
  if (!stage || !stage.planning) throw new ApiError('INVALID_STATE', '只有规划赛程需要绑定席位')
  const teamIds = data.teamIds
  if (!Array.isArray(teamIds) || teamIds.length !== stage.expectedTeamCount || new Set(teamIds).size !== teamIds.length) {
    throw new ApiError('VALIDATION_ERROR', `请按席位顺序选择 ${stage.expectedTeamCount} 支不重复战队`)
  }
  const teams = await Promise.all(teamIds.map((teamId) => findById(context.db, 'esports_teams', teamId)))
  for (const team of teams) {
    if (!team || team.tournamentId !== stage.tournamentId || team.status === 'disbanded') {
      throw new ApiError('VALIDATION_ERROR', '绑定战队必须属于本届且未解散')
    }
    if (stage.groupId && team.groupId !== stage.groupId) {
      throw new ApiError('VALIDATION_ERROR', '绑定战队必须属于阶段指定分组')
    }
    if (!stage.groupId && stage.format === 'round_robin' && team.groupId) {
      throw new ApiError('VALIDATION_ERROR', '未指定分组的循环赛不能绑定已分组战队')
    }
  }
  const matches = (await context.db.collection('esports_matches').where({ stageId }).limit(500).get()).data
  if (matches.some((match) => match.publishStatus === 'published' || (match.status === 'completed' && !match.isBye))) {
    throw new ApiError('INVALID_STATE', '已有正式对阵发布或完成，不能重新绑定席位')
  }
  const now = Date.now()
  const transaction = await context.db.startTransaction()
  try {
    for (const match of matches) {
      const updates = { updatedAt: now }
      for (const side of ['home', 'away']) {
        const slot = match[`${side}Slot`]
        if (!slot) continue
        const teamId = teamIds[slot - 1]
        updates[`${side}TeamId`] = teamId
        updates[`${side}Source`] = { type: 'team', teamId }
      }
      if (match.isBye) {
        const homeTeamId = Object.prototype.hasOwnProperty.call(updates, 'homeTeamId') ? updates.homeTeamId : match.homeTeamId
        const awayTeamId = Object.prototype.hasOwnProperty.call(updates, 'awayTeamId') ? updates.awayTeamId : match.awayTeamId
        updates.winnerTeamId = homeTeamId || awayTeamId || null
      }
      if (Object.keys(updates).length > 1) {
        await transaction.collection('esports_matches').doc(match._id).update(updates)
      }
    }
    await transaction.collection('esports_stages').doc(stageId).update({ teamIds, updatedAt: now })
    await transaction.commit()
  } catch (error) {
    await rollbackTransaction(transaction, error.message)
    throw error
  }
  await audit(context.db, context, 'bindStageTeams', 'stage', stageId, ['teamIds', 'homeTeamId', 'awayTeamId'], { teamIds })
  await safeAdvanceStage(context, stage.tournamentId)
  return getStageSchedule({ stageId }, context)
}

module.exports = {
  allTournamentMatches,
  assertRankSourceReady,
  assertTeamTimeAvailable,
  bindStageTeams,
  generateStageSchedule,
  getStageSchedule,
  listStages,
  previewStageSchedule,
  setStagePlanPublishStatus,
  syncAdvancement
}
