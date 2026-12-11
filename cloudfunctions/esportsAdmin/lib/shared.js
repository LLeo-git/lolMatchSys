const crypto = require('node:crypto')

class ApiError extends Error {
  constructor(code, message) {
    super(message)
    this.code = code
  }
}

function requireObject(value, name = 'data') {
  if (!value || typeof value !== 'object' || Array.isArray(value)) {
    throw new ApiError('VALIDATION_ERROR', `${name} 必须是对象`)
  }
  return value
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

function optionalString(value, name, maxLength) {
  if (value === undefined || value === null || value === '') return ''
  return requiredString(value, name, maxLength)
}

function optionalId(value, name) {
  if (value === undefined || value === null || value === '') return null
  return requiredString(value, name, 128)
}

function booleanValue(value, name, fallback = false) {
  if (value === undefined) return fallback
  if (typeof value !== 'boolean') {
    throw new ApiError('VALIDATION_ERROR', `${name} 必须是布尔值`)
  }
  return value
}

function integerValue(value, name, min, max, fallback) {
  if (value === undefined || value === null || value === '') return fallback
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new ApiError('VALIDATION_ERROR', `${name} 必须是 ${min} 到 ${max} 之间的整数`)
  }
  return value
}

function timestampValue(value, name) {
  if (value === undefined || value === null || value === '') return null
  const result = typeof value === 'string' ? Date.parse(value) : value
  if (!Number.isSafeInteger(result) || result < 0) {
    throw new ApiError('VALIDATION_ERROR', `${name} 不是有效时间`)
  }
  return result
}

function toIso(value) {
  return Number.isSafeInteger(value) ? new Date(value).toISOString() : null
}

function first(result) {
  if (!result || !result.data) return null
  return Array.isArray(result.data) ? result.data[0] || null : result.data
}

async function findById(db, collection, id) {
  if (!id) return null
  try {
    return first(await db.collection(collection).doc(id).get())
  } catch (error) {
    if (error && (error.code === 'DOCUMENT_NOT_FOUND' || error.message === 'Document not found')) {
      return null
    }
    throw error
  }
}

async function rollbackTransaction(transaction, reason) {
  try {
    await transaction.rollback(reason)
  } catch (error) {
    const message = String(error.message || error).slice(0, 1000)
    console.warn(`[esportsAdmin] transaction rollback failed: ${message}`)
  }
}

function pagination(data) {
  const offset = integerValue(data.offset, 'offset', 0, 1000000, 0)
  const limit = integerValue(data.limit, 'limit', 1, 100, 20)
  return { offset, limit }
}

function deterministicId(prefix, uid, clientActionId) {
  if (!clientActionId) return null
  const key = requiredString(clientActionId, 'clientActionId', 128)
  const hash = crypto.createHash('sha256').update(`${uid}:${key}`).digest('hex').slice(0, 32)
  return `${prefix}_${hash}`
}

async function audit(db, context, action, targetType, targetId, changedFields, safeDiff) {
  await db.collection('esports_audit_logs').add({
    actorType: 'admin',
    actorId: context.uid,
    action,
    targetType,
    targetId,
    changedFields,
    ...(safeDiff === undefined ? {} : { safeDiff }),
    requestId: context.requestId,
    schemaVersion: 1,
    createdAt: Date.now(),
    updatedAt: Date.now()
  })
}

module.exports = {
  ApiError,
  audit,
  booleanValue,
  deterministicId,
  findById,
  first,
  integerValue,
  optionalId,
  optionalString,
  pagination,
  requireObject,
  requiredString,
  rollbackTransaction,
  timestampValue,
  toIso
}
