const { getPlayerDetail } = require('./public')
const { positionLabel } = require('../utils/options')
const view = require('../utils/player-view')

// 拍卖过程中会反复点开同一个选手，抽屉内做一层模块级缓存：
// 同一选手 5 分钟内只请求一次，关闭再开是秒开，也方便预取下一位拍品。
const TTL = 5 * 60 * 1000
const cache = new Map()

function buildSheet(result) {
  const profile = result.profile || {}
  const performance = view.buildPerformance(result.stats || {})
  const pool = view.buildPool(result.championPool)
  const primaryLabel = positionLabel(result.primaryPosition)
  const radarView = view.buildRadarView(result.radar, primaryLabel)
  const rows = (result.items || []).map(view.mapAppearance)
  return {
    profile,
    avatarUrl: profile.avatarUrl || '',
    avatarText: (profile.nickname || '选').trim().charAt(0) || '选',
    primaryPositionLabel: primaryLabel,
    primaryPositionIcon: view.positionIcon(result.primaryPosition),
    tournamentCount: result.tournamentCount || 0,
    summary: performance.summary,
    segments: performance.segments,
    grid: performance.grid,
    radarDims: radarView ? radarView.dims : [],
    radarNote: radarView ? radarView.note : null,
    radarCaption: radarView ? radarView.caption : '',
    radarImage: radarView ? view.buildRadarImage(radarView.dims) : '',
    pool: pool.pool,
    poolCaption: pool.caption,
    rows,
    total: result.total || rows.length,
    nextOffset: result.nextOffset === undefined ? null : result.nextOffset
  }
}

function fetchPlayerSheet(playerId, limit = 10) {
  if (!playerId) return Promise.reject(new Error('缺少选手参数'))
  const key = `${playerId}:${limit}`
  const hit = cache.get(key)
  if (hit && Date.now() - hit.at < TTL) return hit.promise
  const promise = getPlayerDetail({ playerId, limit }).then(buildSheet)
  cache.set(key, { promise, at: Date.now() })
  // 失败不缓存：下次点开还能重试
  promise.catch(() => {
    const current = cache.get(key)
    if (current && current.promise === promise) cache.delete(key)
  })
  return promise
}

// 预取：拍卖页在拍品切换时调用，失败静默（真正点开时会再请求一次）
function prefetchPlayerSheet(playerId, limit = 10) {
  if (!playerId) return
  fetchPlayerSheet(playerId, limit).catch(() => {})
}

function clearPlayerSheetCache() {
  cache.clear()
}

module.exports = { fetchPlayerSheet, prefetchPlayerSheet, clearPlayerSheetCache }
