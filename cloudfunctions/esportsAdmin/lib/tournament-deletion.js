const { ApiError, audit, findById, requiredString } = require('./shared')

function uniqueDocuments(...groups) {
  const documents = new Map()
  for (const group of groups) {
    for (const document of group) documents.set(document._id, document)
  }
  return [...documents.values()]
}

async function queryAll(db, collection, filter) {
  const documents = []
  let offset = 0
  for (;;) {
    const result = await db.collection(collection).where(filter).skip(offset).limit(100).get()
    documents.push(...result.data)
    if (result.data.length < 100) return documents
    offset += result.data.length
  }
}

async function queryByIds(db, collection, field, ids) {
  const documents = []
  for (let offset = 0; offset < ids.length; offset += 50) {
    documents.push(...await queryAll(db, collection, {
      [field]: db.command.in(ids.slice(offset, offset + 50))
    }))
  }
  return documents
}

async function buildDeletionPlan(db, tournament) {
  const tournamentId = tournament._id
  const matches = await queryAll(db, 'esports_matches', { tournamentId })
  const matchIds = matches.map((item) => item._id)
  const jobs = uniqueDocuments(
    await queryAll(db, 'esports_replay_jobs', { tournamentId }),
    await queryByIds(db, 'esports_replay_jobs', 'matchId', matchIds)
  )
  const jobIds = jobs.map((item) => item._id)
  const games = uniqueDocuments(
    await queryAll(db, 'esports_games', { tournamentId }),
    await queryByIds(db, 'esports_games', 'matchId', matchIds)
  )
  const gameIds = games.map((item) => item._id)
  const participants = uniqueDocuments(
    await queryAll(db, 'esports_game_participants', { tournamentId }),
    await queryByIds(db, 'esports_game_participants', 'gameId', gameIds),
    await queryByIds(db, 'esports_game_participants', 'replayJobId', jobIds)
  )
  const [announcements, registrations, teams, members, invitations, groups, honors] = await Promise.all([
    queryAll(db, 'esports_announcements', { tournamentId }),
    queryAll(db, 'esports_registrations', { tournamentId }),
    queryAll(db, 'esports_teams', { tournamentId }),
    queryAll(db, 'esports_team_members', { tournamentId }),
    queryAll(db, 'esports_team_invitations', { tournamentId }),
    queryAll(db, 'esports_groups', { tournamentId }),
    queryAll(db, 'esports_honors', { tournamentId })
  ])
  const counter = await findById(db, 'esports_registration_counters', tournamentId)
  const auctionSessions = await queryAll(db, 'auction_sessions', { tournamentId })
  const auctionSessionIds = auctionSessions.map((item) => item._id)
  const [auctionTeams, auctionPlayers, auctionLots, auctionBids, auctionPointLedger, auctionValueLedger, auctionRoster, auctionEvents, auctionLivePublic] = await Promise.all([
    Promise.all([
      queryAll(db, 'auction_teams', { tournamentId }),
      queryByIds(db, 'auction_teams', 'sessionId', auctionSessionIds)
    ]).then((groups) => uniqueDocuments(...groups)),
    Promise.all([
      queryAll(db, 'auction_players', { tournamentId }),
      queryByIds(db, 'auction_players', 'sessionId', auctionSessionIds)
    ]).then((groups) => uniqueDocuments(...groups)),
    Promise.all([
      queryAll(db, 'auction_lots', { tournamentId }),
      queryByIds(db, 'auction_lots', 'sessionId', auctionSessionIds)
    ]).then((groups) => uniqueDocuments(...groups)),
    queryByIds(db, 'auction_bids', 'sessionId', auctionSessionIds),
    queryByIds(db, 'auction_point_ledger', 'sessionId', auctionSessionIds),
    queryAll(db, 'auction_value_ledger', { tournamentId }),
    Promise.all([
      queryAll(db, 'auction_roster', { tournamentId }),
      queryByIds(db, 'auction_roster', 'sessionId', auctionSessionIds)
    ]).then((groups) => uniqueDocuments(...groups)),
    queryByIds(db, 'auction_events', 'sessionId', auctionSessionIds),
    Promise.all([
      queryAll(db, 'auction_live_public', { tournamentId }),
      queryByIds(db, 'auction_live_public', 'sessionId', auctionSessionIds)
    ]).then((groups) => uniqueDocuments(...groups))
  ])
  const auction = {
    sessions: auctionSessions,
    teams: auctionTeams,
    players: auctionPlayers,
    lots: auctionLots,
    bids: auctionBids,
    pointLedger: auctionPointLedger,
    valueLedger: auctionValueLedger,
    roster: auctionRoster,
    events: auctionEvents,
    livePublic: auctionLivePublic
  }
  return { tournament, matches, jobs, games, participants, announcements, registrations, teams, members, invitations, groups, honors, counter, auction }
}

