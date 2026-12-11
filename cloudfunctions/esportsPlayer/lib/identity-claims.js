const crypto = require('node:crypto')
const { ApiError, audit, findById, gameIdentityId, requiredString, rollbackTransaction } = require('./shared')
const { normalizeGameId } = require('./profile')

function claimIdFor(gameIdKey, claimantPlayerId) {
  return `claim_${crypto.createHash('sha256').update(`${gameIdKey}:${claimantPlayerId}`).digest('hex').slice(0, 32)}`
}

async function duplicateTournaments(db, collection, firstPlayerId, secondPlayerId, field) {
  const result = await db.collection(collection).where({ playerId: db.command.in([firstPlayerId, secondPlayerId]) }).limit(1000).get()
  const first = new Set(result.data.filter((item) => item.playerId === firstPlayerId).map((item) => item[field]).filter(Boolean))
  return [...new Set(result.data.filter((item) => item.playerId === secondPlayerId).map((item) => item[field]).filter((value) => first.has(value)))]
}

async function claimConflicts(db, managedPlayerId, claimant) {
  const [registrations, teamMembers, auctionPlayers] = await Promise.all([
    duplicateTournaments(db, 'esports_registrations', managedPlayerId, claimant._id, 'tournamentId'),
    duplicateTournaments(db, 'esports_team_members', managedPlayerId, claimant._id, 'tournamentId'),
    duplicateTournaments(db, 'auction_players', managedPlayerId, claimant._id, 'sessionId')
  ])
  return {
    existingGameId: claimant.gameIdKey || null,
    registrationTournamentIds: registrations,
    teamTournamentIds: teamMembers,
    auctionSessionIds: auctionPlayers
  }
}

function hasConflicts(conflicts, requestedGameIdKey) {
  return Boolean((conflicts.existingGameId && conflicts.existingGameId !== requestedGameIdKey)
    || conflicts.registrationTournamentIds.length
    || conflicts.teamTournamentIds.length
    || conflicts.auctionSessionIds.length)
}

async function buildClaimPreview(db, gameIdKey, claimantPlayerId) {
  const identity = await findById(db, 'esports_game_identities', gameIdentityId(gameIdKey))
  if (!identity) return { type: 'none' }
  if (identity.playerId === claimantPlayerId) return { type: 'self' }
  const managed = await findById(db, 'esports_players', identity.playerId)
  if (!managed || managed.profileSource !== 'admin_created') return { type: 'occupied' }
  const claimant = await findById(db, 'esports_players', claimantPlayerId)
  if (!claimant || claimant.loggedOutAt || claimant.profileSource === 'admin_created') return { type: 'occupied' }
  const [registrations, gameParticipants, teamMembers, auctionPlayers] = await Promise.all([
    db.collection('esports_registrations').where({ playerId: managed._id }).count(),
    db.collection('esports_game_participants').where({ playerId: managed._id }).count(),
    db.collection('esports_team_members').where({ playerId: managed._id }).count(),
    db.collection('auction_players').where({ playerId: managed._id }).count()
  ])
  const conflicts = await claimConflicts(db, managed._id, claimant)
  return {
    type: 'managed',
    managedProfile: { id: managed._id, nickname: managed.nickname || '代建用户', gameId: identity.displayGameId },
    counts: {
      registrations: registrations.total,
      gameParticipants: gameParticipants.total,
      teamMembers: teamMembers.total,
      auctionPlayers: auctionPlayers.total
    },
    conflicts
  }
}

async function previewGameIdentityClaim(data, context) {
  const game = normalizeGameId(data.gameId)
  if (!game.gameIdKey) throw new ApiError('VALIDATION_ERROR', '请输入完整游戏 ID')
  const result = await buildClaimPreview(context.db, game.gameIdKey, context.playerId)
  if (result.type !== 'managed') return result
  return {
    ...result,
    hasMatchData: Object.values(result.counts).some((count) => count > 0),
    canRequest: !hasConflicts(result.conflicts, game.gameIdKey)
  }
}

async function requestGameIdentityClaim(data, context) {
  const game = normalizeGameId(data.gameId)
  if (!game.gameIdKey) throw new ApiError('VALIDATION_ERROR', '请输入完整游戏 ID')
  const reason = typeof data.reason === 'string' ? data.reason.trim().slice(0, 200) : ''
  const claimId = claimIdFor(game.gameIdKey, context.playerId)
  const now = Date.now()
  const transaction = await context.db.startTransaction()
  try {
    const preview = await buildClaimPreview(transaction, game.gameIdKey, context.playerId)
    if (preview.type === 'self') {
      await rollbackTransaction(transaction, 'duplicate-self-claim')
      return { claimId: null, status: 'self', duplicate: true }
    }
    if (preview.type !== 'managed') throw new ApiError('IDENTITY_CLAIM_UNAVAILABLE', '该召唤师 ID 当前不能申请认领')
    if (hasConflicts(preview.conflicts, game.gameIdKey)) {
      throw new ApiError('IDENTITY_CONFLICT', '当前账号与代建资料存在重复报名、阵容或拍卖记录，请联系管理员处理')
    }
    const ref = transaction.collection('esports_identity_claims').doc(claimId)
    const existing = await findById(transaction, 'esports_identity_claims', claimId)
    if (existing && ['pending', 'approved'].includes(existing.status)) {
      await rollbackTransaction(transaction, 'duplicate-identity-claim')
      return { claimId, status: existing.status, duplicate: true }
    }
    const values = {
      gameIdKey: game.gameIdKey,
      displayGameId: game.displayGameId,
      managedPlayerId: preview.managedProfile.id,
      claimantPlayerId: context.playerId,
      counts: preview.counts,
      conflictSummary: preview.conflicts,
      status: 'pending',
      requestReason: reason,
      reviewReason: '',
      reviewedByUid: null,
      reviewedAt: null,
      version: (existing?.version || 0) + 1,
      createdAt: now,
      updatedAt: now,
      schemaVersion: 1
    }
    if (existing) await ref.update({ $set: values })
    else await ref.create({ _id: claimId, ...values })
    await transaction.commit()
    await audit(context.db, context, 'requestGameIdentityClaim', 'identityClaim', claimId, ['status', 'version'])
    return { claimId, status: 'pending', duplicate: false }
  } catch (error) {
    await rollbackTransaction(transaction, error.message)
    throw error
  }
}

module.exports = { previewGameIdentityClaim, requestGameIdentityClaim }
