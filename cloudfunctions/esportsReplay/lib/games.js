const {
  ApiError,
  audit,
  findById,
  hashId,
  integerValue,
  isDuplicateKey,
  optionalString,
  requiredString,
  rollbackTransaction,
  toIso
} = require('./shared')
const { syncAdvancement } = require('./progression')

function gameIdFor(matchId, gameNumber) {
  return hashId('game', [matchId, String(gameNumber)])
}

function mapGame(game) {
  return {
    id: game._id,
    tournamentId: game.tournamentId,
    matchId: game.matchId,
    gameNumber: game.gameNumber,
    sourceType: game.sourceType,
    publishStatus: game.publishStatus,
    winnerTeamId: game.winnerTeamId,
    durationMs: game.durationMs,
    gameVersion: game.gameVersion || null,
    teamStats: game.teamStats || null,
    replayJobId: game.replayJobId || null,
    forfeitTeamId: game.forfeitTeamId || null,
    forfeitReason: game.forfeitReason || '',
    version: game.version || 1,
    publishedAt: toIso(game.publishedAt),
    retractedAt: toIso(game.retractedAt),
    retractReason: game.retractReason || '',
    createdAt: toIso(game.createdAt),
    updatedAt: toIso(game.updatedAt)
  }
}

async function getGame(db, matchId, gameNumber) {
  return findById(db, 'esports_games', gameIdFor(matchId, gameNumber))
}

async function listGames(data, context) {
  const matchId = requiredString(data.matchId, 'matchId')
  const result = await context.db.collection('esports_games')
    .where({ matchId }).orderBy('gameNumber', 'asc').limit(5).get()
  return { items: result.data.map(mapGame) }
}

async function recalculateMatch(transaction, matchId, now) {
  const match = await findById(transaction, 'esports_matches', matchId)
  if (!match || match.status === 'void' || match.publishStatus !== 'published') {
    throw new ApiError('INVALID_STATE', '对阵当前不可重算比分')
  }
  const games = await transaction.collection('esports_games')
    .where({ matchId, publishStatus: 'published' })
    .orderBy('gameNumber', 'asc')
    .limit(5)
    .get()
  let homeScore = 0
  let awayScore = 0
  for (const game of games.data) {
    if (game.winnerTeamId === match.homeTeamId) homeScore += 1
    else if (game.winnerTeamId === match.awayTeamId) awayScore += 1
    else throw new ApiError('INVALID_STATE', '对局胜者与对阵双方不一致')
  }
  const target = Math.floor(match.bestOf / 2) + 1
  const status = homeScore >= target || awayScore >= target ? 'completed' : 'scheduled'
  await transaction.collection('esports_matches').doc(matchId).update({
    homeScore, awayScore, status, updatedAt: now
  })
  const winnerTeamId = status === 'completed'
    ? homeScore > awayScore ? match.homeTeamId : match.awayTeamId
    : null
  await syncAdvancement(transaction, { ...match, homeScore, awayScore, status }, winnerTeamId, now)
}

async function requireActiveMatch(transaction, matchId, gameNumber) {
  const match = await findById(transaction, 'esports_matches', matchId)
  if (!match || match.publishStatus !== 'published' || match.status === 'void') {
    throw new ApiError('INVALID_STATE', '对阵未发布或已作废')
  }
  integerValue(gameNumber, '局号', 1, match.bestOf)
  const existing = await getGame(transaction, matchId, gameNumber)
  if (match.status === 'completed' && (!existing || existing.publishStatus !== 'published')) {
    throw new ApiError('INVALID_STATE', '系列赛已分出胜负，不能发布额外局；已有局可走替换流程')
  }
  return { match, existing }
}

function teamStatsFor(job) {
  const result = {}
  for (const stats of job.preview.teamStats || []) {
    const side = stats.side === job.homeSide ? 'home' : 'away'
    result[side] = {
      participantCount: stats.participantCount,
      kills: stats.kills,
      gold: stats.gold,
      damage: stats.damage,
      baronKills: stats.baronKills,
      dragonKills: stats.dragonKills,
      riftHeraldKills: stats.riftHeraldKills,
      hordeKills: stats.hordeKills,
      turretKills: stats.turretKills
    }
  }
  return result
}

