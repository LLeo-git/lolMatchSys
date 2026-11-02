/**
 * getTodayState：一次聚合返回今日抽签、上香次数与个人配置
 * 单集合异常不阻断整体返回（首次部署集合可能尚未创建）。
 */
const cloud = require('wx-server-sdk')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()

const TZ_OFFSET = 8 * 60 * 60 * 1000

function todayKey() {
  return new Date(Date.now() + TZ_OFFSET).toISOString().slice(0, 10)
}

async function safe(promise, fallback, label) {
  try {
    return await promise
  } catch (err) {
    console.warn('[getTodayState] query failed', label, err && err.errMsg)
    return fallback
  }
}

exports.main = async () => {
  const { OPENID } = cloud.getWXContext()
  const today = todayKey()

  const drawRes = await safe(
    db.collection('fortune_draws').where({ _openid: OPENID, dateKey: today }).limit(1).get(),
    { data: [] },
    'fortune_draws'
  )
  const draw = drawRes.data[0] || null

  let slip = null
  if (draw && draw.slipSnapshot) {
    slip = draw.slipSnapshot
  } else if (draw && draw.slipId) {
    const slipRes = await safe(
      db.collection('fortune_slips').doc(draw.slipId).get(),
      { data: null },
      'fortune_slips'
    )
    slip = slipRes.data || null
  }
  if (draw && slip) {
    draw.slip = slip
  }

  const countRes = await safe(
    db
      .collection('incense_offerings')
      .where({ _openid: OPENID, dateKey: today, status: 'completed' })
      .count(),
    { total: 0 },
    'incense_offerings'
  )

  const settingsRes = await safe(
    db.collection('incense_settings').where({ _openid: OPENID }).limit(1).get(),
    { data: [] },
    'incense_settings'
  )
  const settingsDoc = settingsRes.data[0] || null

  const userRes = await safe(
    db.collection('users').where({ _openid: OPENID }).limit(1).get(),
    { data: [] },
    'users'
  )
  const prefs =
    (userRes.data[0] && userRes.data[0].settings) || {
      soundOn: true,
      reduceMotion: false,
      shakeSensitivity: 'normal'
    }

  return {
    ok: true,
    data: {
      today,
      drawToday: Boolean(draw),
      draw,
      slip,
      offeringCountToday: countRes.total || 0,
      settings: {
        deityName: (settingsDoc && settingsDoc.deityName) || '所供奉者',
        defaultPhotoId: (settingsDoc && settingsDoc.defaultPhotoId) || '',
        defaultPhotoFileID: (settingsDoc && settingsDoc.defaultPhotoFileID) || '',
        stickCount: (settingsDoc && settingsDoc.stickCount) || 3,
        totalOfferings: (settingsDoc && settingsDoc.totalOfferings) || 0
      },
      prefs
    }
  }
}
