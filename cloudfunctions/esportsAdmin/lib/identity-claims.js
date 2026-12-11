const {
  ApiError,
  audit,
  findById,
  optionalString,
  pagination,
  requiredString,
  rollbackTransaction,
  toIso
} = require('./shared')
const { gameIdentityId, mapPlayer } = require('./players')

async function duplicateTournaments(db, collection, firstPlayerId, secondPlayerId, field) {
  const result = await db.collection(collection).where({ playerId: db.command.in([firstPlayerId, secondPlayerId]) }).limit(1000).get()
  const first = new Set(result.data.filter((item) => item.playerId === firstPlayerId).map((item) => item[field]).filter(Boolean))
  return [...new Set(result.data.filter((item) => item.playerId === secondPlayerId).map((item) => item[field]).filter((value) => first.has(value)))]
}

async function claimConflicts(db, claim, claimant) {
  const [registrationTournamentIds, teamTournamentIds, auctionSessionIds] = await Promise.all([
    duplicateTournaments(db, 'esports_registrations', claim.managedPlayerId, claimant._id, 'tournamentId'),
    duplicateTournaments(db, 'esports_team_members', claim.managedPlayerId, claimant._id, 'tournamentId'),
    duplicateTournaments(db, 'auction_players', claim.managedPlayerId, claimant._id, 'sessionId')
  ])
  return {
    existingGameId: claimant.gameIdKey || null,
    registrationTournamentIds,
    teamTournamentIds,
    auctionSessionIds
  }
}

function hasConflicts(conflicts, requestedGameIdKey) {
  return Boolean((conflicts.existingGameId && conflicts.existingGameId !== requestedGameIdKey)
    || conflicts.registrationTournamentIds.length
    || conflicts.teamTournamentIds.length
    || conflicts.auctionSessionIds.length)
}

async function mapClaim(db, claim) {
  const [managed, claimant] = await Promise.all([
    findById(db, 'esports_players', claim.managedPlayerId),
    findById(db, 'esports_players', claim.claimantPlayerId)
  ])
  return {
    id: claim._id,
    displayGameId: claim.displayGameId,
    gameIdKey: claim.gameIdKey,
    managedPlayer: managed ? mapPlayer(managed) : null,
    claimantPlayer: claimant ? mapPlayer(claimant) : null,
    counts: claim.counts || {},
    conflictSummary: claim.conflictSummary || {},
    status: claim.status,
    requestReason: claim.requestReason || '',
    reviewReason: claim.reviewReason || '',
    reviewedAt: toIso(claim.reviewedAt),
    version: claim.version || 1,
    createdAt: toIso(claim.createdAt),
    updatedAt: toIso(claim.updatedAt)
  }
}

async function listIdentityClaims(data, context) {
  const status = data.status || 'pending'
  if (!['pending', 'approved', 'rejected', 'all'].includes(status)) {
    throw new ApiError('VALIDATION_ERROR', '认领状态无效')
  }
  const { offset, limit } = pagination(data)
  const filter = status === 'all' ? {} : { status }
  const result = await context.db.collection('esports_identity_claims')
    .where(filter).orderBy('createdAt', 'desc').skip(offset).limit(limit).get()
  return {
    items: await Promise.all(result.data.map((claim) => mapClaim(context.db, claim))),
    nextOffset: result.data.length === limit ? offset + limit : null
  }
}

async function movePlayerDocuments(transaction, collection, documents, claimantPlayerId, fields) {
  for (const document of documents) {
    const values = Object.fromEntries(fields.map((field) => [field, claimantPlayerId]))
    await transaction.collection(collection).doc(document._id).update({ $set: values })
  }
}

