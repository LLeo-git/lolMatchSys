const { getHome, listTeams } = require('../../services/public')
const player = require('../../services/player')
const { SELECTED_TOURNAMENT_KEY } = require('../../utils/tournament-flow')

function buildFlowHint({ loggedIn, registration, myTeam, invitationCount }) {
  if (!loggedIn) return '登录并完成本届报名后即可创建或加入战队。'
  const team = myTeam && myTeam.team
  if (team && team.status === 'locked') return '战队已锁定，可查看赛程。'
  if (team && team.isCaptain && team.memberCount < team.maxMembers) {
    return `还差 ${team.maxMembers - team.memberCount} 人，可继续邀请队友。`
  }
  if (team) return '等待管理员锁定并发布赛程。'
  if (invitationCount) return `有 ${invitationCount} 条待处理邀请，接受后即可加入。`
  if (registration && registration.status === 'active') return '你已完成报名，可以创建或加入战队。'
  return '先完成本届有效报名，再创建或加入战队。'
}

Page({
  data: {
    loading: true,
    error: '',
    empty: false,
    tournament: null,
    tournamentOptions: [],
    tournamentIndex: 0,
    loggedIn: false,
    myRegistration: null,
    myTeam: { team: null, members: [], pendingInvitations: [] },
    pendingInvitationCount: 0,
    invitationLabel: '我的邀请',
    flowHint: '每届最多加入一支战队，每队含队长最多 5 人。',
    canCreate: false,
    needsRegistration: false,
    items: [],
    rows: [],
    nextOffset: null,
    teamName: '',
    createActionId: player.createClientActionId('create-team'),
    creating: false,
    statusLabels: { forming: '组队中', locked: '已锁定' }
  },

  toRow(item) {
    return {
      id: item.id,
      avatarText: (item.name || '队').trim().charAt(0) || '队',
      title: item.name,
      tags: [{ label: this.data.statusLabels[item.status] || item.status }],
      meta: `${item.memberCount} / ${item.maxMembers} 人`,
      meter: {
        value: item.memberCount,
        max: item.maxMembers,
        full: item.maxMembers > 0 && item.memberCount >= item.maxMembers
      }
    }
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
    // 从战队详情、邀请页返回时静默刷新：我的战队状态要更新，但不闪骨架屏
    const switching = Boolean(this.initialTournamentId && this.initialTournamentId !== this.data.tournament?.id)
    this.load({ silent: Boolean(this.loadedAt) && !switching })
  },

  // silent：静默刷新，不显示骨架屏，失败时保留现有内容
  async load(options) {
    const silent = Boolean(options && options.silent === true)
    if (!silent) this.setData({ loading: true, error: '', empty: false })
    try {
      const home = await getHome()
      const tournamentOptions = Array.isArray(home.tournamentOptions) ? home.tournamentOptions : []
      const selectedId = this.initialTournamentId || this.data.tournament?.id
      const currentIndex = tournamentOptions.findIndex((item) => item.id === selectedId)
      const tournamentIndex = currentIndex >= 0 ? currentIndex : 0
      const tournament = tournamentOptions[tournamentIndex] || null
      this.initialTournamentId = ''
      this.setData({ tournamentOptions, tournamentIndex, tournament })
      if (!tournament) {
        this.setData({ loading: false, empty: true, items: [], rows: [] })
        return
      }
      const tournamentId = tournament.id
      const [teams, me] = await Promise.all([
        listTeams({ tournamentId, limit: 20 }),
        player.getMe()
      ])
      let registration = null
      let myTeam = { team: null, members: [], pendingInvitations: [] }
      let pendingInvitationCount = 0
      if (me.loggedIn) {
        const [registrationResult, teamResult, invitationResult] = await Promise.all([
          player.getMyRegistration(tournamentId),
          player.getMyTeam(tournamentId),
          player.listMyInvitations({ status: 'pending', limit: 50 })
        ])
        registration = registrationResult
        myTeam = teamResult
        pendingInvitationCount = myTeam.team ? 0 : invitationResult.items.filter((item) => item.tournamentId === tournamentId).length
      }
      this.loadedAt = Date.now()
      this.setData({
        loading: false,
        error: '',
        loggedIn: me.loggedIn,
        myRegistration: registration,
        myTeam,
        pendingInvitationCount,
        invitationLabel: pendingInvitationCount ? `我的邀请（${pendingInvitationCount}）` : '我的邀请',
        flowHint: buildFlowHint({ loggedIn: me.loggedIn, registration, myTeam, invitationCount: pendingInvitationCount }),
        canCreate: Boolean(me.loggedIn && registration && registration.status === 'active' && !myTeam.team),
        needsRegistration: Boolean(me.loggedIn && !myTeam.team && (!registration || registration.status !== 'active')),
        items: teams.items,
        rows: teams.items.map((item) => this.toRow(item)),
        nextOffset: teams.nextOffset
      })
    } catch (error) {
      if (silent) {
        console.warn('战队静默刷新失败', error)
        return false
      }
      this.setData({ loading: false, error: error.message || '战队加载失败' })
    }
  },

  // 下拉刷新：静默重拉，失败时保留现有内容并提示
  async onPullDownRefresh() {
    const ok = await this.load({ silent: true })
    wx.stopPullDownRefresh()
    if (ok === false) wx.showToast({ title: '刷新失败，请稍后重试', icon: 'none' })
  },

  onTournamentChange(event) {
    const tournamentIndex = Number(event.detail.value)
    const tournament = this.data.tournamentOptions[tournamentIndex]
    if (!tournament || tournament.id === this.data.tournament?.id) return
    this.setData({ tournamentIndex, tournament }, () => this.load())
  },

  onTeamNameInput(event) {
    this.setData({ teamName: event.detail.value })
  },

  async createTeam() {
    if (this.data.creating || !this.data.canCreate) return
    const name = this.data.teamName.trim()
    if (!name) {
      wx.showToast({ title: '请输入队名', icon: 'none' })
      return
    }
    this.setData({ creating: true })
    try {
      const result = await player.createTeam({
        tournamentId: this.data.tournament.id,
        name,
        clientActionId: this.data.createActionId
      })
      this.setData({
        teamName: '',
        createActionId: player.createClientActionId('create-team')
      })
      wx.showToast({ title: '战队已创建', icon: 'success' })
      wx.navigateTo({ url: `/pages/team/team?id=${result.team.id}` })
    } catch (error) {
      wx.showModal({ title: '创建失败', content: error.message || '请稍后重试', showCancel: false })
    } finally {
      this.setData({ creating: false })
    }
  },

  openTeam(event) {
    const detail = event.detail && event.detail.item
    const id = detail ? detail.id : event.currentTarget.dataset.id
    if (id) wx.navigateTo({ url: `/pages/team/team?id=${id}` })
  },

  openMyTeam() {
    if (this.data.myTeam.team) this.openTeam({ currentTarget: { dataset: { id: this.data.myTeam.team.id } } })
  },

  openInvitations() {
    wx.navigateTo({ url: '/pages/invitations/invitations' })
  },

  goMe() {
    const tournamentId = this.data.tournament ? this.data.tournament.id : ''
    wx.navigateTo({ url: `/pages/settings/settings?tournamentId=${encodeURIComponent(tournamentId)}` })
  },

  goRegistration() {
    wx.setStorageSync(SELECTED_TOURNAMENT_KEY, this.data.tournament.id)
    wx.switchTab({ url: '/pages/registration/registration' })
  },

  openSchedule() {
    if (this.data.tournament) wx.navigateTo({ url: `/pages/tournament/tournament?id=${this.data.tournament.id}` })
  },

  async loadMore() {
    if (this.data.nextOffset === null) return
    const result = await listTeams({
      tournamentId: this.data.tournament.id,
      offset: this.data.nextOffset,
      limit: 20
    })
    const items = this.data.items.concat(result.items)
    this.setData({
      items,
      rows: items.map((item) => this.toRow(item)),
      nextOffset: result.nextOffset
    })
  }
})