async function participantsForPublish(transaction, job, match, gameId, now) {
  const homeMembers = await transaction.collection('esports_team_members')
    .where({ teamId: match.homeTeamId, status: 'active' }).orderBy('joinedAt', 'asc').limit(6).get()
  const awayMembers = await transaction.collection('esports_team_members')
    .where({ teamId: match.awayTeamId, status: 'active' }).orderBy('joinedAt', 'asc').limit(6).get()
  const members = [...homeMembers.data, ...awayMembers.data]
  const memberMap = new Map(members.map((member) => [member.playerId, member]))
  const participants = job.preview.participants
  const homeCount = participants.filter((item) => item.side === job.homeSide).length
  const awayCount = participants.filter((item) => item.side && item.side !== job.homeSide).length
  if (homeCount !== 5 || awayCount !== 5 || participants.length !== 10) {
    throw new ApiError('REPLAY_NOT_READY', '回放必须包含双方各 5 名参与者，不能静默丢弃或补充')
  }
  const documents = []
  for (const participant of participants) {
    const mapping = job.mappings?.[String(participant.rawIndex)]
    if (!mapping || !['matched', 'unlinked'].includes(mapping.action)) {
      throw new ApiError('REPLAY_NOT_READY', `参与者 ${participant.rawGameId || participant.rawIndex + 1} 尚未处理身份映射`)
    }
    let member = null
    if (mapping.action === 'matched') {
      member = memberMap.get(mapping.playerId)
      if (!member) throw new ApiError('VALIDATION_ERROR', '映射选手不属于当前对阵双方')
      const rawSideMatches = member.teamId === match.homeTeamId ? participant.side === job.homeSide : participant.side !== job.homeSide
      if (!rawSideMatches) throw new ApiError('VALIDATION_ERROR', '映射选手所属战队与原始分边不一致')
    } else if (!optionalString(mapping.note, '无法关联备注', 200)) {
      throw new ApiError('REPLAY_NOT_READY', '无法关联的参与者必须填写备注')
    }
    const side = participant.side === job.homeSide ? 'home' : 'away'
    documents.push({
      participant,
      member,
      values: {
        tournamentId: match.tournamentId,
        matchId: match._id,
        gameId,
        replayJobId: job._id,
        rawIndex: participant.rawIndex,
        rawGameName: participant.rawGameName,
        rawGameTag: participant.rawGameTag,
        rawGameId: participant.rawGameId,
        playerId: member ? member.playerId : null,
        mappingStatus: mapping.action,
        mappingNote: mapping.note || '',
        side,
        position: participant.position,
        champion: participant.champion,
        items: participant.items,
        kills: participant.kills,
        deaths: participant.deaths,
        assists: participant.assists,
        cs: participant.cs,
        damage: participant.damage,
        gold: participant.gold,
        level: participant.level,
        visionScore: participant.visionScore,
        won: participant.won,
        profileSnapshot: member ? member.profileSnapshot : null,
        publishedAt: now,
        updatedAt: now
      }
    })
  }
  for (const { participant, values } of documents) {
    const id = hashId('participant', [job._id, String(participant.rawIndex)])
    const existing = await findById(transaction, 'esports_game_participants', id)
    if (existing) await transaction.collection('esports_game_participants').doc(id).update({ $set: values })
    else await transaction.collection('esports_game_participants').doc(id).create({
      _id: id, ...values, schemaVersion: 1, createdAt: now
    })
  }
}

async function publishGame(data, context) {
  const jobId = requiredString(data.jobId, 'jobId')
  const replaceReason = optionalString(data.replaceReason, '替换原因', 200)
  const transaction = await context.db.startTransaction()
  let currentGameId = ''
  try {
    const job = await findById(transaction, 'esports_replay_jobs', jobId)
    if (!job || job.status !== 'needs_review' || !job.preview || !job.fileId || !job.fileHash || !job.rawResultFileId) {
      throw new ApiError('REPLAY_NOT_READY', '回放尚未完成解析，不能发布')
    }
    const { match, existing } = await requireActiveMatch(transaction, job.matchId, job.gameNumber)
    currentGameId = gameIdFor(job.matchId, job.gameNumber)
    if (existing && existing.publishStatus === 'published' && existing.replayJobId === jobId) {
      await rollbackTransaction(transaction, 'duplicate-publish-game')
      return { game: mapGame(existing) }
    }
    if (existing && existing.publishStatus === 'published' && !replaceReason) {
      throw new ApiError('INVALID_STATE', '替换已发布对局必须填写替换原因')
    }
    const duplicates = await transaction.collection('esports_games')
      .where({ publishStatus: 'published', fileHash: job.fileHash }).limit(5).get()
    if (duplicates.data.some((game) => game._id !== currentGameId)) {
      throw new ApiError('CONFLICT', '相同文件已用于其他对阵或局号，不能重复发布')
    }
    if (!['100', '200'].includes(job.preview.winningSide)) {
      throw new ApiError('REPLAY_NOT_READY', '回放缺少有效获胜方')
    }
    const winnerTeamId = job.preview.winningSide === job.homeSide ? match.homeTeamId : match.awayTeamId
    const now = Date.now()
    const values = {
      tournamentId: match.tournamentId,
      matchId: match._id,
      gameNumber: job.gameNumber,
      sourceType: 'replay',
      publishStatus: 'published',
      winnerTeamId,
      durationMs: job.preview.durationMs,
      gameVersion: job.preview.gameVersion || null,
      teamStats: teamStatsFor(job),
      replayJobId: job._id,
      fileHash: job.fileHash,
      homeSide: job.homeSide,
      forfeitTeamId: null,
      forfeitReason: '',
      version: (existing?.version || 0) + 1,
      publishedAt: now,
      retractedAt: null,
      retractReason: '',
      updatedAt: now
    }
    if (existing) await transaction.collection('esports_games').doc(currentGameId).update({ $set: values })
    else await transaction.collection('esports_games').doc(currentGameId).create({
      _id: currentGameId, ...values, schemaVersion: 1, createdAt: now
    })
    await participantsForPublish(transaction, job, match, currentGameId, now)
    await recalculateMatch(transaction, match._id, now)
    await transaction.commit()
    await audit(context.db, context, 'publishGame', 'game', currentGameId, ['publishStatus', 'winnerTeamId', 'version'])
    return { game: mapGame(await findById(context.db, 'esports_games', currentGameId)) }
  } catch (error) {
    await rollbackTransaction(transaction, error.message)
    if (isDuplicateKey(error)) {
      const current = currentGameId ? await findById(context.db, 'esports_games', currentGameId) : null
      if (current && current.replayJobId === jobId) return { game: mapGame(current) }
      throw new ApiError('CONFLICT', '该局已被其他内容发布，请核对后重试')
    }
    throw error
  }
}

