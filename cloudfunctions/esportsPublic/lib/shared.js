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

// 选手 / 报名名单搜索：支持游戏名前缀（含“名字#编号”完整 ID）和昵称包含匹配。
// 返回归一化后的小写关键字；空串表示不搜索。只允许常见字符，避免把整段正则交给数据库。
const SEARCH_MAX_LENGTH = 24
function parseSearch(raw) {
  if (raw === undefined || raw === null || raw === '') return ''
  if (typeof raw !== 'string') throw new ApiError('VALIDATION_ERROR', '搜索内容无效')
  const keyword = raw.normalize('NFKC').trim().toLowerCase()
  if (!keyword) return ''
  if (keyword.length > SEARCH_MAX_LENGTH) throw new ApiError('VALIDATION_ERROR', `搜索内容不能超过 ${SEARCH_MAX_LENGTH} 个字`)
  if (/[\u0000-\u001f\u007f]/.test(keyword)) throw new ApiError('VALIDATION_ERROR', '搜索内容无效')
  return keyword
}

function escapeRegExp(text) {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

// 内存匹配：gameIdKey 前缀 或 昵称包含（均按 NFKC + 小写比较）
function matchesSearch(keyword, { gameIdKey, nickname }) {
  if (!keyword) return true
  const key = String(gameIdKey || '').toLowerCase()
  const name = String(nickname || '').normalize('NFKC').toLowerCase()
  return key.startsWith(keyword) || name.includes(keyword)
}

module.exports = { ApiError, toIso, visibleAvatarFileId, parseSearch, escapeRegExp, matchesSearch }
