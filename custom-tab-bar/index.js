const TABS = [
  { path: '/pages/incense/incense', text: '上香', glyph: '香' },
  { path: '/pages/divination/divination', text: '算卦', glyph: '卦' },
  { path: '/pages/fortune/fortune', text: '运程', glyph: '运' },
  { path: '/pages/fengshui/fengshui', text: '风水', glyph: '宅' }
]

Component({
  data: {
    selected: 0,
    tabs: TABS
  },

  methods: {
    onTap(e) {
      const index = Number(e.currentTarget.dataset.index)
      if (index === this.data.selected || !TABS[index]) {
        return
      }
      wx.switchTab({
        url: TABS[index].path
      })
    }
  }
})
