const crypto = require('node:crypto')
const {
  ApiError,
  audit,
  findById,
  optionalGet,
  registrationId,
  rollbackTransaction,
  toIso
} = require('./shared')
const { POSITIONS } = require('./profile')
const { safeAdvanceStage } = require('./stage-progression')

function emptyCounts() {
  return Object.fromEntries(POSITIONS.map((position) => [position, 0]))
}

function assertRegistrationOpen(tournament, now = Date.now()) {
  const withinWindow = (!tournament.registrationStartAt || now >= tournament.registrationStartAt)
    && (!tournament.registrationEndAt || now <= tournament.registrationEndAt)
  if (!['registration', 'signup', 'teaming'].includes(tournament.stage) || !tournament.registrationEnabled || !withinWindow) {
    throw new ApiError('REGISTRATION_CLOSED', '当前赛事未开放报名')
  }
}

function mapRegistration(document) {
  if (!document) return null
  return {
    id: document._id,
    tournamentId: document.tournamentId,
    position: document.position,
    willingSubstitute: document.willingSubstitute,
    status: document.status,
    receiptNo: document.receiptNo,
    profile: document.profileSnapshot,
    submittedAt: toIso(document.submittedAt),
    withdrawnAt: toIso(document.withdrawnAt),
    createdAt: toIso(document.createdAt),
    updatedAt: toIso(document.updatedAt)
  }
}

function receiptNumber() {
  return `R${Date.now().toString(36).toUpperCase()}${crypto.randomBytes(3).toString('hex').toUpperCase()}`
}

async function getMyRegistration(data, context) {
  const id = registrationId(data.tournamentId, context.playerId)
  return mapRegistration(await findById(context.db, 'esports_registrations', id))
}

async function submitRegistration(data, context) {
  const tournamentId = data.tournamentId
  if (typeof tournamentId !== 'string' || !tournamentId) {
    throw new ApiError('VALIDATION_ERROR', 'tournamentId 不能为空')
  }
  if (!POSITIONS.includes(data.position)) {
    throw new ApiError('VALIDATION_ERROR', '报名位置无效')
  }
  if (typeof data.willingSubstitute !== 'boolean') {
    throw new ApiError('VALIDATION_ERROR', '替补意愿无效')
  }
  const now = Date.now()
  const id = registrationId(tournamentId, context.playerId)
  const transaction = await context.db.startTransaction()
  let completedRegistration = null
  try {
    const tournament = await optionalGet(transaction.collection('esports_tournaments').doc(tournamentId))
    if (!tournament || tournament.visibility !== 'visible') {
      throw new ApiError('NOT_FOUND', '赛事不存在或尚未公开')
    }
    const player = await optionalGet(transaction.collection('esports_players').doc(context.playerId))
    if (!player || player.loggedOutAt) throw new ApiError('UNAUTHENTICATED', '请先登录')
    if (!player.gameIdKey || !player.primaryPosition) {
      throw new ApiError('VALIDATION_ERROR', '请先绑定游戏 ID 并设置主位置')
    }
    const registrationRef = transaction.collection('esports_registrations').doc(id)
    const existing = await optionalGet(registrationRef)
    if (existing && existing.status === 'active') {
      completedRegistration = existing
      await rollbackTransaction(transaction, 'duplicate-active-registration')
    } else {
      assertRegistrationOpen(tournament, now)
      const counterRef = transaction.collection('esports_registration_counters').doc(tournamentId)
      const counter = await optionalGet(counterRef)
      const counts = { ...emptyCounts(), ...(counter ? counter.positionCounts : {}) }
      const limit = tournament.slots && tournament.slots[data.position]
      if (!Number.isInteger(limit) || limit <= 0 || counts[data.position] >= limit) {
        throw new ApiError('POSITION_FULL', '该位置名额已满')
      }
      counts[data.position] += 1
      const profileSnapshot = {
        nickname: player.nickname,
        gameName: player.gameName,
        gameTag: player.gameTag,
        displayGameId: player.displayGameId,
        gameIdKey: player.gameIdKey,
        primaryPosition: player.primaryPosition,
        secondaryPosition: player.secondaryPosition,
        currentRank: player.currentRank,
        currentRankLabel: player.currentRankLabel
      }
      const values = {
        tournamentId,
        playerId: context.playerId,
        profileSnapshot,
        gameIdKey: player.gameIdKey,
        position: data.position,
        willingSubstitute: data.willingSubstitute,
        status: 'active',
        receiptNo: receiptNumber(),
        withdrawReason: '',
        withdrawnBy: null,
        withdrawnAt: null,
        submittedAt: now,
        updatedAt: now
      }
      if (existing) {
        await registrationRef.update(values)
      } else {
        await registrationRef.create({
          ...values,
          schemaVersion: 1,
          createdAt: now
        })
      }
      if (counter) {
        await counterRef.update({ positionCounts: counts, version: (counter.version || 0) + 1, updatedAt: now })
      } else {
        await counterRef.create({
          tournamentId,
          positionCounts: counts,
          version: 1,
          schemaVersion: 1,
          createdAt: now,
          updatedAt: now
        })
      }
      await transaction.commit()
      completedRegistration = await findById(context.db, 'esports_registrations', id)
    }
  } catch (error) {
    if (!completedRegistration) await rollbackTransaction(transaction, error.message)
    throw error
  }
  await audit(context.db, context, 'submitRegistration', 'registration', id, ['status', 'position', 'positionCounts'])
  await safeAdvanceStage(context, tournamentId)
  return mapRegistration(completedRegistration)
}

