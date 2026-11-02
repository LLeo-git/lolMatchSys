/**
 * divination：小六壬三宫起卦
 * - 时间起卦按 UTC+8 农历（子时换日、闰月归本月）
 * - 三数 / 随机起卦同样走服务端计算并落库
 * - 文案优先读 divination_texts，集合不可用时用 texts.json 内置同版兜底
 * - event.action === 'seed' 可把内置文案写入集合（幂等）
 */
const crypto = require('crypto')
const cloud = require('wx-server-sdk')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const _ = db.command

const TZ_OFFSET = 8 * 60 * 60 * 1000
const SEED_TOKEN = 'SEED_DIVINATION_TEXTS_2026'
const SHICHEN = ['子', '丑', '寅', '卯', '辰', '巳', '午', '未', '申', '酉', '戌', '亥']
const GONG_KEYS = ['daan', 'liulian', 'suxi', 'chikou', 'xiaoji', 'kongwang']

let Solar = null
let TEXT_SEED = []
try {
  // eslint-disable-next-line global-require
  Solar = require('lunar-javascript').Solar
} catch (err) {
  console.warn('[divination] lunar-javascript 未安装，时间起卦退回公历取数')
}
try {
  // eslint-disable-next-line global-require
  TEXT_SEED = require('./texts.json')
} catch (err) {
  console.warn('[divination] texts.json 缺失，仅返回卦象键')
}

function beijingParts(now) {
  const date = new Date(now + TZ_OFFSET)
  return {
    year: date.getUTCFullYear(),
    month: date.getUTCMonth() + 1,
    day: date.getUTCDate(),
    hour: date.getUTCHours(),
    minute: date.getUTCMinutes()
  }
}

function shichenOf(hour) {
  const h = ((hour % 24) + 24) % 24
  const index = Math.floor(((h + 1) % 24) / 2) + 1
  return {
    index,
    name: `${SHICHEN[index - 1]}时`,
    crossedDay: h === 23
  }
}

function lunarSnapshot(now) {
  const parts = beijingParts(now)
  const shichen = shichenOf(parts.hour)
  let month = parts.month
  let day = parts.day
  let isLeap = false
  let text = `公历 ${parts.month} 月 ${parts.day} 日 · ${shichen.name}`

  if (Solar) {
    try {
      const lunar = Solar.fromYmd(parts.year, parts.month, parts.day).getLunar()
      const rawMonth = lunar.getMonth()
      month = Math.abs(rawMonth)
      day = lunar.getDay()
      isLeap = rawMonth < 0
      text = `农历${isLeap ? '闰' : ''}${month}月${day}日 · ${shichen.name}`
    } catch (err) {
      console.warn('[divination] lunar convert failed', err && err.message)
    }
  }

  // 传统子时换日：23:00 起计入次日
  if (shichen.crossedDay) {
    day = day >= 30 ? 1 : day + 1
  }

  return {
    year: parts.year,
    month,
    day,
    isLeap,
    shichenIndex: shichen.index,
    shichenName: shichen.name,
    crossedDay: shichen.crossedDay,
    text
  }
}

function castGongs(n1, n2, n3) {
  const g1 = (((n1 - 1) % 6) + 6) % 6
  const g2 = (((g1 + n2 - 1) % 6) + 6) % 6
  const g3 = (((g2 + n3 - 1) % 6) + 6) % 6
  return [g1, g2, g3]
}

function normalizeNumbers(list) {
  if (!Array.isArray(list) || list.length !== 3) {
    return null
  }
  const numbers = list.map((item) => Number(item))
  const valid = numbers.every((item) => Number.isInteger(item) && item >= 1 && item <= 99)
  return valid ? numbers : null
}

async function loadTexts(keys) {
  try {
    const res = await db
      .collection('divination_texts')
      .where({ key: _.in(keys) })
      .get()
    if (res.data && res.data.length === keys.length) {
      return res.data
    }
  } catch (err) {
    console.warn('[divination] texts unavailable', err && err.errMsg)
  }
  return TEXT_SEED.filter((item) => keys.indexOf(item.key) >= 0)
}

async function seedTexts() {
  let added = 0
  let updated = 0
  for (let i = 0; i < TEXT_SEED.length; i += 1) {
    const item = TEXT_SEED[i]
    const exists = await db
      .collection('divination_texts')
      .where({ key: item.key })
      .limit(1)
      .get()
    if (exists.data.length) {
      await db.collection('divination_texts').doc(exists.data[0]._id).update({ data: item })
      updated += 1
    } else {
      await db.collection('divination_texts').add({ data: item })
      added += 1
    }
  }
  return { ok: true, data: { added, updated, total: TEXT_SEED.length } }
}

exports.main = async (event = {}) => {
  if (event.action === 'seed') {
    if (event.confirm !== SEED_TOKEN) {
      return { ok: false, code: 'FORBIDDEN', message: '缺少种子口令' }
    }
    try {
      return await seedTexts()
    } catch (err) {
      console.error('[divination] seed failed', err)
      return { ok: false, code: 'SEED_FAILED', message: '文案写入失败' }
    }
  }

  const { OPENID } = cloud.getWXContext()
  const now = Date.now()
  const lunar = lunarSnapshot(now)
  const method = event.method || 'time'

  if (method === 'preview') {
    return { ok: true, data: { lunar, serverTs: now } }
  }

  try {
    let numbers = null
    let seed = ''

    if (method === 'time') {
      numbers = [lunar.month, lunar.day, lunar.shichenIndex]
    } else if (method === 'number') {
      numbers = normalizeNumbers(event.numbers)
      if (!numbers) {
        return { ok: false, code: 'BAD_NUMBERS', message: '三数需为 1-99 的整数' }
      }
    } else if (method === 'random') {
      numbers = [
        crypto.randomInt(1, 7),
        crypto.randomInt(1, 7),
        crypto.randomInt(1, 7)
      ]
      seed = crypto.randomBytes(4).toString('hex')
    } else {
      return { ok: false, code: 'BAD_METHOD', message: '未知的取数方式' }
    }

    const indexes = castGongs(numbers[0], numbers[1], numbers[2])
    const keys = indexes.map((index) => GONG_KEYS[index])
    const question = String(event.question || '').slice(0, 30)

    const record = {
      _openid: OPENID,
      method,
      question,
      input:
        method === 'time'
          ? { lunar }
          : { numbers },
      gongs: keys,
      finalKey: keys[2],
      seed,
      createdAt: db.serverDate()
    }

    let recordId = ''
    try {
      const added = await db.collection('divination_records').add({ data: record })
      recordId = added._id
    } catch (err) {
      console.error('[divination] write record failed', err)
    }

    const texts = await loadTexts(keys)

    return {
      ok: true,
      data: {
        offline: false,
        method,
        recordId,
        numbers,
        gongs: keys,
        lunar,
        texts,
        question,
        seed,
        createdAt: now
      }
    }
  } catch (err) {
    console.error('[divination] failed', err)
    return { ok: false, code: 'DIVINATION_FAILED', message: '起卦未成，请稍后再试' }
  }
}
