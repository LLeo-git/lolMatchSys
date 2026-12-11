const player = require('../../services/player')
const { getAvatarUrls } = require('../../services/avatar')
const { POSITIONS } = require('../../utils/options')
const { formatDateTime, formatMetric } = require('../../utils/format')
const { championName } = require('../../utils/champion-names')
const { SELECTED_TOURNAMENT_KEY } = require('../../utils/tournament-flow')

Page({
  data: {
    loading: true,
    error: '',
    loggedIn: false,
    profile: null,
    avatarFileId: '',
    avatarUrl: '',
    avatarText: '选',
    primaryPositionLabel: '未设置',
    secondaryPositionLabel: '未设置',
    currentRankLabel: '暂未设置',
    highestRankLabel: '暂未设置',
    registrations: [],
    matches: [],
    matchesError: '',
    returnTournamentId: '',
    statusLabels: { active: '已报名', withdrawn: '已撤回' }
  },

  onLoad(options) {
    this.initialReturnTournamentId = options.tournamentId || ''
  },

  onShow() {
    const selectedId = wx.getStorageSync(SELECTED_TOURNAMENT_KEY)
    if (selectedId) wx.removeStorageSync(SELECTED_TOURNAMENT_KEY)
    const returnTournamentId = selectedId || this.initialReturnTournamentId || this.data.returnTournamentId
    this.initialReturnTournamentId = ''
    this.setData({ returnTournamentId })
    const tabBar = this.getTabBar && this.getTabBar()
    if (tabBar) tabBar.setData({ selected: 4 })
    this.loadMe()
  },

  async loadMe() {
    this.setData({ loading: true, error: '' })
    try {
      const result = await player.getMe()
      this.applySession(result)
      if (result.loggedIn) await Promise.all([this.loadRegistrations(), this.loadMyMatches()])
      this.setData({ loading: false })
    } catch (error) {
      this.setData({ loading: false, error: error.message || '资料加载失败' })
    }
  },

  applySession(result) {
    const profile = result.profile || {}
    const avatarFileId = profile.avatarFileId || ''
    const avatarChanged = avatarFileId !== this.data.avatarFileId
    const primary = POSITIONS.find((item) => item.value === profile.primaryPosition)
    const secondary = POSITIONS.find((item) => item.value === profile.secondaryPosition)
    this.setData({
      loggedIn: result.loggedIn,
      profile,
      avatarFileId,
      avatarText: (profile.nickname || '选').trim().charAt(0) || '选',
      ...(avatarChanged ? { avatarUrl: '' } : {}),
      primaryPositionLabel: primary ? primary.label : '未设置',
      secondaryPositionLabel: secondary ? secondary.label : '未设置',
      currentRankLabel: profile.currentRankLabel || '暂未设置',
      highestRankLabel: profile.highestRankLabel || '暂未设置'
    })
    if (avatarChanged) this.loadAvatar(avatarFileId)
  },

  async loadAvatar(fileId) {
    if (!fileId) return
    try {
      const urls = await getAvatarUrls([fileId])
      if (this.data.avatarFileId === fileId) this.setData({ avatarUrl: urls[fileId] || '' })
    } catch (error) {
      console.warn('头像加载失败', error)
    }
  },

  async handleLogin() {
    try {
      const result = await player.login()
      this.applySession(result)
      await Promise.all([this.loadRegistrations(), this.loadMyMatches()])
    } catch (error) {
      wx.showToast({ title: error.message || '登录失败', icon: 'none' })
    }
  },

  returnToRegistration() {
    if (!this.data.returnTournamentId) return
    wx.setStorageSync(SELECTED_TOURNAMENT_KEY, this.data.returnTournamentId)
    this.setData({ returnTournamentId: '' })
    wx.switchTab({ url: '/pages/registration/registration' })
  },

  openSettings() {
    wx.navigateTo({ url: '/pages/settings/settings' })
  },

  openTeams() {
    wx.navigateTo({ url: '/pages/teams/teams' })
  },

  openInvitations() {
    wx.navigateTo({ url: '/pages/invitations/invitations' })
  },

  openAuction() {
    wx.navigateTo({ url: '/pages/auction/auction' })
  },

  async loadMyMatches() {
    try {
      const result = await player.listMyMatches()
      this.setData({
        matchesError: '',
        matches: result.items.map((item) => ({
          ...item,
          champion: championName(item.champion),
          resultText: item.won === true ? '胜利' : item.won === false ? '失败' : '未知',
          resultType: item.won === true ? 'win' : item.won === false ? 'loss' : 'done',
          scoreText: `${item.homeScore} : ${item.awayScore}`,
          kdaText: `${formatMetric(item.kills)} / ${formatMetric(item.deaths)} / ${formatMetric(item.assists)}`,
          publishedAtText: formatDateTime(item.publishedAt)
        }))
      })
    } catch (error) {
      this.setData({ matches: [], matchesError: error.message || '出场记录加载失败' })
    }
  },

  openMatch(event) {
    wx.navigateTo({ url: `/pages/match/match?id=${event.currentTarget.dataset.id}` })
  },

  async loadRegistrations() {
    const result = await player.listMyRegistrations()
    this.setData({
      registrations: result.items.map((item) => ({
        ...item,
        positionLabel: (POSITIONS.find((position) => position.value === item.position) || {}).label || item.position
      }))
    })
  }
})
