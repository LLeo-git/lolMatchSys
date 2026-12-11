const { ApiError, audit, deterministicId, findById, requiredString, rollbackTransaction, toIso } = require('./shared')
const { auctionId, recordEvent, requireSession } = require('./auction-common')
const accounts = require('./auction-accounts')
const values = require('./auction-players')

function conflict(code, message) {
  return { code, message }
}

async function settleMatchRewards(data, context) {
  const sessionId = requiredString(data.sessionId, '拍卖场次', 128)
  const session = await requireSession(context.db, sessionId, ['draft', 'ready', 'open_auction'])
  if (session.currentLotId) throw new ApiError('INVALID_STATE', '请在两位选手拍卖之间结算比赛奖励')
  const amount = session.config.matchWinPoints === undefined ? 1 : session.config.matchWinPoints
  if (!amount) return { items: [], rewarded: 0, duplicate: 0, skipped: 0, amount }
  const matches = await context.db.collection('esports_matches').where({
    tournamentId: session.tournamentId, publishStatus: 'published', status: 'completed'
  }).limit(1000).get()
  const items = []
  for (const match of matches.data) {
    if (match.isBye || match.homeScore === match.awayScore) continue
    const teamId = match.homeScore > match.awayScore ? match.homeTeamId : match.awayTeamId
    if (!teamId) continue
    const account = await findById(context.db, 'auction_teams', accounts.accountIdFor(sessionId, teamId))
    if (!account) {
      items.push({ matchId: match._id, teamId, status: 'skipped', reason: '胜队不是本场参战队长' })
      continue
    }
    const result = await accounts.grantAuctionMatchReward({ sessionId, teamId, matchId: match._id, amount }, context)
    items.push({ matchId: match._id, teamId, status: result.duplicate ? 'duplicate' : 'rewarded', amount })
  }
  const summary = {
    items,
    amount,
    rewarded: items.filter((item) => item.status === 'rewarded').length,
    duplicate: items.filter((item) => item.status === 'duplicate').length,
    skipped: items.filter((item) => item.status === 'skipped').length
  }
  await audit(context.db, context, 'settleAuctionMatchRewards', 'auctionSession', sessionId, ['totalPoints'], summary)
  await recordEvent(context.db, context, sessionId, 'match_rewards_settled', null, summary)
  return summary
}

async function placementContext(db, tournamentId, input = {}) {
  const tournament = await findById(db, 'esports_tournaments', tournamentId)
  if (!tournament) throw new ApiError('NOT_FOUND', '赛事不存在')
  const teamsResult = await db.collection('esports_teams').where({ tournamentId }).limit(1000).get()
  const teams = teamsResult.data.filter((team) => team.status !== 'disbanded')
  const teamIds = new Set(teams.map((team) => team._id))
  const requestedChampionId = input.championTeamId || null
  const requestedRunnerUpId = input.runnerUpTeamId || null
  if ((requestedChampionId && !teamIds.has(requestedChampionId)) || (requestedRunnerUpId && !teamIds.has(requestedRunnerUpId))) {
    throw new ApiError('VALIDATION_ERROR', '最终名次战队不属于该赛事')
  }
  if (requestedChampionId && requestedChampionId === requestedRunnerUpId) {
    throw new ApiError('VALIDATION_ERROR', '冠军和亚军不能是同一战队')
  }
  const stages = await db.collection('esports_stages').where({ tournamentId, format: 'single_elimination' }).limit(100).get()
  const stageIds = new Set(stages.data.map((stage) => stage._id))
  const matches = await db.collection('esports_matches').where({
    tournamentId, publishStatus: 'published', status: 'completed'
  }).limit(1000).get()
  const finals = matches.data.filter((match) => stageIds.has(match.stageId) && !match.nextMatchId && match.homeTeamId && match.awayTeamId && match.homeScore !== match.awayScore)
  let championTeamId = requestedChampionId
  let runnerUpTeamId = requestedRunnerUpId
  let derived = false
  let finalMatchId = null
  if (finals.length === 1) {
    const final = finals[0]
    const finalChampionId = final.homeScore > final.awayScore ? final.homeTeamId : final.awayTeamId
    const finalRunnerUpId = final.homeScore > final.awayScore ? final.awayTeamId : final.homeTeamId
    if ((requestedChampionId && requestedChampionId !== finalChampionId) || (requestedRunnerUpId && requestedRunnerUpId !== finalRunnerUpId)) {
      throw new ApiError('VALIDATION_ERROR', '手工选择与已发布决赛的实际冠亚军不一致，不能覆盖赛事结果')
    }
    championTeamId = finalChampionId
    runnerUpTeamId = finalRunnerUpId
    finalMatchId = final._id
    derived = true
  }
  return {
    tournament,
    teams,
    championTeamId,
    runnerUpTeamId,
    finalMatchId,
    derived,
    ready: Boolean(championTeamId && runnerUpTeamId),
    eliminatedTeamIds: championTeamId && runnerUpTeamId
      ? teams.filter((team) => ![championTeamId, runnerUpTeamId].includes(team._id)).map((team) => team._id)
      : []
  }
}

