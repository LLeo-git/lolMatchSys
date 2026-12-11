Component({
  options: { addGlobalClass: true, styleIsolation: 'apply-shared' },
  properties: {
    title: { type: String, value: '' },
    description: { type: String, value: '' }
  },
  methods: {
    goHome() {
      wx.switchTab({ url: '/pages/index/index' })
    }
  }
})
