App({
  onLaunch() {
    if (!wx.cloud) {
      console.error('当前基础库不支持云开发，请升级基础库版本')
      return
    }

    wx.cloud.init({
      env: 'cloud1-d9geumc61a10a9703',
      traceUser: true
    })
  }
})