function storageFileIds(jobs) {
  const fileIds = new Set()
  for (const job of jobs) {
    const prefix = `esports-replays/${job.tournamentId}/`
    const root = [job.rawResultFileId, job.fileId]
      .map((value) => typeof value === 'string' && /^cloud:\/\/[^/]+\//.exec(value)?.[0])
      .find(Boolean) || ''
    const add = (value) => {
      if (typeof value === 'string' && value.includes(`/${prefix}`)) fileIds.add(value)
    }
    add(job.fileId)
    add(job.rawResultFileId)
    if (root) {
      const attempts = Number.isInteger(job.attempts) ? Math.min(Math.max(job.attempts, 0), 1000) : 0
      for (let attempt = 1; attempt <= attempts; attempt += 1) {
        fileIds.add(`${root}${prefix}${job.matchId}/${job.gameNumber}/${job._id}.attempt${attempt}.json`)
      }
    }
  }
  return [...fileIds]
}

function deletionCounts(plan) {
  return {
    announcements: plan.announcements.length,
    registrations: plan.registrations.length,
    registrationCounters: plan.counter ? 1 : 0,
    teams: plan.teams.length,
    teamMembers: plan.members.length,
    teamInvitations: plan.invitations.length,
    groups: plan.groups.length,
    honors: plan.honors.length,
    matches: plan.matches.length,
    games: plan.games.length,
    gameParticipants: plan.participants.length,
    replayJobs: plan.jobs.length,
    auctionSessions: plan.auction.sessions.length,
    auctionTeams: plan.auction.teams.length,
    auctionPlayers: plan.auction.players.length,
    auctionLots: plan.auction.lots.length,
    auctionBids: plan.auction.bids.length,
    auctionPointLedger: plan.auction.pointLedger.length,
    auctionValueLedger: plan.auction.valueLedger.length,
    auctionRoster: plan.auction.roster.length,
    auctionEvents: plan.auction.events.length,
    auctionLivePublic: plan.auction.livePublic.length
  }
}

function summaryFor(plan) {
  const counts = deletionCounts(plan)
  const storageFileCount = storageFileIds(plan.jobs).length
  const activeAuctionSessions = plan.auction.sessions.filter((item) => ['open_auction', 'dark_auction'].includes(item.status)).length
  const blockingReason = activeAuctionSessions
    ? `仍有 ${activeAuctionSessions} 场拍卖处于明标、暗标或反选流程中，请先完成拍卖再删除赛事`
    : ''
  return {
    tournament: { id: plan.tournament._id, name: plan.tournament.name },
    counts,
    storageFileCount,
    activeAuctionSessions,
    deletable: !blockingReason,
    blockingReason,
    totalDocuments: 1 + Object.values(counts).reduce((total, count) => total + count, 0)
  }
}

async function requireHiddenTournament(db, tournamentId) {
  const tournament = await findById(db, 'esports_tournaments', tournamentId)
  if (!tournament) throw new ApiError('NOT_FOUND', '赛事不存在')
  if (tournament.visibility !== 'hidden') {
    throw new ApiError('INVALID_STATE', '公开赛事不能删除，请先下架')
  }
  return tournament
}

async function getTournamentDeletionSummary(data, context) {
  const tournamentId = requiredString(data.tournamentId, 'tournamentId', 128)
  const tournament = await requireHiddenTournament(context.db, tournamentId)
  return summaryFor(await buildDeletionPlan(context.db, tournament))
}

function successFileResult(item) {
  const code = item.code ?? item.statusCode
  const status = String(item.status ?? '')
  return code === 0 || code === '0' || code === 'SUCCESS'
    || /^(ok|success)$/i.test(status)
}

function missingFileResult(item) {
  const code = item.code ?? item.statusCode
  return [404, '404', -1701, '-1701'].includes(code)
    || /not.?found|no.?such|不存在/i.test(String(item.status || item.message || item.errMsg || ''))
}

async function storageFileExists(app, fileId) {
  try {
    const result = await app.getFileInfo({ fileList: [fileId] })
    const item = (result.fileList || [])[0]
    if (!item) return false
    return successFileResult(item) || Boolean(item.tempFileURL)
  } catch (error) {
    return !/not.?found|no.?such|不存在/i.test(String(error && error.message || ''))
  }
}

async function deleteStorageFiles(app, fileIds) {
  let deleted = 0
  for (let offset = 0; offset < fileIds.length; offset += 50) {
    const result = await app.deleteFile({ fileList: fileIds.slice(offset, offset + 50) })
    if (!Array.isArray(result.fileList)) throw new ApiError('STORAGE_ERROR', '回放文件删除结果无效')
    for (const item of result.fileList) {
      if (successFileResult(item)) {
        deleted += 1
        continue
      }
      const fileId = item.fileID || item.fileId || ''
      if (missingFileResult(item)) {
        console.warn(`[esportsAdmin] replay file already absent: ${fileId}`)
        continue
      }
      if (fileId && !(await storageFileExists(app, fileId))) {
        console.warn(`[esportsAdmin] replay file already absent: ${fileId}`)
        continue
      }
      const code = item.code ?? item.statusCode ?? 'UNKNOWN'
      throw new ApiError('STORAGE_ERROR', `回放文件删除失败（${String(code)}｜${fileId}）`)
    }
  }
  return deleted
}

async function removeDocuments(db, collection, documents) {
  for (let offset = 0; offset < documents.length; offset += 20) {
    await Promise.all(documents.slice(offset, offset + 20).map((document) => (
      db.collection(collection).doc(document._id).remove()
    )))
  }
}

async function deleteTournament(data, context) {
  const tournamentId = requiredString(data.tournamentId, 'tournamentId', 128)
  const confirmName = requiredString(data.confirmName, '赛事名称确认', 80)
  const tournament = await requireHiddenTournament(context.db, tournamentId)
  if (confirmName !== tournament.name) throw new ApiError('VALIDATION_ERROR', '输入的赛事名称不一致')
  const plan = await buildDeletionPlan(context.db, tournament)
  const summary = summaryFor(plan)
  if (!summary.deletable) throw new ApiError('INVALID_STATE', summary.blockingReason)
  const fileIds = storageFileIds(plan.jobs)
  const storageFilesDeleted = await deleteStorageFiles(context.app, fileIds)
  const collections = [
    ['auction_live_public', plan.auction.livePublic],
    ['auction_bids', plan.auction.bids],
    ['auction_point_ledger', plan.auction.pointLedger],
    ['auction_value_ledger', plan.auction.valueLedger],
    ['auction_events', plan.auction.events],
    ['auction_roster', plan.auction.roster],
    ['auction_players', plan.auction.players],
    ['auction_lots', plan.auction.lots],
    ['auction_teams', plan.auction.teams],
    ['auction_sessions', plan.auction.sessions],
    ['esports_game_participants', plan.participants],
    ['esports_games', plan.games],
    ['esports_team_invitations', plan.invitations],
    ['esports_team_members', plan.members],
    ['esports_teams', plan.teams],
    ['esports_honors', plan.honors],
    ['esports_groups', plan.groups],
    ['esports_matches', plan.matches],
    ['esports_replay_jobs', plan.jobs],
    ['esports_registrations', plan.registrations],
    ['esports_announcements', plan.announcements]
  ]
  for (const [collection, documents] of collections) await removeDocuments(context.db, collection, documents)
  if (plan.counter) await context.db.collection('esports_registration_counters').doc(tournamentId).remove()
  const settings = await findById(context.db, 'esports_settings', 'global')
  if (settings && settings.pinnedTournamentId === tournamentId) {
    await context.db.collection('esports_settings').doc('global').update({
      $unset: { pinnedTournamentId: '' },
      $set: { updatedAt: Date.now() }
    })
  }
  await context.db.collection('esports_tournaments').doc(tournamentId).remove()
  await audit(context.db, context, 'deleteTournament', 'tournament', tournamentId, ['tournament', 'relatedData', 'storage'], {
    tournamentName: tournament.name,
    counts: summary.counts,
    storageFileCount: summary.storageFileCount,
    storageFilesDeleted
  })
  return {
    id: tournamentId,
    deleted: true,
    counts: summary.counts,
    storageFileCount: summary.storageFileCount,
    storageFilesDeleted
  }
}

module.exports = { deleteTournament, getTournamentDeletionSummary }
