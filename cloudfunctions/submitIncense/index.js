/**
 * submitIncense：上香记录写入（不限次数），非法上报标记 aborted 且不计入统计
 */
const cloud = require('wx-server-sdk')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()
const _ = db.command

const TZ_OFFSET = 8 * 60 * 60 * 1000
const MIN_DURATION = 8000
const MAX_DURATION = 300000
const MAX_SKEW = 120000
const STICK_ENUM = [1, 3, 6]

function todayKey() {
  return new Date(Date.now() + TZ_OFFSET).toISOString().slice(0, 10)
}

async function ensureSettings(openid) {
  const res = await db.collection('incense_settings').where({ _openid: openid }).limit(1).get()
  if (res.data.length) {
    return res.data[0]
  }
  const added = await db.collection('incense_settings').add({
    data: {
      _openid: openid,
      deityName: '所供奉者',
      defaultPhotoId: '',
      defaultPhotoFileID: '',
      stickCount: 3,
      totalOfferings: 0,
      lastOfferingAt: null,
      createdAt: db.serverDate(),
      updatedAt: db.serverDate()
    }
  })
  return { _id: added._id }
}

exports.main = async (event) => {
  const { OPENID } = cloud.getWXContext()
  const now = Date.now()
  const today = todayKey()

  try {
    const durationMs = Number(event.durationMs) || 0
    const boostMs = Math.max(0, Number(event.boostMs) || 0)
    const startAt = Number(event.startAt) || 0
    const endAt = Number(event.endAt) || 0
    const stickCount = STICK_ENUM.indexOf(Number(event.stickCount)) >= 0
      ? Number(event.stickCount)
      : 3

    const valid =
      durationMs >= MIN_DURATION &&
      durationMs <= MAX_DURATION &&
      boostMs <= durationMs &&
      endAt >= startAt &&
      Math.abs(now - endAt) <= MAX_SKEW
    const status = valid ? 'completed' : 'aborted'

    const added = await db.collection('incense_offerings').add({
      data: {
        _openid: OPENID,
        photoId: String(event.photoId || '').slice(0, 64),
        deityName: String(event.deityName || '').slice(0, 24),
        startAt,
        endAt,
        serverEndAt: now,
        durationMs,
        boostMs,
        stickCount,
        status,
        dateKey: today,
        createdAt: db.serverDate()
      }
    })

    if (!valid) {
      return {
        ok: true,
        data: { offeringId: added._id, status, countToday: await countToday(OPENID, today) }
      }
    }

    const settings = await ensureSettings(OPENID)
    await db
      .collection('incense_settings')
      .doc(settings._id)
      .update({
        data: {
          totalOfferings: _.inc(1),
          lastOfferingAt: db.serverDate(),
          updatedAt: db.serverDate()
        }
      })

    return {
      ok: true,
      data: { offeringId: added._id, status, countToday: await countToday(OPENID, today) }
    }
  } catch (err) {
    console.error('[submitIncense] failed', err)
    return { ok: false, code: 'INCENSE_FAILED', message: '香火未通，请稍后再试' }
  }
}

async function countToday(openid, today) {
  try {
    const res = await db
      .collection('incense_offerings')
      .where({ _openid: openid, dateKey: today, status: 'completed' })
      .count()
    return res.total || 0
  } catch (err) {
    console.warn('[submitIncense] count failed', err)
    return 0
  }
}