async function previewPlacements(data, context) {
  const tournamentId = requiredString(data.tournamentId, '赛事', 128)
  const result = await placementContext(context.db, tournamentId, data)
  return {
    tournament: { id: result.tournament._id, name: result.tournament.name, stage: result.tournament.stage },
    teams: result.teams.map((team) => ({ id: team._id, name: team.name })),
    championTeamId: result.championTeamId,
    runnerUpTeamId: result.runnerUpTeamId,
    eliminatedTeamIds: result.eliminatedTeamIds,
    finalMatchId: result.finalMatchId,
    derived: result.derived,
    ready: result.ready
  }
}

async function applyPlacements(data, context) {
  const tournamentId = requiredString(data.tournamentId, '赛事', 128)
  const result = await placementContext(context.db, tournamentId, data)
  if (result.tournament.stage !== 'finished') throw new ApiError('INVALID_STATE', '赛事结束后才能结算最终名次身价')
  if (!result.ready) throw new ApiError('INVALID_STATE', '无法唯一识别决赛，请手动确认冠军和亚军')
  const assignments = [
    [result.championTeamId, 'champion'],
    [result.runnerUpTeamId, 'runner_up'],
    ...result.eliminatedTeamIds.map((teamId) => [teamId, 'eliminated'])
  ]
  const seen = new Map()
  const items = []
  for (const [teamId, type] of assignments) {
    const members = await context.db.collection('esports_team_members').where({ teamId, status: 'active' }).limit(6).get()
    const team = result.teams.find((item) => item._id === teamId)
    for (const member of members.data) {
      if (seen.has(member.playerId) && seen.get(member.playerId) !== type) {
        throw new ApiError('CONFLICT', `选手 ${member.playerId} 同时出现在不同名次战队`)
      }
      if (seen.has(member.playerId)) continue
      seen.set(member.playerId, type)
      const applied = await values.applyAuctionPlayerValueEvent({
        playerId: member.playerId,
        tournamentId,
        type,
        reason: `赛事最终名次：${team ? team.name : teamId}`
      }, context)
      items.push({ playerId: member.playerId, teamId, type, value: applied.value, duplicate: applied.duplicate })
    }
  }
  await recordEvent(context.db, context, null, 'tournament_values_settled', null, {
    tournamentId, championTeamId: result.championTeamId, runnerUpTeamId: result.runnerUpTeamId, count: items.length
  })
  return { items, championTeamId: result.championTeamId, runnerUpTeamId: result.runnerUpTeamId }
}