async function mergeManagedIdentity(transaction, claim, identity, managed, claimant, now) {
  const conflicts = await claimConflicts(transaction, claim, claimant)
  if (hasConflicts(conflicts, claim.gameIdKey)) {
    throw new ApiError('IDENTITY_CONFLICT', '双方存在重复报名、阵容、拍卖记录或已绑定的其他游戏 ID，请先人工处理')
  }
  const [registrations, teamMembers, inviterInvitations, inviteeInvitations, participants, teams, auctionPlayers, valueLedger] = await Promise.all([
    transaction.collection('esports_registrations').where({ playerId: managed._id }).limit(1000).get(),
    transaction.collection('esports_team_members').where({ playerId: managed._id }).limit(1000).get(),
    transaction.collection('esports_team_invitations').where({ inviterPlayerId: managed._id }).limit(1000).get(),
    transaction.collection('esports_team_invitations').where({ inviteePlayerId: managed._id }).limit(1000).get(),
    transaction.collection('esports_game_participants').where({ playerId: managed._id }).limit(1000).get(),
    transaction.collection('esports_teams').where({ captainPlayerId: managed._id }).limit(1000).get(),
    transaction.collection('auction_players').where({ playerId: managed._id }).limit(1000).get(),
    transaction.collection('auction_value_ledger').where({ playerId: managed._id }).limit(1000).get()
  ])
  await movePlayerDocuments(transaction, 'esports_registrations', registrations.data, claimant._id, ['playerId'])
  await movePlayerDocuments(transaction, 'esports_team_members', teamMembers.data, claimant._id, ['playerId'])
  await movePlayerDocuments(transaction, 'esports_game_participants', participants.data, claimant._id, ['playerId'])
  await movePlayerDocuments(transaction, 'auction_players', auctionPlayers.data, claimant._id, ['playerId'])
  await movePlayerDocuments(transaction, 'auction_value_ledger', valueLedger.data, claimant._id, ['playerId'])
  const invitations = new Map([...inviterInvitations.data, ...inviteeInvitations.data].map((item) => [item._id, item]))
  for (const invitation of invitations.values()) {
    const values = {}
    if (invitation.inviterPlayerId === managed._id) values.inviterPlayerId = claimant._id
    if (invitation.inviteePlayerId === managed._id) values.inviteePlayerId = claimant._id
    if (Object.keys(values).length) {
      await transaction.collection('esports_team_invitations').doc(invitation._id).update({ $set: values })
    }
  }
  for (const team of teams.data) {
    await transaction.collection('esports_teams').doc(team._id).update({ $set: { captainPlayerId: claimant._id } })
  }
  await transaction.collection('esports_game_identities').doc(identity._id).update({
    $set: { playerId: claimant._id, updatedAt: now }
  })
  await transaction.collection('esports_players').doc(claimant._id).update({
    $set: {
      gameName: managed.gameName,
      gameTag: managed.gameTag,
      displayGameId: managed.displayGameId,
      gameIdKey: managed.gameIdKey,
      updatedAt: now
    }
  })
  await transaction.collection('esports_players').doc(managed._id).update({
    $set: {
      gameIdKey: null,
      profileSource: 'merged',
      mergedIntoPlayerId: claimant._id,
      mergedAt: now,
      updatedAt: now
    }
  })
}

async function reviewIdentityClaim(data, context) {
  const claimId = requiredString(data.claimId, 'claimId', 128)
  const decision = data.decision
  if (!['approved', 'rejected'].includes(decision)) throw new ApiError('VALIDATION_ERROR', '审核决定无效')
  const reason = optionalString(data.reason, '审核说明', 200)
  const now = Date.now()
  const transaction = await context.db.startTransaction()
  try {
    const claim = await findById(transaction, 'esports_identity_claims', claimId)
    if (!claim) throw new ApiError('NOT_FOUND', '认领申请不存在')
    if (claim.status !== 'pending') {
      await rollbackTransaction(transaction, 'duplicate-identity-review')
      return { claim: await mapClaim(context.db, claim), duplicate: true }
    }
    if (decision === 'approved') {
      const [managed, claimant, identity] = await Promise.all([
        findById(transaction, 'esports_players', claim.managedPlayerId),
        findById(transaction, 'esports_players', claim.claimantPlayerId),
        findById(transaction, 'esports_game_identities', gameIdentityId(claim.gameIdKey))
      ])
      if (!managed || managed.profileSource !== 'admin_created' || managed.mergedIntoPlayerId) {
        throw new ApiError('INVALID_STATE', '代建资料已失效或已合并')
      }
      if (!claimant || claimant.loggedOutAt || claimant.profileSource === 'admin_created') {
        throw new ApiError('INVALID_STATE', '申请账号当前不能接收该召唤师 ID')
      }
      if (!identity || identity.playerId !== managed._id) {
        throw new ApiError('INVALID_STATE', '召唤师 ID 绑定关系已变化，请重新申请')
      }
      await mergeManagedIdentity(transaction, claim, identity, managed, claimant, now)
    }
    await transaction.collection('esports_identity_claims').doc(claimId).update({
      $set: {
        status: decision,
        reviewReason: reason,
        reviewedByUid: context.uid,
        reviewedAt: now,
        version: (claim.version || 1) + 1,
        updatedAt: now
      }
    })
    await transaction.commit()
    await audit(context.db, context, 'reviewIdentityClaim', 'identityClaim', claimId, ['status', 'version', 'reviewReason'], {
      decision,
      displayGameId: claim.displayGameId,
      managedPlayerId: claim.managedPlayerId,
      claimantPlayerId: claim.claimantPlayerId
    })
    const updated = await findById(context.db, 'esports_identity_claims', claimId)
    return { claim: await mapClaim(context.db, updated), duplicate: false }
  } catch (error) {
    await rollbackTransaction(transaction, error.message)
    throw error
  }
}

module.exports = { listIdentityClaims, reviewIdentityClaim }
