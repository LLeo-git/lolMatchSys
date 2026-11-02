/**
 * login：静默登录，返回 openid 与 UTC+8 当日 dateKey
 */
const cloud = require('wx-server-sdk')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const db = cloud.database()

const TZ_OFFSET = 8 * 60 * 60 * 1000

function todayKey() {
  return new Date(Date.now() + TZ_OFFSET).toISOString().slice(0, 10)
}

exports.main = async () => {
  const { OPENID } = cloud.getWXContext()
  const now = Date.now()
  const today = todayKey()

  try {
    const res = await db.collection('users').where({ _openid: OPENID }).limit(1).get()
    if (!res.data.length) {
      await db.collection('users').add({
        data: {
          _openid: OPENID,
          nickName: '无名道友',
          avatarUrl: '',
          lunarBirth: null,
          settings: {
            soundOn: true,
            reduceMotion: false,
            shakeSensitivity: 'normal'
          },
          createdAt: db.serverDate(),
          lastActiveAt: db.serverDate()
        }
      })
    } else {
      await db.collection('users').doc(res.data[0]._id).update({
        data: { lastActiveAt: db.serverDate() }
      })
    }
  } catch (err) {
    console.error('[login] user upsert failed', err)
  }

  return {
    ok: true,
    data: {
      openid: OPENID,
      today,
      serverTs: now
    }
  }
}
