const {
  ApiError,
  audit,
  findById,
  integerValue,
  optionalId,
  optionalString,
  requiredString,
  toIso
} = require('./shared')

const COLLECTION = 'esports_honors'

function mapHonor(document) {
  if (!document) return null
  return {
    id: document._id,
    tournamentId: document.tournamentId,
    cupName: document.cupName || '',
    seasonLabel: document.seasonLabel || '',
    edition: Number.isInteger(document.edition) ? document.edition : null,
    championTeamId: document.championTeamId || null,
    championTeamName: document.championTeamName || '',
    runnerUpTeamName: document.runnerUpTeamName || '',
    finalScore: document.finalScore || '',
    roster: (document.rosterSnapshot || []).map((member) => ({
      playerId: member.playerId || null,
      position: member.position || null,
      nickname: member.nickname || '',
      gameId: member.gameId || ''
    })),
    createdAt: toIso(document.createdAt),
    updatedAt: toIso(document.updatedAt)
  }
}

async function findByTournament(db, tournamentId) {
  const result = await db.collection(COLLECTION).where({ tournamentId }).limit(20).get()
  return result.data
}

async function listHonors(data, context) {
  const tournamentId = optionalId(data.tournamentId, 'tournamentId')
  const query = context.db.collection(COLLECTION)
  const result = tournamentId
    ? await query.where({ tournamentId }).orderBy('createdAt', 'desc').limit(100).get()
    : await query.orderBy('createdAt', 'desc').limit(100).get()
  return { items: result.data.map(mapHonor) }
}

async function requireTeam(db, tournamentId, teamId, label) {
  const team = await findById(db, 'esports_teams', teamId)
  if (!team || team.tournamentId !== tournamentId) {
    throw new ApiError('VALIDATION_ERROR', `${label}不属于本届赛事`)
  }
  return team
}

async function saveHonor(data, context) {
  const tournamentId = requiredString(data.tournamentId, 'tournamentId', 128)
  const tournament = await findById(context.db, 'esports_tournaments', tournamentId)
  if (!tournament) throw new ApiError('NOT_FOUND', '赛事不存在')

  const championTeamId = requiredString(data.championTeamId, '冠军战队', 128)
  const champion = await requireTeam(context.db, tournamentId, championTeamId, '冠军战队')
  const runnerUpTeamId = optionalId(data.runnerUpTeamId, 'runnerUpTeamId')
  let runnerUpTeamName = optionalString(data.runnerUpTeamName, '亚军战队', 80)
  if (runnerUpTeamId) {
    runnerUpTeamName = (await requireTeam(context.db, tournamentId, runnerUpTeamId, '亚军战队')).name
  }
  if (runnerUpTeamName && runnerUpTeamName === champion.name) {
    throw new ApiError('VALIDATION_ERROR', '冠军与亚军不能是同一支战队')
  }

  const members = await context.db.collection('esports_team_members')
    .where({ teamId: championTeamId, status: 'active' })
    .orderBy('joinedAt', 'asc')
    .limit(10)
    .get()
  const rosterSnapshot = members.data.map((member) => ({
    playerId: member.playerId || null,
    position: member.position || null,
    nickname: (member.profileSnapshot && member.profileSnapshot.nickname) || '',
    gameId: (member.profileSnapshot && member.profileSnapshot.displayGameId) || ''
  }))

  const now = Date.now()
  const values = {
    tournamentId,
    cupName: optionalString(data.cupName, '杯名', 80) || tournament.name,
    seasonLabel: data.seasonLabel === undefined
      ? (tournament.seasonLabel || '')
      : optionalString(data.seasonLabel, '赛季', 20),
    edition: integerValue(data.edition, 'edition', 1, 999, Number.isInteger(tournament.edition) ? tournament.edition : null),
    championTeamId,
    championTeamName: champion.name,
    runnerUpTeamName,
    finalScore: optionalString(data.finalScore, '决赛比分', 20),
    rosterSnapshot,
    updatedAt: now
  }

  const requestedId = optionalId(data.honorId, 'honorId')
  const existing = requestedId
    ? await findById(context.db, COLLECTION, requestedId)
    : (await findByTournament(context.db, tournamentId))[0] || null
  if (requestedId && (!existing || existing.tournamentId !== tournamentId)) {
    throw new ApiError('NOT_FOUND', '冠军记录不存在')
  }

  if (existing) {
    await context.db.collection(COLLECTION).doc(existing._id).update({ $set: values })
    await audit(context.db, context, 'saveHonor', 'honor', existing._id, Object.keys(values), {
      tournamentId,
      championTeamId,
      finalScore: values.finalScore
    })
    return mapHonor(await findById(context.db, COLLECTION, existing._id))
  }

  const document = { ...values, schemaVersion: 1, createdAt: now }
  const result = await context.db.collection(COLLECTION).add(document)
  const id = result.id || result._id
  await audit(context.db, context, 'saveHonor', 'honor', id, Object.keys(document), {
    tournamentId,
    championTeamId,
    finalScore: values.finalScore
  })
  return mapHonor(await findById(context.db, COLLECTION, id))
}

async function deleteHonor(data, context) {
  const honorId = requiredString(data.honorId, 'honorId', 128)
  const existing = await findById(context.db, COLLECTION, honorId)
  if (!existing) throw new ApiError('NOT_FOUND', '冠军记录不存在')
  await context.db.collection(COLLECTION).doc(honorId).remove()
  await audit(context.db, context, 'deleteHonor', 'honor', honorId, ['honor'], {
    tournamentId: existing.tournamentId,
    championTeamName: existing.championTeamName
  })
  return { id: honorId, deleted: true }
}

module.exports = { deleteHonor, listHonors, saveHonor }