async function withdrawMyRegistration(data, context) {
  const tournamentId = data.tournamentId
  const id = registrationId(tournamentId, context.playerId)
  const now = Date.now()
  const transaction = await context.db.startTransaction()
  let withdrawn = null
  try {
    const tournament = await optionalGet(transaction.collection('esports_tournaments').doc(tournamentId))
    if (!tournament) throw new ApiError('NOT_FOUND', '赛事不存在')
    const registrationRef = transaction.collection('esports_registrations').doc(id)
    const registration = await optionalGet(registrationRef)
    if (!registration || registration.playerId !== context.playerId) {
      throw new ApiError('NOT_FOUND', '报名记录不存在')
    }
    if (registration.status === 'withdrawn') {
      withdrawn = registration
      await rollbackTransaction(transaction, 'duplicate-withdraw')
    } else {
      assertRegistrationOpen(tournament, now)
      const counterRef = transaction.collection('esports_registration_counters').doc(tournamentId)
      const counter = await optionalGet(counterRef)
      if (counter) {
        const positionCounts = { ...emptyCounts(), ...counter.positionCounts }
        positionCounts[registration.position] = Math.max(0, positionCounts[registration.position] - 1)
        await counterRef.update({ positionCounts, version: (counter.version || 0) + 1, updatedAt: now })
      }
      await registrationRef.update({
        status: 'withdrawn',
        withdrawReason: '',
        withdrawnBy: `player:${context.playerId}`,
        withdrawnAt: now,
        updatedAt: now
      })
      await transaction.commit()
      withdrawn = await findById(context.db, 'esports_registrations', id)
    }
  } catch (error) {
    if (!withdrawn) await rollbackTransaction(transaction, error.message)
    throw error
  }
  await audit(context.db, context, 'withdrawMyRegistration', 'registration', id, ['status', 'positionCounts'])
  return mapRegistration(withdrawn)
}

async function listMyRegistrations(data, context) {
  const result = await context.db.collection('esports_registrations')
    .where({ playerId: context.playerId })
    .orderBy('updatedAt', 'desc')
    .limit(50)
    .get()
  const items = await Promise.all(result.data.map(async (document) => {
    const tournament = await findById(context.db, 'esports_tournaments', document.tournamentId)
    return {
      ...mapRegistration(document),
      tournamentName: tournament ? tournament.name : '赛事不存在',
      tournamentStage: tournament ? tournament.stage : null
    }
  }))
  return { items, nextOffset: null }
}

module.exports = {
  assertRegistrationOpen,
  emptyCounts,
  getMyRegistration,
  listMyRegistrations,
  mapRegistration,
  submitRegistration,
  withdrawMyRegistration
}
