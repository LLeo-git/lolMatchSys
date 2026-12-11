const { getHome, listPublicRegistrations } = require('../../services/public')
const player = require('../../services/player')
const { POSITIONS } = require('../../utils/options')
const { formatDateTime } = require('../../utils/format')
const { SELECTED_TOURNAMENT_KEY } = require('../../utils/tournament-flow')

const POSITION_LABELS = { top: '上路', jungle: '打野', mid: '中路', bot: '下路', support: '辅助' }

function positionIcon(position) {
  return POSITIONS.some((item) => item.value === position)
    ? `/assets/match/icons/position-${position}.png`
    : ''
}

function mapItem(item) {
  return {
    ...item,
    avatarText: (item.nickname || '选').trim().charAt(0) || '选',
    positionIcon: positionIcon(item.position),
    submittedAtText: formatDateTime(item.submittedAt)
  }
}

function toRow(item) {
  const tags = []
  if (item.position) tags.push({ label: POSITION_LABELS[item.position] || item.position, icon: item.positionIcon })
  if (item.currentRankLabel) tags.push({ label: item.currentRankLabel })
  if (item.willingSubstitute) tags.push({ label: '愿意替补' })
  return {
    id: item.id,
    playerId: item.playerId,
    avatarUrl: item.avatarUrl || '',
    avatarText: item.avatarText,
    title: item.gameId || item.nickname || '未命名选手',
    tags,
    meta: `${item.submittedAtText} 报名`
  }
}

function toChoices(eligiblePositions, slots) {
  return eligiblePositions.map((position) => {
    const slot = slots.find((item) => item.value === position.value)
    const count = slot ? slot.count : 0
    const limit = slot ? slot.limit : 0
    return {
      value: position.value,
      label: position.label,
      icon: positionIcon(position.value),
      count,
      limit,
      full: limit > 0 && count >= limit
    }
  })
}

