const TABS = [
  { pagePath: '/pages/index/index', text: '首页', icon: 'home' },
  { pagePath: '/pages/schedule/schedule', text: '赛程', icon: 'schedule' },
  { pagePath: '/pages/registration/registration', text: '报名', icon: 'registration' },
  { pagePath: '/pages/players/players', text: '选手', icon: 'players' },
  { pagePath: '/pages/me/me', text: '我的', icon: 'me' }
]

Component({
  options: { addGlobalClass: true },
  data: {
    selected: 0,
    list: TABS
  },
  methods: {
    switchTab(event) {
      const { url, index } = event.currentTarget.dataset
      if (Number(index) === this.data.selected) return
      wx.switchTab({ url })
    }
  }
})
