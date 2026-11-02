/**
 * 每日运程：抽签只认云端结果，失败不出签（避免产生无法入库的「幽灵签」）
 */
const config = require('../config/index')
const cloud = require('./cloud')
const auth = require('./auth')
const storage = require('../utils/storage')
const dateUtil = require('../utils/date')
const fortuneConst = require('../constants/fortune')

function cachedToday() {
  const cache = storage.get(storage.KEYS.fortuneCache, null)
  if (!cache || cache.dateKey !== dateUtil.todayKey()) {
    return null
  }
  return cache
}

function setCache(payload) {
  if (!payload || !payload.slip) {
    return
  }
  storage.set(storage.KEYS.fortuneCache, {
    dateKey: payload.dateKey || dateUtil.todayKey(),
    slipId: payload.slip._id || payload.slip.slipId,
    level: payload.slip.level,
    slip: payload.slip,
    savedAt: Date.now()
  })
}

function getState() {
  return auth.ensureLogin().then(() =>
    cloud.call(config.functions.todayState).then((data) => {
      if (data && data.draw && data.draw.slip) {
        setCache({ dateKey: data.today, slip: data.draw.slip })
      }
      return data
    })
  )
}

function draw() {
  return auth.ensureLogin().then(() =>
    cloud.call(config.functions.drawFortune, {}).then((data) => {
      const payload = data || {}
      if (payload.slip) {
        setCache({ dateKey: payload.dateKey, slip: payload.slip })
      }
      return payload
    })
  )
}

function decorateSlip(slip) {
  const levelMeta = fortuneConst.LEVEL_MAP[slip.level] || fortuneConst.LEVEL_MAP.zhong
  return Object.assign({}, slip, {
    levelName: levelMeta.name,
    levelColor: levelMeta.color,
    levelTone: levelMeta.tone,
    levelSummary: levelMeta.summary,
    noText: `第 ${slip.no < 10 ? '0' : ''}${slip.no} 签`
  })
}

module.exports = {
  cachedToday,
  setCache,
  getState,
  draw,
  decorateSlip
}
