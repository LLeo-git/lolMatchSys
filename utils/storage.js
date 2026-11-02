/**
 * 本地 Storage 封装（全部 key 集中在这里，避免散落）
 */
const KEYS = {
  incenseProgress: 'incense_progress_v1',
  incensePhotoCache: 'incense_photo_cache_v1',
  pendingIncense: 'pending_incense_v1',
  fortuneCache: 'fortune_cache_v1',
  fortuneLast: 'fortune_last_v1',
  divinationLast: 'divination_last_v1',
  uiPrefs: 'ui_prefs_v1',
  tabLast: 'tab_last_v1',
  openid: 'openid_v1'
}

function get(key, fallback) {
  try {
    const value = wx.getStorageSync(key)
    return value === '' || value === undefined || value === null ? fallback : value
  } catch (err) {
    console.warn('[storage] get failed', key, err)
    return fallback
  }
}

function set(key, value) {
  try {
    wx.setStorageSync(key, value)
    return true
  } catch (err) {
    console.warn('[storage] set failed', key, err)
    return false
  }
}

function remove(key) {
  try {
    wx.removeStorageSync(key)
  } catch (err) {
    console.warn('[storage] remove failed', key, err)
  }
}

function getPrefs() {
  return get(KEYS.uiPrefs, {
    soundOn: true,
    reduceMotion: false,
    shakeSensitivity: 'normal'
  })
}

function patchPrefs(patch) {
  const next = Object.assign({}, getPrefs(), patch || {})
  set(KEYS.uiPrefs, next)
  return next
}

// 上报失败队列（最多保留 20 条）
function pushPendingOffering(item) {
  const list = get(KEYS.pendingIncense, [])
  list.push(item)
  set(KEYS.pendingIncense, list.slice(-20))
}

function takePendingOfferings() {
  const list = get(KEYS.pendingIncense, [])
  set(KEYS.pendingIncense, [])
  return list
}

module.exports = {
  KEYS,
  get,
  set,
  remove,
  getPrefs,
  patchPrefs,
  pushPendingOffering,
  takePendingOfferings
}