Page({
  data: {
    loading: true,
    error: '',
    empty: false,
    tournament: null,
    tournamentOptions: [],
    tournamentIndex: 0,
    slots: [],
    items: [],
    rows: [],
    nextOffset: null,
    deadline: '',
    loggedIn: false,
    profile: null,
    myRegistration: null,
    myTeam: null,
    teamNextLabel: '去创建或加入战队',
    eligiblePositions: [],
    eligibleIndex: 0,
    positionChoices: [],
    willingSubstitute: false,
    submitting: false,
    filterOptions: [
      { value: '', label: '全部位置', icon: '' },
      ...POSITIONS.map((position) => ({
        ...position,
        icon: positionIcon(position.value)
      }))
    ],
    filterPositionIndex: 0,
    search: '',
    positionLabels: POSITION_LABELS
  },

  onLoad(options) {
    this.initialTournamentId = options.tournamentId || ''
  },

  onShow() {
    const selectedId = wx.getStorageSync(SELECTED_TOURNAMENT_KEY)
    if (selectedId) {
      this.initialTournamentId = selectedId
      wx.removeStorageSync(SELECTED_TOURNAMENT_KEY)
    }
    const tabBar = this.getTabBar && this.getTabBar()
    if (tabBar) tabBar.setData({ selected: 2 })
    this.load()
  },

  async load() {
    this.setData({ loading: true, error: '', empty: false })
    try {
      const home = await getHome()
      const tournamentOptions = Array.isArray(home.tournamentOptions) ? home.tournamentOptions : []
      const currentIndex = tournamentOptions.findIndex((item) => item.id === (this.initialTournamentId || this.data.tournament?.id))
      const tournamentIndex = currentIndex >= 0 ? currentIndex : 0
      const selectedTournament = tournamentOptions[tournamentIndex] || null
      this.initialTournamentId = ''
      this.setData({ tournamentOptions, tournamentIndex, tournament: selectedTournament })
      if (!selectedTournament) {
        this.setData({ loading: false, empty: true, items: [], rows: [], myRegistration: null })
        return
      }
      const tournamentId = selectedTournament.id
      const me = await player.getMe()
      let myRegistration = null
      let myTeam = null
      if (me.loggedIn) {
        ;[myRegistration, myTeam] = await Promise.all([
          player.getMyRegistration(tournamentId),
          player.getMyTeam(tournamentId)
        ])
      }
      this.setData({
        loggedIn: me.loggedIn,
        profile: me.profile,
        myRegistration,
        myTeam,
        teamNextLabel: myTeam && myTeam.team ? '查看我的战队' : '去创建或加入战队',
        eligibleIndex: 0,
        eligiblePositions: me.profile ? POSITIONS : []
      })
      await this.loadList(false)
      this.setData({ loading: false })
    } catch (error) {
      this.setData({ loading: false, error: error.message || '报名信息加载失败' })
    }
  },

  onTournamentChange(event) {
    const tournamentIndex = Number(event.detail.value)
    const tournament = this.data.tournamentOptions[tournamentIndex]
    if (!tournament || tournament.id === this.data.tournament?.id) return
    this.setData({ tournamentIndex, tournament }, () => this.load())
  },

  async loadList(append) {
    const tournamentId = this.data.tournament.id
    const filterPosition = this.data.filterOptions[this.data.filterPositionIndex].value
    const result = await listPublicRegistrations({
      tournamentId,
      position: filterPosition || undefined,
      search: this.data.search.trim() || undefined,
      offset: append ? this.data.nextOffset : 0,
      limit: 20
    })
    const tournament = result.tournament
    const counts = result.positionCounts || {}
    const profile = this.data.profile
    const slots = POSITIONS.map((position) => ({
      ...position,
      icon: positionIcon(position.value),
      count: counts[position.value] || 0,
      limit: (tournament.slots && tournament.slots[position.value]) || 0
    }))
    const items = (append ? this.data.items : []).concat(result.items.map(mapItem))
    const eligiblePositions = profile ? POSITIONS : []
    this.setData({
      tournament,
      deadline: formatDateTime(tournament.registrationEndAt),
      slots,
      items,
      rows: items.map(toRow),
      nextOffset: result.nextOffset,
      eligiblePositions,
      positionChoices: toChoices(eligiblePositions, slots)
    })
  },

  onFilterPosition(event) {
    const filterPositionIndex = Number(event.currentTarget.dataset.index)
    if (!this.data.filterOptions[filterPositionIndex] || filterPositionIndex === this.data.filterPositionIndex) return
    this.setData({ filterPositionIndex }, () => {
      this.loadList(false).catch((error) => wx.showToast({ title: error.message, icon: 'none' }))
    })
  },

  onSearchInput(event) {
    this.setData({ search: event.detail.value })
  },

  search() {
    this.loadList(false).catch((error) => wx.showToast({ title: error.message, icon: 'none' }))
  },

  loadMore() {
    if (this.data.nextOffset !== null) this.loadList(true)
  },

  onEligibleTap(event) {
    const eligibleIndex = Number(event.currentTarget.dataset.index)
    if (!this.data.positionChoices[eligibleIndex]) return
    this.setData({ eligibleIndex })
  },

  onSubstituteChange(event) {
    this.setData({ willingSubstitute: event.detail.value })
  },

  goMe() {
    wx.setStorageSync(SELECTED_TOURNAMENT_KEY, this.data.tournament.id)
    wx.switchTab({ url: '/pages/me/me' })
  },

  openTeams() {
    const team = this.data.myTeam && this.data.myTeam.team
    if (team) {
      wx.navigateTo({ url: `/pages/team/team?id=${team.id}` })
      return
    }
    wx.navigateTo({ url: `/pages/teams/teams?tournamentId=${this.data.tournament.id}` })
  },

  openInvitations() {
    wx.navigateTo({ url: '/pages/invitations/invitations' })
  },

  openPlayer(event) {
    const detail = event.detail && event.detail.item
    const playerId = detail ? detail.playerId : event.currentTarget.dataset.playerId
    if (!playerId) return
    wx.navigateTo({
      url: `/pages/player/player?id=${encodeURIComponent(playerId)}&tournamentId=${encodeURIComponent(this.data.tournament.id)}`
    })
  },

  async submit() {
    if (this.data.submitting || !this.data.eligiblePositions.length) return
    this.setData({ submitting: true })
    try {
      const position = this.data.eligiblePositions[this.data.eligibleIndex].value
      const registration = await player.submitRegistration({
        tournamentId: this.data.tournament.id,
        position,
        willingSubstitute: this.data.willingSubstitute
      })
      this.setData({ myRegistration: registration })
      wx.showToast({ title: '报名成功', icon: 'success' })
      await this.loadList(false)
    } catch (error) {
      wx.showModal({ title: '报名失败', content: error.message || '请稍后重试', showCancel: false })
    } finally {
      this.setData({ submitting: false })
    }
  },

  withdraw() {
    wx.showModal({
      title: '撤回报名',
      content: '撤回后名额会立即释放，报名开放期内可以重新报名。',
      success: async (modal) => {
        if (!modal.confirm) return
        try {
          const registration = await player.withdrawMyRegistration(this.data.tournament.id)
          this.setData({ myRegistration: registration })
          wx.showToast({ title: '已撤回', icon: 'success' })
          await this.loadList(false)
        } catch (error) {
          wx.showModal({ title: '撤回失败', content: error.message || '请稍后重试', showCancel: false })
        }
      }
    })
  }
})