async function rosterPreview(db, sessionId) {
  const session = await findById(db, 'auction_sessions', sessionId)
  if (!session) throw new ApiError('NOT_FOUND', '拍卖场次不存在')
  const accountsResult = await db.collection('auction_teams').where({ sessionId }).limit(100).get()
  const rosterResult = await db.collection('auction_roster').where({ sessionId }).limit(1000).get()
  const teamsResult = await db.collection('esports_teams').where({ tournamentId: session.tournamentId }).limit(1000).get()
  const membersResult = await db.collection('esports_team_members').where({ tournamentId: session.tournamentId }).limit(1000).get()
  const registrationsResult = await db.collection('esports_registrations').where({ tournamentId: session.tournamentId, status: 'active' }).limit(1000).get()
  const matchesResult = await db.collection('esports_matches').where({ tournamentId: session.tournamentId, publishStatus: 'published' }).limit(1000).get()
  const teams = new Map(teamsResult.data.map((team) => [team._id, team]))
  const registrations = new Map(registrationsResult.data.map((item) => [item.playerId, item]))
  const activeByPlayer = new Map(membersResult.data.filter((item) => item.status === 'active').map((item) => [item.playerId, item]))
  const globalPlayers = new Set()
  const duplicatePlayers = new Set()
  for (const item of rosterResult.data) {
    if (globalPlayers.has(item.playerId)) duplicatePlayers.add(item.playerId)
    globalPlayers.add(item.playerId)
  }
  const items = accountsResult.data.map((account) => {
    const team = teams.get(account.teamId)
    const roster = rosterResult.data.filter((item) => item.teamId === account.teamId)
    const conflicts = []
    if (!team || team.status === 'disbanded') conflicts.push(conflict('TEAM_UNAVAILABLE', '战队不存在或已解散'))
    if ((account.frozenPoints || 0) !== 0) conflicts.push(conflict('FROZEN_POINTS', '账户仍有冻结积分'))
    if (roster.length !== (account.acquiredCount || 0)) conflicts.push(conflict('ROSTER_COUNT_MISMATCH', '账户已得人数与临时阵容不一致'))
    const captainMember = activeByPlayer.get(account.captainPlayerId)
    if (roster.length && (!captainMember || captainMember.teamId !== account.teamId)) conflicts.push(conflict('CAPTAIN_NOT_ACTIVE', '队长不在当前正式阵容中'))
    if (roster.length && roster.length + 1 > 5) conflicts.push(conflict('ROSTER_LIMIT_EXCEEDED', `队长加 ${roster.length} 名拍得选手共 ${roster.length + 1} 人，超过正式阵容 5 人上限`))
    if (roster.length && matchesResult.data.some((match) => ['scheduled', 'completed'].includes(match.status) && [match.homeTeamId, match.awayTeamId].includes(account.teamId))) {
      conflicts.push(conflict('TEAM_HAS_PUBLISHED_MATCHES', '战队已有发布对阵，不能替换正式阵容'))
    }
    const players = roster.map((item) => {
      const active = activeByPlayer.get(item.playerId)
      const registration = registrations.get(item.playerId)
      if (active && active.teamId !== account.teamId) conflicts.push(conflict('PLAYER_IN_OTHER_TEAM', `${item.profileSnapshot.nickname} 已加入其他战队`))
      if (duplicatePlayers.has(item.playerId)) conflicts.push(conflict('DUPLICATE_AUCTION_PLAYER', `${item.profileSnapshot.nickname} 在拍卖阵容中重复`))
      if (!registration) conflicts.push(conflict('REGISTRATION_REQUIRED', `${item.profileSnapshot.nickname} 没有本届有效报名`))
      if (!registration?.profileSnapshot?.primaryPosition && !item.profileSnapshot.primaryPosition) conflicts.push(conflict('POSITION_REQUIRED', `${item.profileSnapshot.nickname} 未设置主位置`))
      return {
        playerId: item.playerId,
        profile: item.profileSnapshot,
        price: item.price,
        status: item.status,
        currentTeamId: active ? active.teamId : null
      }
    })
    return {
      teamId: account.teamId,
      teamName: account.teamNameSnapshot,
      captainPlayerId: account.captainPlayerId,
      desiredCount: roster.length ? roster.length + 1 : 0,
      acquiredCount: account.acquiredCount || 0,
      players,
      skipped: roster.length === 0,
      conflicts: [...new Map(conflicts.map((item) => [`${item.code}:${item.message}`, item])).values()]
    }
  })
  return {
    sessionId,
    tournamentId: session.tournamentId,
    sessionStatus: session.status,
    synced: Boolean(session.rosterSyncedAt),
    syncedAt: toIso(session.rosterSyncedAt),
    syncBatchId: session.rosterSyncBatchId || null,
    teams: items,
    conflictCount: items.reduce((sum, item) => sum + item.conflicts.length, 0),
    rosterCount: rosterResult.data.length,
    ready: session.status === 'completed' && rosterResult.data.length > 0 && items.every((item) => !item.conflicts.length)
  }
}

async function getRosterPreview(data, context) {
  const sessionId = requiredString(data.sessionId, '拍卖场次', 128)
  return rosterPreview(context.db, sessionId)
}

