/**
 * drawFortune：每日一签（每人每日唯一，幂等）
 * - 先查后写，唯一索引冲突时回查首条
 * - 签文库为空时使用内置 100 条兜底，并在抽签记录里留快照
 * - event.action === 'seed' 可把内置签文写入 fortune_slips（幂等）
 */
const crypto = require('crypto')
const cloud = require('wx-server-sdk')
const { SLIPS } = require('./slips')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()

const TZ_OFFSET = 8 * 60 * 60 * 1000
const SEED_TOKEN = 'SEED_FORTUNE_SLIPS_2026'

const LEVELS = [
  { key: 'shangshang', weight: 8 },
  { key: 'shang', weight: 22 },
  { key: 'zhong', weight: 40 },
  { key: 'xia', weight: 22 },
  { key: 'xiaxia', weight: 8 }
]

function todayKey() {
  return new Date(Date.now() + TZ_OFFSET).toISOString().slice(0, 10)
}

function pickLevel() {
  const total = LEVELS.reduce((sum, item) => sum + item.weight, 0)
  let point = crypto.randomInt(total)
  for (let i = 0; i < LEVELS.length; i += 1) {
    if (point < LEVELS[i].weight) {
      return LEVELS[i].key
    }
    point -= LEVELS[i].weight
  }
  return 'zhong'
}

function weightedPick(pool) {
  const total = pool.reduce((sum, item) => sum + (item.weight || 1), 0)
  let point = crypto.randomInt(Math.max(1, total))
  for (let i = 0; i < pool.length; i += 1) {
    const weight = pool[i].weight || 1
    if (point < weight) {
      return pool[i]
    }
    point -= weight
  }
  return pool[pool.length - 1]
}

function snapshotOf(slip) {
  return {
    level: slip.level,
    no: slip.no,
    title: slip.title,
    verse: slip.verse,
    modern: slip.modern,
    advice: slip.advice,
    keyword: slip.keyword,
    good: slip.good,
    bad: slip.bad,
    color: slip.color,
    direction: slip.direction
  }
}

async function poolOf(level) {
  try {
    const res = await db.collection('fortune_slips').where({ level }).limit(100).get()
    if (res.data.length) {
      return res.data.map((item) => Object.assign({}, item, { slipId: item._id }))
    }
  } catch (err) {
    console.warn('[drawFortune] read slips failed', level, err && err.errMsg)
  }
  return SLIPS.filter((item) => item.level === level)
}

function isDuplicate(err) {
  const text = String((err && (err.errMsg || err.message)) || '')
  return text.indexOf('duplicate key') >= 0 || text.indexOf('E11000') >= 0
}

async function slipOf(draw) {
  if (draw.slipSnapshot) {
    return draw.slipSnapshot
  }
  try {
    const res = await db.collection('fortune_slips').doc(draw.slipId).get()
    return res.data || null
  } catch (err) {
    return null
  }
}

async function findDraw(openid, today) {
  const res = await db
    .collection('fortune_draws')
    .where({ _openid: openid, dateKey: today })
    .limit(1)
    .get()
  return res.data[0] || null
}

async function seed() {
  let added = 0
  let updated = 0
  for (let i = 0; i < SLIPS.length; i += 1) {
    const slip = SLIPS[i]
    const exists = await db
      .collection('fortune_slips')
      .where({ level: slip.level, no: slip.no })
      .limit(1)
      .get()
    const data = snapshotOf(slip)
    data.weight = slip.weight || 1
    if (exists.data.length) {
      await db.collection('fortune_slips').doc(exists.data[0]._id).update({ data })
      updated += 1
    } else {
      await db.collection('fortune_slips').add({ data })
      added += 1
    }
  }
  return { ok: true, data: { added, updated, total: SLIPS.length } }
}

exports.main = async (event = {}) => {
  if (event.action === 'seed') {
    if (event.confirm !== SEED_TOKEN) {
      return { ok: false, code: 'FORBIDDEN', message: '缺少种子口令' }
    }
    try {
      return await seed()
    } catch (err) {
      console.error('[drawFortune] seed failed', err)
      return { ok: false, code: 'SEED_FAILED', message: '签文写入失败' }
    }
  }

  const { OPENID } = cloud.getWXContext()
  const today = todayKey()

  try {
    const exist = await findDraw(OPENID, today)
    if (exist) {
      return {
        ok: true,
        data: { hit: true, dateKey: today, draw: exist, slip: await slipOf(exist) }
      }
    }

    const level = pickLevel()
    const pool = await poolOf(level)
    const chosen = weightedPick(pool)
    const seedText = crypto.randomBytes(4).toString('hex')
    const doc = {
      _openid: OPENID,
      dateKey: today,
      slipId: chosen.slipId || chosen._id || `slip_${level}_${chosen.no}`,
      level,
      seed: seedText,
      serverTs: Date.now(),
      slipSnapshot: snapshotOf(chosen),
      createdAt: db.serverDate()
    }

    try {
      const added = await db.collection('fortune_draws').add({ data: doc })
      return {
        ok: true,
        data: {
          hit: false,
          dateKey: today,
          draw: Object.assign({ _id: added._id }, doc),
          slip: doc.slipSnapshot
        }
      }
    } catch (err) {
      if (!isDuplicate(err)) {
        throw err
      }
      const again = await findDraw(OPENID, today)
      if (!again) {
        throw err
      }
      return {
        ok: true,
        data: { hit: true, dateKey: today, draw: again, slip: await slipOf(again) }
      }
    }
  } catch (err) {
    console.error('[drawFortune] failed', err)
    return { ok: false, code: 'DRAW_FAILED', message: '香火未通，请稍后再试' }
  }
}
