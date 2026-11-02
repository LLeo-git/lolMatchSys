/**
 * 登录态：静默获取 openid（不弹昵称头像授权）
 */
const config = require('../config/index')
const cloud = require('./cloud')
const storage = require('../utils/storage')

let pending = null

function current() {
  const app = getApp()
  if (app && app.globalData && app.globalData.openid) {
    return app.globalData.openid
  }
  return storage.get(storage.KEYS.openid, '')
}

function ensureLogin() {
  if (pending) {
    return pending
  }
  const cached = current()
  if (cached) {
    return Promise.resolve({ openid: cached })
  }
  pending = cloud
    .call(config.functions.login)
    .then((data) => {
      const openid = (data && data.openid) || ''
      const app = getApp()
      if (app && app.globalData) {
        app.globalData.openid = openid
        if (data && data.today) {
          app.globalData.today = data.today
        }
        app.globalData.booted = true
      }
      if (openid) {
        storage.set(storage.KEYS.openid, openid)
      }
      return data || { openid }
    })
    .catch((err) => {
      pending = null
      throw err
    })

  return pending
}

module.exports = {
  current,
  ensureLogin
}
