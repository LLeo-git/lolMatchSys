class ApiError extends Error {
  constructor(code, message) {
    super(message)
    this.code = code
  }
}

function toIso(value) {
  return Number.isSafeInteger(value) ? new Date(value).toISOString() : null
}

// 头像只有在内容安全审核通过后才对外展示；历史数据没有 avatarReview 字段，视为已通过。
function visibleAvatarFileId(player) {
  if (!player || typeof player !== 'object') return ''
  const review = player.avatarReview
  if (review && review !== 'pass') return ''
  return player.avatarFileId || ''
}

module.exports = { ApiError, toIso, visibleAvatarFileId }