async function syncRoster(data, context) {
  const sessionId = requiredString(data.sessionId, '拍卖场次', 128)
  const clientActionId = requiredString(data.clientActionId, 'clientActionId', 128)
  const batchId = deterministicId('auction-roster-sync', context.uid, clientActionId)
  const now = Date.now()
  const transaction = await context.db.startTransaction()
  try {
    const session = await findById(transaction, 'auction_sessions', sessionId)
    if (session.rosterSyncedAt) {
      await rollbackTransaction(transaction, 'duplicate-roster-sync')
      return { ...(await rosterPreview(context.db, sessionId)), duplicate: true }
    }
    if (session.status !== 'completed') throw new ApiError('INVALID_STATE', '拍卖完成后才能同步正式阵容')
    const preview = await rosterPreview(transaction, sessionId)
    if (!preview.rosterCount) throw new ApiError('INVALID_STATE', '本场没有可同步的拍卖阵容')
    if (preview.conflictCount) {
      const first = preview.teams.flatMap((team) => team.conflicts)[0]
      throw new ApiError('ROSTER_CONFLICT', `阵容冲突：${first.message}`)
    }
    const membersResult = await transaction.collection('esports_team_members').where({ tournamentId: session.tournamentId }).limit(1000).get()
    const registrationsResult = await transaction.collection('esports_registrations').where({ tournamentId: session.tournamentId, status: 'active' }).limit(1000).get()
    const rosterResult = await transaction.collection('auction_roster').where({ sessionId }).limit(1000).get()
    const membersByPlayer = new Map(membersResult.data.map((item) => [item.playerId, item]))
    const registrations = new Map(registrationsResult.data.map((item) => [item.playerId, item]))
    for (const teamPreview of preview.teams) {
      if (teamPreview.skipped) continue
      for (const member of membersResult.data.filter((item) => item.teamId === teamPreview.teamId && item.status === 'active' && item.playerId !== teamPreview.captainPlayerId)) {
        await transaction.collection('esports_team_members').doc(member._id).update({ status: 'removed', removedAt: now, updatedAt: now })
      }
      for (const item of teamPreview.players) {
        const previous = membersByPlayer.get(item.playerId)
        const registration = registrations.get(item.playerId)
        const memberId = auctionId('member', [session.tournamentId, item.playerId])
        const sameTeam = previous && previous.teamId === teamPreview.teamId && previous.status === 'active'
        const document = {
          tournamentId: session.tournamentId,
          teamId: teamPreview.teamId,
          playerId: item.playerId,
          position: registration.profileSnapshot.primaryPosition || item.profile.primaryPosition,
          status: 'active',
          joinedAt: sameTeam ? previous.joinedAt : now,
          removedAt: null,
          profileSnapshot: registration.profileSnapshot,
          auctionSessionId: sessionId,
          auctionRosterSyncBatchId: batchId,
          updatedAt: now
        }
        if (previous) await transaction.collection('esports_team_members').doc(memberId).update(document)
        else await transaction.collection('esports_team_members').doc(memberId).create({ ...document, schemaVersion: 1, createdAt: now })
      }
      const team = await findById(transaction, 'esports_teams', teamPreview.teamId)
      await transaction.collection('esports_teams').doc(teamPreview.teamId).update({
        version: (team.version || 0) + 1,
        updatedAt: now
      })
    }
    for (const item of rosterResult.data) {
      await transaction.collection('auction_roster').doc(item._id).update({ status: 'synced', syncedAt: now, syncBatchId: batchId, updatedAt: now })
    }
    await transaction.collection('auction_sessions').doc(sessionId).update({
      rosterSyncedAt: now, rosterSyncBatchId: batchId, version: (session.version || 0) + 1, updatedAt: now
    })
    await transaction.commit()
    await audit(context.db, context, 'syncAuctionRoster', 'auctionSession', sessionId, ['rosterSyncedAt', 'esports_team_members'], { batchId, rosterCount: preview.rosterCount })
    await recordEvent(context.db, context, sessionId, 'formal_roster_synced', null, { batchId, rosterCount: preview.rosterCount })
    return { ...(await rosterPreview(context.db, sessionId)), duplicate: false }
  } catch (error) {
    await rollbackTransaction(transaction, error.message)
    throw error
  }
}

module.exports = { applyPlacements, getRosterPreview, previewPlacements, rosterPreview, settleMatchRewards, syncRoster }
