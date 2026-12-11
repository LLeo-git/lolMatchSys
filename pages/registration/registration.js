const { getHome, listPublicRegistrations, listMatches } = require('../../services/public')
const { buildEntryJourney, findNextMatch } = require('../../utils/entry-journey')
const invitationBadge = require('../../utils/invitation-badge')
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
      // 与服务端一致：名额未配置（limit <= 0）的位置同样不能报名
      full: !(limit > 0) || count >= limit
    }
  })
}

// 默认选中用户的主位置；主位置已满时退到第一个还有名额的位置
function defaultChoiceIndex(choices, primaryPosition) {
  const primary = choices.findIndex((choice) => choice.value === primaryPosition && !choice.full)
  if (primary >= 0) return primary
  const open = choices.findIndex((choice) => !choice.full)
  return open >= 0 ? open : 0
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
    selectedFull: false,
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
    positionLabels: POSITION_LABELS,
    // 参赛中心「我的参赛」：报名 → 组队 → 比赛
    journey: [],
    invitationCount: 0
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
    invitationBadge.sync(this).then((count) => {
      if (count !== this.data.invitationCount) this.setData({ invitationCount: count }, () => this.updateJourney())
    })
    // 首次进入或切换了赛事才完整加载；从设置页、选手页返回时只静默刷新“我的状态”和名额，
    // 公开名单、滚动位置和已加载的分页都保持不动
    const switching = Boolean(this.initialTournamentId && this.initialTournamentId !== this.data.tournament?.id)
    if (!this.loadedAt || switching) {
      this.load()
      return
    }
    this.initialTournamentId = ''
    this.refreshMyState()
  },

  async load() {
    this.setData({ loading: true, error: '', empty: false })
    this.positionTouched = false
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
        eligiblePositions: me.profile ? POSITIONS : []
      })
      this.updateJourney()
      this.loadNextMatch()
      await this.loadList(false)
      this.loadedAt = Date.now()
      this.setData({ loading: false })
    } catch (error) {
      this.setData({ loading: false, error: error.message || '报名信息加载失败' })
    }
  },

  // 下拉刷新：我的状态、名额和公开名单（回到第一页），失败时保留现有内容并提示
  async onPullDownRefresh() {
    try {
      if (!this.data.tournament) {
        await this.load()
      } else {
        await this.refreshMyState()
        await this.loadList(false)
      }
    } catch (error) {
      wx.showToast({ title: '刷新失败，请稍后重试', icon: 'none' })
    } finally {
      wx.stopPullDownRefresh()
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
    this.applySummary(result)
    const items = (append ? this.data.items : []).concat(result.items.map(mapItem))
    this.setData({
      items,
      rows: items.map(toRow),
      nextOffset: result.nextOffset
    })
  },

  // 赛事状态与各位置名额：完整加载和静默刷新共用
  applySummary(result) {
    const tournament = result.tournament
    const counts = result.positionCounts || {}
    const profile = this.data.profile
    const slots = POSITIONS.map((position) => ({
      ...position,
      icon: positionIcon(position.value),
      count: counts[position.value] || 0,
      limit: (tournament.slots && tournament.slots[position.value]) || 0
    }))
    const eligiblePositions = profile ? POSITIONS : []
    const positionChoices = toChoices(eligiblePositions, slots)
    let eligibleIndex = this.data.eligibleIndex
    // 用户还没手动点过位置（或原选择已失效）时，跟随主位置和最新名额重新选
    if (!this.positionTouched || !positionChoices[eligibleIndex]) {
      eligibleIndex = defaultChoiceIndex(positionChoices, profile && profile.primaryPosition)
    }
    this.setData({
      tournament,
      deadline: formatDateTime(tournament.registrationEndAt),
      slots,
      eligiblePositions,
      positionChoices,
      eligibleIndex,
      selectedFull: Boolean(positionChoices[eligibleIndex] && positionChoices[eligibleIndex].full)
    })
  },

  // 静默刷新：登录状态、资料、报名回执、我的战队和名额，不动公开名单
  async refreshMyState() {
    const tournamentId = this.data.tournament && this.data.tournament.id
    if (!tournamentId) return
    try {
      const me = await player.getMe()
      let myRegistration = null
      let myTeam = null
      if (me.loggedIn) {
        ;[myRegistration, myTeam] = await Promise.all([
          player.getMyRegistration(tournamentId),
          player.getMyTeam(tournamentId)
        ])
      }
      const previousPrimary = this.data.profile && this.data.profile.primaryPosition
      const nextPrimary = me.profile && me.profile.primaryPosition
      // 刚在设置页改了主位置：重新按主位置预选
      if (previousPrimary !== nextPrimary) this.positionTouched = false
      this.setData({
        loggedIn: me.loggedIn,
        profile: me.profile,
        myRegistration,
        myTeam,
        teamNextLabel: myTeam && myTeam.team ? '查看我的战队' : '去创建或加入战队'
      })
      this.updateJourney()
      this.loadNextMatch()
      const summary = await listPublicRegistrations({ tournamentId, limit: 1 })
      if (this.data.tournament && this.data.tournament.id === tournamentId) this.applySummary(summary)
    } catch (error) {
      console.warn('报名状态静默刷新失败', error)
    }
  },

  updateJourney() {
    const nextMatch = this.nextMatch || null
    this.setData({
      journey: buildEntryJourney({
        loggedIn: this.data.loggedIn,
        tournament: this.data.tournament,
        myRegistration: this.data.myRegistration,
        myTeam: this.data.myTeam,
        invitationCount: this.data.invitationCount,
        nextMatch,
        nextMatchTimeText: nextMatch && nextMatch.scheduledAt ? formatDateTime(nextMatch.scheduledAt) : ''
      })
    })
  },

  // 有战队时找本队下一场比赛；失败不影响页面，只是不显示
  async loadNextMatch() {
    const tournamentId = this.data.tournament && this.data.tournament.id
    const teamId = this.data.myTeam && this.data.myTeam.team && this.data.myTeam.team.id
    if (!tournamentId || !teamId) {
      this.nextMatch = null
      this.updateJourney()
      return
    }
    try {
      const result = await listMatches({ tournamentId, limit: 50 })
      if (this.data.tournament && this.data.tournament.id !== tournamentId) return
      this.nextMatch = findNextMatch(result.items, teamId)
    } catch (error) {
      console.warn('下一场比赛加载失败', error)
      this.nextMatch = null
    }
    this.updateJourney()
  },

  onJourneyTap(event) {
    const { action, matchId } = event.currentTarget.dataset
    if (action === 'team' || action === 'teams') this.openTeams()
    else if (action === 'invitations') this.openInvitations()
    else if (action === 'match' && matchId) wx.navigateTo({ url: `/pages/match/match?id=${encodeURIComponent(matchId)}` })
    else if (action === 'schedule') {
      if (this.data.tournament) wx.setStorageSync(SELECTED_TOURNAMENT_KEY, this.data.tournament.id)
      wx.switchTab({ url: '/pages/schedule/schedule' })
    }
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
    const choice = this.data.positionChoices[eligibleIndex]
    if (!choice) return
    if (choice.full) {
      wx.showToast({ title: `${choice.label}名额已满`, icon: 'none' })
      return
    }
    this.positionTouched = true
    this.setData({ eligibleIndex, selectedFull: false })
  },

  onSubstituteChange(event) {
    this.setData({ willingSubstitute: event.detail.value })
  },

  // 登录与资料完善都在设置页完成，保存后 navigateBack 回到这里，onShow 会刷新报名资格
  goProfile() {
    const tournamentId = this.data.tournament ? this.data.tournament.id : ''
    wx.navigateTo({ url: `/pages/settings/settings?tournamentId=${encodeURIComponent(tournamentId)}` })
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
    if (this.data.submitting || !this.data.eligiblePositions.length || this.data.selectedFull) return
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
