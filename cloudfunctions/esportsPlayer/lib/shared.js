const crypto = require('node:crypto')

class ApiError extends Error {
  constructor(code, message) {
    super(message)
    this.code = code
  }
}

function first(result) {
  if (!result || !result.data) return null
  return Array.isArray(result.data) ? result.data[0] || null : result.data
}

function isNotFound(error) {
  return error && (error.code === 'DOCUMENT_NOT_FOUND' || error.message === 'Document not found')
}

async function findById(db, collection, id) {
  if (!id) return null
  try {
    return first(await db.collection(collection).doc(id).get())
  } catch (error) {
    if (isNotFound(error)) return null
    throw error
  }
}

async function optionalGet(reference) {
  try {
    return first(await reference.get())
  } catch (error) {
    if (isNotFound(error)) return null
    throw error
  }
}

async function rollbackTransaction(transaction, reason) {
  try {
    await transaction.rollback(reason)
  } catch (error) {
    const message = String(error.message || error).slice(0, 1000)
    console.warn(`[esportsPlayer] transaction rollback failed: ${message}`)
  }
}

function requiredString(value, name, maxLength) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new ApiError('VALIDATION_ERROR', `${name} 不能为空`)
  }
  const result = value.trim()
  if (result.length > maxLength) {
    throw new ApiError('VALIDATION_ERROR', `${name} 不能超过 ${maxLength} 个字符`)
  }
  return result
}

function toIso(value) {
  return Number.isSafeInteger(value) ? new Date(value).toISOString() : null
}

function playerIdForOpenid(openid) {
  return `player_${crypto.createHash('sha256').update(openid).digest('hex').slice(0, 32)}`
}

function gameIdentityId(gameIdKey) {
  return `gid_${crypto.createHash('sha256').update(gameIdKey).digest('hex').slice(0, 32)}`
}

function registrationId(tournamentId, playerId) {
  return `reg_${crypto.createHash('sha256').update(`${tournamentId}:${playerId}`).digest('hex').slice(0, 32)}`
}

async function audit(db, context, action, targetType, targetId, changedFields) {
  await db.collection('esports_audit_logs').add({
    actorType: 'player',
    actorId: context.playerId,
    action,
    targetType,
    targetId,
    changedFields,
    requestId: context.requestId,
    schemaVersion: 1,
    createdAt: Date.now(),
    updatedAt: Date.now()
  })
}

module.exports = {
  ApiError,
  audit,
  findById,
  first,
  gameIdentityId,
  isNotFound,
  optionalGet,
  playerIdForOpenid,
  registrationId,
  requiredString,
  rollbackTransaction,
  toIso
}
