// 首页「拍卖直播中」横幅：找一场正在进行的公开拍卖。
// 30 秒内存缓存 + 并发合并，避免每次切回首页都打一次云函数；失败时沿用上次结果。

const CACHE_MS = 30 * 1000
const LIVE_STATUSES = ['open_auction', 'dark_auction']

let cached = null
let cachedAt = 0
let inflight = null

// 优先当前赛事的场次；演示场次不上首页
function pickLiveSession(sessions, tournamentId) {
  const live = (Array.isArray(sessions) ? sessions : []).filter((item) => (
    item && !item.isDemo && LIVE_STATUSES.includes(item.status)
  ))
  if (!live.length) return null
  return (tournamentId && live.find((item) => item.tournamentId === tournamentId)) || live[0]
}

function fetchSessions() {
  // 懒加载 service，便于纯函数单测
  const auction = require('../services/auction')
  return auction.listSessions().then((result) => (result && result.items) || [])
}

function load(force) {
  if (!force && cached && Date.now() - cachedAt < CACHE_MS) return Promise.resolve(cached)
  if (inflight) return inflight
  inflight = fetchSessions()
    .then((items) => {
      cached = items
      cachedAt = Date.now()
      return items
    })
    .catch((error) => {
      console.warn('拍卖场次加载失败', error)
      return cached || []
    })
    .finally(() => { inflight = null })
  return inflight
}

function find(tournamentId, force) {
  return load(force).then((sessions) => pickLiveSession(sessions, tournamentId))
}

module.exports = { find, pickLiveSession, LIVE_STATUSES }