async function retractGame(data, context) {
  const gameId = requiredString(data.gameId, 'gameId')
  const reason = requiredString(data.reason, '撤回原因', 200)
  const transaction = await context.db.startTransaction()
  try {
    const game = await findById(transaction, 'esports_games', gameId)
    if (!game) throw new ApiError('NOT_FOUND', '对局不存在')
    if (game.publishStatus === 'retracted') {
      await rollbackTransaction(transaction, 'duplicate-retract-game')
      return { game: mapGame(game) }
    }
    if (game.publishStatus !== 'published') throw new ApiError('INVALID_STATE', '只有已发布对局可以撤回')
    const now = Date.now()
    await transaction.collection('esports_games').doc(gameId).update({
      publishStatus: 'retracted',
      retractedAt: now,
      retractReason: reason,
      version: (game.version || 1) + 1,
      updatedAt: now
    })
    await recalculateMatch(transaction, game.matchId, now)
    await transaction.commit()
    await audit(context.db, context, 'retractGame', 'game', gameId, ['publishStatus', 'retractReason', 'version'])
    return { game: mapGame(await findById(context.db, 'esports_games', gameId)) }
  } catch (error) {
    await rollbackTransaction(transaction, error.message)
    throw error
  }
}

async function markForfeit(data, context) {
  const matchId = requiredString(data.matchId, 'matchId')
  const gameNumber = integerValue(data.gameNumber, '局号', 1, 5)
  const forfeitTeamId = requiredString(data.forfeitTeamId, 'forfeitTeamId')
  const reason = requiredString(data.reason, '弃权原因', 200)
  const transaction = await context.db.startTransaction()
  const gameId = gameIdFor(matchId, gameNumber)
  try {
    const { match, existing } = await requireActiveMatch(transaction, matchId, gameNumber)
    if (![match.homeTeamId, match.awayTeamId].includes(forfeitTeamId)) {
      throw new ApiError('VALIDATION_ERROR', '弃权方必须是当前对阵的一方')
    }
    const winnerTeamId = forfeitTeamId === match.homeTeamId ? match.awayTeamId : match.homeTeamId
    if (existing && existing.publishStatus === 'published' && existing.sourceType === 'forfeit'
      && existing.forfeitTeamId === forfeitTeamId && existing.forfeitReason === reason) {
      await rollbackTransaction(transaction, 'duplicate-forfeit')
      return { game: mapGame(existing) }
    }
    const now = Date.now()
    const values = {
      tournamentId: match.tournamentId,
      matchId,
      gameNumber,
      sourceType: 'forfeit',
      publishStatus: 'published',
      winnerTeamId,
      durationMs: null,
      teamStats: null,
      replayJobId: null,
      fileHash: null,
      homeSide: null,
      forfeitTeamId,
      forfeitReason: reason,
      version: (existing?.version || 0) + 1,
      publishedAt: now,
      retractedAt: null,
      retractReason: '',
      updatedAt: now
    }
    if (existing) await transaction.collection('esports_games').doc(gameId).update({ $set: values })
    else await transaction.collection('esports_games').doc(gameId).create({
      _id: gameId, ...values, schemaVersion: 1, createdAt: now
    })
    await recalculateMatch(transaction, matchId, now)
    await transaction.commit()
    await audit(context.db, context, 'markForfeit', 'game', gameId, ['sourceType', 'forfeitTeamId', 'winnerTeamId', 'version'])
    return { game: mapGame(await findById(context.db, 'esports_games', gameId)) }
  } catch (error) {
    await rollbackTransaction(transaction, error.message)
    throw error
  }
}

module.exports = { gameIdFor, listGames, mapGame, markForfeit, publishGame, recalculateMatch, retractGame }
