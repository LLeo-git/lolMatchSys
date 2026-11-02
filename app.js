const config = require('./config/index')

App({
  globalData: {
    openid: '',
    // 服务端返回的 UTC+8 当日 dateKey，例如 2026-10-29
    today: '',
    booted: false
  },

  onLaunch() {
    if (!wx.cloud) {
      console.error('[cloud] 基础库版本过低，请使用 3.0.0 及以上')
      return
    }
    wx.cloud.init({
      env: config.cloudEnv,
      traceUser: true
    })
  }
})
