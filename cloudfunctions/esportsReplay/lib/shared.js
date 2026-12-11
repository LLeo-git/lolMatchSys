const crypto = require('node:crypto')

class ApiError extends Error {
  constructor(code, message) {
    super(message)
    this.code = code
  }
}

function hashId(prefix, values) {
  return `${prefix}_${crypto.createHash('sha256').update(values.join(':')).digest('hex').slice(0, 32)}`
}

function requiredString(value, name, maxLength = 128) {
  if (typeof value !== 'string' || !value.trim()) throw new ApiError('VALIDATION_ERROR', `${name} 不能为空`)
  const result = value.trim()
  if (result.length > maxLength) throw new ApiError('VALIDATION_ERROR', `${name} 不能超过 ${maxLength} 个字符`)
  return result
}

function optionalString(value, name, maxLength = 200) {
  if (value === undefined || value === null || value === '') return ''
  return requiredString(value, name, maxLength)
}

function integerValue(value, name, min, max) {
  if (!Number.isInteger(value) || value < min || value > max) {
    throw new ApiError('VALIDATION_ERROR', `${name} 必须是 ${min} 到 ${max} 之间的整数`)
  }
  return value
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

async function rollbackTransaction(transaction, reason) {
  try {
    await transaction.rollback(reason)
  } catch (error) {
    console.warn(`[esportsReplay] transaction rollback failed: ${String(error.message || error).slice(0, 500)}`)
  }
}

function toIso(value) {
  return Number.isSafeInteger(value) ? new Date(value).toISOString() : null
}

function pagination(data) {
  const offset = integerValue(data.offset ?? 0, 'offset', 0, 1000000)
  const limit = integerValue(data.limit ?? 20, 'limit', 1, 100)
  return { offset, limit }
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

function isDuplicateKey(error) {
  return error.code === 'DUPLICATE_KEY' || error.code === 'ALREADY_EXISTS'
    || /E11000|duplicate key/i.test(String(error.message || ''))
}

module.exports = {
  ApiError,
  audit,
  findById,
  hashId,
  integerValue,
  isDuplicateKey,
  optionalString,
  pagination,
  requiredString,
  rollbackTransaction,
  toIso
}
