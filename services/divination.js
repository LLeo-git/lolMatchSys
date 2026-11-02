/**
 * 算卦：服务端算农历与三宫（时间起卦必须联网），
 * 云端不可用时对「三数 / 随机」做本地兜底计算并标注离线解读。
 */
const config = require('../config/index')
const cloud = require('./cloud')
const auth = require('./auth')
const liuren = require('../constants/liuren')
const dateUtil = require('../utils/date')

function preview() {
  return auth
    .ensureLogin()
    .then(() => cloud.call(config.functions.divination, { method: 'preview' }))
    .catch(() => null)
}

function cast(payload) {
  return auth.ensureLogin().then(() => cloud.call(config.functions.divination, payload))
}

// 本地兜底：三数 / 随机
function castLocal(payload) {
  const method = payload.method
  let numbers = payload.numbers

  if (method === 'random' || !numbers || numbers.length !== 3) {
    numbers = [0, 0, 0].map(() => Math.floor(Math.random() * 6) + 1)
  }

  const gongs = liuren.castGongs(numbers[0], numbers[1], numbers[2])
  const shichen = dateUtil.shichenOf(dateUtil.hourNow())

  return {
    offline: true,
    method,
    recordId: '',
    numbers,
    gongs: gongs.map((idx) => liuren.gongAt(idx)),
    lunar: {
      month: 0,
      day: 0,
      isLeap: false,
      shichenIndex: shichen.index,
      shichenName: shichen.name,
      text: '离线取数'
    },
    texts: gongs.map((idx) => liuren.gongAt(idx)),
    createdAt: Date.now()
  }
}

function canFallback(payload) {
  const method = payload && payload.method
  return method === 'number' || method === 'random'
}

module.exports = {
  preview,
  cast,
  castLocal,
  canFallback
}
