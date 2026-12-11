class ApiError extends Error {
  constructor(code, message) {
    super(message)
    this.code = code
  }
}

function toIso(value) {
  return Number.isSafeInteger(value) ? new Date(value).toISOString() : null
}

module.exports = { ApiError, toIso }
