const player = require('../../services/player')
const invitationBadge = require('../../utils/invitation-badge')
const auction = require('../../services/auction')
const { getAvatarUrls } = require('../../services/avatar')
const { POSITIONS } = require('../../utils/options')
const { formatDateTime, formatMetric } = require('../../utils/format')
const { championName } = require('../../utils/champion-names')
const { SELECTED_TOURNAMENT_KEY } = require('../../utils/tournament-flow')
const { hasAccepted } = require('../../utils/agreement')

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
    gameIdText: '',
    greeting: '',
    winRateText: '—',
    kdaText: '—',
    registrations: [],
    matches: [],
    matchesError: '',
    returnTournamentId: '',
    teamSummary: '',
    invitationSummary: '',
    auctionSummary: '',
    statusLabels: { active: '已报名', withdrawn: '已撤回' },
    // 出场记录默认只显示最近几局，避免页面无限变长
    matchPreviewLimit: 5,
    matchesExpanded: false,
    visibleMatches: []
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
    invitationBadge.sync(this)
    // 首次进入显示骨架屏；之后回到「我的」只静默刷新，不闪屏、不跳回顶部
    this.loadMe({ silent: Boolean(this.loadedAt) })
  },

  // silent：静默刷新，不显示骨架屏，失败时保留现有内容
  async loadMe(options) {
    const silent = Boolean(options && options.silent === true)
    if (!silent) this.setData({ loading: true, error: '' })
    try {
      const result = await player.getMe()
      this.applySession(result)
      if (result.loggedIn) {
        await Promise.all([this.loadRegistrations(), this.loadMyMatches()])
        this.loadEntrySummaries()
      }
      this.loadedAt = Date.now()
      this.setData({ loading: false, error: '' })
    } catch (error) {
      if (silent) {
        console.warn('「我的」静默刷新失败', error)
        return false
      }
      this.setData({ loading: false, error: error.message || '资料加载失败' })
    }
  },

  // 下拉刷新：静默重拉，失败时保留现有内容并提示
  async onPullDownRefresh() {
    const ok = await this.loadMe({ silent: true })
    wx.stopPullDownRefresh()
    if (ok === false) wx.showToast({ title: '刷新失败，请稍后重试', icon: 'none' })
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
      highestRankLabel: profile.highestRankLabel || '暂未设置',
      gameIdText: profile.gameId ? `${profile.gameId} · 微信已绑定` : '未绑定游戏 ID',
      greeting: `你好，${profile.nickname || profile.gameId || '选手'}。`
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
    if (!hasAccepted()) {
      wx.showToast({ title: '请先阅读并同意协议', icon: 'none' })
      return
    }
    try {
      const result = await player.login()
      this.applySession(result)
      invitationBadge.invalidate()
      invitationBadge.sync(this)
      // 按钮写的是“登录并完善资料”：资料不全时直接带去设置页，不让用户自己找齿轮
      const profile = result.profile || {}
      if (!profile.gameId || !profile.primaryPosition) {
        const tournamentId = this.data.returnTournamentId
        wx.navigateTo({
          url: tournamentId
            ? `/pages/settings/settings?tournamentId=${encodeURIComponent(tournamentId)}`
            : '/pages/settings/settings'
        })
      }
      await Promise.all([this.loadRegistrations(), this.loadMyMatches()])
      this.loadEntrySummaries()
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
      const matches = result.items.map((item) => ({
        ...item,
        champion: championName(item.champion),
        resultText: item.won === true ? '胜利' : item.won === false ? '失败' : '未知',
        resultType: item.won === true ? 'win' : item.won === false ? 'loss' : 'done',
        scoreText: `${item.homeScore} : ${item.awayScore}`,
        kdaText: `${formatMetric(item.kills)} / ${formatMetric(item.deaths)} / ${formatMetric(item.assists)}`,
        publishedAtText: formatDateTime(item.publishedAt)
      }))
      const decided = matches.filter((item) => item.resultType === 'win' || item.resultType === 'loss')
      const wins = decided.filter((item) => item.resultType === 'win').length
      const totals = matches.reduce((sum, item) => ({
        kills: sum.kills + (Number(item.kills) || 0),
        deaths: sum.deaths + (Number(item.deaths) || 0),
        assists: sum.assists + (Number(item.assists) || 0)
      }), { kills: 0, deaths: 0, assists: 0 })
      this.setData({
        matchesError: '',
        matches,
        visibleMatches: this.data.matchesExpanded ? matches : matches.slice(0, this.data.matchPreviewLimit),
        winRateText: decided.length ? String(Math.round((wins / decided.length) * 100)) : '—',
        kdaText: totals.deaths > 0
          ? ((totals.kills + totals.assists) / totals.deaths).toFixed(1)
          : (totals.kills + totals.assists > 0 ? '∞' : '—')
      })
    } catch (error) {
      this.setData({ matches: [], visibleMatches: [], matchesError: error.message || '出场记录加载失败' })
    }
  },

  toggleMatches() {
    const matchesExpanded = !this.data.matchesExpanded
    this.setData({
      matchesExpanded,
      visibleMatches: matchesExpanded ? this.data.matches : this.data.matches.slice(0, this.data.matchPreviewLimit)
    })
  },

  // 报名记录点进对应赛事
  openRegistrationTournament(event) {
    const tournamentId = event.currentTarget.dataset.tournamentId
    if (tournamentId) wx.navigateTo({ url: `/pages/tournament/tournament?id=${encodeURIComponent(tournamentId)}` })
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
  },

  // 「更多」入口右侧的一句话摘要：战队 / 待处理邀请 / 拍卖状态。
  // 三路都是可选信息，任何一路失败都不影响页面，静默退回只有箭头的形态。
  async loadEntrySummaries() {
    const registrations = this.data.registrations
    const current = registrations.find((item) => item.status === 'active') || registrations[0]
    const [teamResult, invitationResult, sessionResult] = await Promise.all([
      current && current.tournamentId
        ? player.getMyTeam(current.tournamentId).catch(() => null)
        : Promise.resolve(null),
      player.listMyInvitations({ status: 'pending', limit: 50 }).catch(() => null),
      auction.listSessions().catch(() => null)
    ])
    const team = teamResult && teamResult.team
    const pending = invitationResult && invitationResult.items ? invitationResult.items.length : 0
    const sessions = sessionResult && sessionResult.items ? sessionResult.items : []
    const live = sessions.find((item) => item.status === 'open_auction' || item.status === 'dark_auction')
    this.setData({
      teamSummary: team ? `${team.name} · ${team.isCaptain ? '队长' : '队员'}` : '',
      invitationSummary: pending ? `${pending} 条待处理` : '',
      auctionSummary: live ? (live.status === 'open_auction' ? '明标中' : '暗标中') : ''
    })
  }
})
