function measure() {
  const info = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync()
  const statusBarHeight = info.statusBarHeight || 20
  let capsule = null
  try {
    capsule = wx.getMenuButtonBoundingClientRect()
  } catch (error) {
    capsule = null
  }
  const navHeight = capsule
    ? (capsule.top - statusBarHeight) * 2 + (capsule.bottom - capsule.top)
    : 44
  const sideWidth = capsule ? Math.max(48, info.windowWidth - capsule.left) : 96
  return { statusBarHeight, navHeight, sideWidth }
}

Component({
  options: { addGlobalClass: true, multipleSlots: true },
  properties: {
    title: { type: String, value: '' },
    back: { type: Boolean, value: false },
    variant: { type: String, value: '' }
  },
  data: {
    statusBarHeight: 20,
    navHeight: 44,
    sideWidth: 96
  },
  lifetimes: {
    attached() {
      this.setData(measure())
    }
  },
  methods: {
    goBack() {
      const pages = getCurrentPages()
      if (pages.length > 1) {
        wx.navigateBack()
        return
      }
      wx.switchTab({ url: '/pages/index/index' })
    }
  }
})
