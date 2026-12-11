const { getTeamDetail, listPublicRegistrations, listTeams } = require('../../services/public')
const player = require('../../services/player')
const { POSITIONS } = require('../../utils/options')
const { buildInviteView } = require('../../utils/invite-candidates')

function gameKey(value) {
  return (value || '').normalize('NFKC').toLowerCase()
}

async function allPages(readPage) {
  const items = []
  let offset = 0
  for (;;) {
    const result = await readPage(offset)
    items.push(...(result.items || []))
    if (!Number.isInteger(result.nextOffset)) return items
    offset = result.nextOffset
  }
}

function buildPositionRows(members) {
  const known = new Set(POSITIONS.map((item) => item.value))
  return {
    rows: POSITIONS.map((position) => ({
      value: position.value,
      label: position.label,
      members: members.filter((member) => member.position === position.value)
    })),
    extra: members.filter((member) => !known.has(member.position))
  }
}

Page({
  data: {
    loading: true,
    error: '',
    teamId: '',
    team: null,
    members: [],
    positionRows: [],
    extraMembers: [],
    myTeam: { team: null, members: [], pendingInvitations: [] },
    pendingInvitations: [],
    loggedIn: false,
    isMember: false,
    canEdit: false,
    canLeave: false,
    editName: '',
    inviteCandidates: [],
    // 邀请候选：按位置筛选（默认停在空缺位置）+ 关键字搜索，选中的人用 gameId 记
    inviteFilters: [],
    inviteFilter: '',
    inviteSearch: '',
    visibleCandidates: [],
    selectedGameId: '',
    selectedCandidate: null,
    candidatesLoading: false,
    candidatesError: '',
    positionOptions: POSITIONS,
    invitePositionIndex: 0,
    positionLabels: { top: '上路', jungle: '打野', mid: '中路', bot: '下路', support: '辅助' },
    statusLabels: { forming: '组队中', locked: '已锁定' },
    acting: false
  },

  onLoad(options) {
    this.setData({ teamId: options.id || '' })
  },

  onShow() {
    // 从邀请页、设置页返回时静默刷新，不闪骨架屏
    this.load({ silent: Boolean(this.loadedAt) })
  },

  // silent：静默刷新，不显示骨架屏、不覆盖正在编辑的队名，失败时保留现有内容
  async load(options) {
    const silent = Boolean(options && options.silent === true)
    if (!this.data.teamId) {
      this.setData({ loading: false, error: '缺少战队 ID' })
      return
    }
    if (!silent) this.setData({ loading: true, error: '' })
    try {
      const detail = await getTeamDetail(this.data.teamId)
      const me = await player.getMe()
      let myTeam = { team: null, members: [], pendingInvitations: [] }
      if (me.loggedIn) myTeam = await player.getMyTeam(detail.team.tournamentId)
      const isMember = Boolean(myTeam.team && myTeam.team.id === this.data.teamId)
      const canEdit = Boolean(isMember && myTeam.team.canEdit)
      const canLeave = Boolean(isMember && !myTeam.team.isCaptain && myTeam.team.status === 'forming' && !myTeam.team.groupId)
      const members = isMember ? myTeam.members : detail.members
      const positionGroups = buildPositionRows(members || [])
      this.loadedAt = Date.now()
      this.setData({
        loading: false,
        error: '',
        team: detail.team,
        members,
        positionRows: positionGroups.rows,
        extraMembers: positionGroups.extra,
        myTeam,
        pendingInvitations: canEdit ? myTeam.pendingInvitations : [],
        loggedIn: me.loggedIn,
        isMember,
        canEdit,
        canLeave,
        ...(silent ? {} : { editName: isMember ? myTeam.team.name : detail.team.name })
      })
      if (canEdit) await this.loadInvitablePlayers()
      else this.setData({ inviteCandidates: [], selectedGameId: '', selectedCandidate: null, candidatesLoading: false, candidatesError: '' })
    } catch (error) {
      if (silent) {
        console.warn('战队详情静默刷新失败', error)
        return
      }
      this.setData({ loading: false, error: error.message || '战队加载失败' })
    }
  },

  onNameInput(event) {
    this.setData({ editName: event.detail.value })
  },

  async loadPublicInvitablePlayers() {
    const tournamentId = this.data.team.tournamentId
    const [registrations, teams] = await Promise.all([
      allPages((offset) => listPublicRegistrations({ tournamentId, offset, limit: 50 })),
      allPages((offset) => listTeams({ tournamentId, status: 'all', offset, limit: 50 }))
    ])
    const details = await Promise.all(teams.map((team) => getTeamDetail(team.id)))
    const memberKeys = new Set(details.flatMap((detail) => (
      detail.members.map((member) => gameKey(member.profile.gameId))
    )))
    const pendingKeys = new Set(this.data.pendingInvitations.map((invitation) => gameKey(invitation.invitee.gameId)))
    return {
      items: registrations.filter((registration) => (
        !memberKeys.has(gameKey(registration.gameId)) && !pendingKeys.has(gameKey(registration.gameId))
      ))
    }
  },

  async loadInvitablePlayers() {
    this.setData({ candidatesLoading: true, candidatesError: '' })
    try {
      let result
      try {
        result = await player.listInvitablePlayers(this.data.teamId)
      } catch (error) {
        if (error.code !== 'VALIDATION_ERROR' || !/不支持的操作/.test(error.message || '')) throw error
        result = await this.loadPublicInvitablePlayers()
      }
      const candidates = result.items.map((candidate) => ({
        ...candidate,
        avatarText: (candidate.nickname || candidate.gameId || '选').trim().charAt(0) || '选',
        positionLabel: this.data.positionLabels[candidate.position] || candidate.position
      }))
      this.setData({ inviteCandidates: candidates, candidatesLoading: false })
      this.refreshInviteView()
    } catch (error) {
      this.setData({
        inviteCandidates: [],
        visibleCandidates: [],
        selectedGameId: '',
        selectedCandidate: null,
        candidatesLoading: false,
        candidatesError: error.message || '候选选手加载失败'
      })
    }
  },

  // 重新计算筛选项和可见候选；选中的人已不在候选里（被别队邀走等）时清掉选择
  refreshInviteView() {
    const view = buildInviteView({
      candidates: this.data.inviteCandidates,
      positionRows: this.data.positionRows,
      filter: this.data.inviteFilter,
      search: this.data.inviteSearch,
      touched: Boolean(this.inviteFilterTouched)
    })
    const selected = this.data.inviteCandidates.find((item) => item.gameId === this.data.selectedGameId) || null
    this.setData({
      inviteFilters: view.filters,
      inviteFilter: view.filter,
      visibleCandidates: view.visible,
      selectedGameId: selected ? selected.gameId : '',
      selectedCandidate: selected
    })
  },

  onInviteFilterTap(event) {
    const value = event.currentTarget.dataset.value || ''
    this.inviteFilterTouched = true
    this.setData({ inviteFilter: value }, () => this.refreshInviteView())
  },

  onInviteSearch(event) {
    this.setData({ inviteSearch: event.detail.value }, () => this.refreshInviteView())
  },

  // 点选候选卡片；再点一次取消。邀请位置默认跟随对方的报名位置
  onPickCandidate(event) {
    const gameId = event.currentTarget.dataset.gameId
    const candidate = this.data.inviteCandidates.find((item) => item.gameId === gameId)
    if (!candidate) return
    if (this.data.selectedGameId === gameId) {
      this.setData({ selectedGameId: '', selectedCandidate: null })
      return
    }
    const positionIndex = this.data.positionOptions.findIndex((item) => item.value === candidate.position)
    this.setData({
      selectedGameId: gameId,
      selectedCandidate: candidate,
      ...(positionIndex >= 0 ? { invitePositionIndex: positionIndex } : {})
    })
  },

  onInvitePositionTap(event) {
    const invitePositionIndex = Number(event.currentTarget.dataset.index)
    if (!this.data.positionOptions[invitePositionIndex]) return
    this.setData({ invitePositionIndex })
  },

  async runAction(action, successText) {
    if (this.data.acting) return
    this.setData({ acting: true })
    try {
      await action()
      wx.showToast({ title: successText, icon: 'success' })
      await this.load({ silent: true })
    } catch (error) {
      wx.showModal({ title: '操作失败', content: error.message || '请稍后重试', showCancel: false })
    } finally {
      this.setData({ acting: false })
    }
  },

  saveTeamName() {
    const name = this.data.editName.trim()
    if (!name) {
      wx.showToast({ title: '请输入队名', icon: 'none' })
      return
    }
    this.runAction(
      () => player.updateMyTeam({ teamId: this.data.teamId, name }),
      '队名已保存'
    )
  },

  invitePlayer() {
    const candidate = this.data.selectedCandidate
    if (!candidate) {
      wx.showToast({ title: '请选择要邀请的选手', icon: 'none' })
      return
    }
    this.runAction(async () => {
      await player.invitePlayer({
        teamId: this.data.teamId,
        gameId: candidate.gameId,
        position: this.data.positionOptions[this.data.invitePositionIndex].value
      })
      this.setData({ selectedGameId: '', selectedCandidate: null })
    }, '邀请已发出')
  },

  cancelInvitation(event) {
    const invitationId = event.currentTarget.dataset.id
    wx.showModal({
      title: '取消邀请',
      content: '取消后，对方不能再通过这份邀请加入战队。',
      success: (modal) => {
        if (modal.confirm) this.runAction(() => player.cancelInvitation(invitationId), '邀请已取消')
      }
    })
  },

  removeMember(event) {
    const { playerId, gameId } = event.currentTarget.dataset
    wx.showModal({
      title: '移出成员',
      content: `确定将 ${gameId} 移出战队吗？`,
      success: (modal) => {
        if (modal.confirm) {
          this.runAction(() => player.removeMember({ teamId: this.data.teamId, playerId }), '成员已移出')
        }
      }
    })
  },

  leaveTeam() {
    wx.showModal({
      title: '退出战队',
      content: '退出后如需重新加入，需要再次接受有效邀请。',
      success: (modal) => {
        if (modal.confirm) this.runAction(() => player.leaveTeam(this.data.teamId), '已退出战队')
      }
    })
  },

  disbandTeam() {
    wx.showModal({
      title: '解散战队',
      content: '解散后所有成员都会退出，待处理邀请将取消，此操作不能自行撤销。',
      success: async (modal) => {
        if (!modal.confirm || this.data.acting) return
        this.setData({ acting: true })
        try {
          await player.disbandTeam(this.data.teamId)
          wx.showToast({ title: '战队已解散', icon: 'success' })
          wx.reLaunch({ url: '/pages/teams/teams' })
        } catch (error) {
          wx.showModal({ title: '解散失败', content: error.message || '请稍后重试', showCancel: false })
          this.setData({ acting: false })
        }
      }
    })
  },

  openInvitations() {
    wx.navigateTo({ url: '/pages/invitations/invitations' })
  },

  openPlayer(event) {
    const playerId = event.currentTarget.dataset.playerId
    if (!playerId) return
    const tournamentId = this.data.team && this.data.team.tournamentId
    wx.navigateTo({
      url: `/pages/player/player?id=${encodeURIComponent(playerId)}${tournamentId ? `&tournamentId=${encodeURIComponent(tournamentId)}` : ''}`
    })
  },

  // 队长把战队卡片转发到微信群招募队友；满员或已锁定时分享的是阵容
  onShareAppMessage() {
    const team = this.data.team
    const path = `/pages/team/team?id=${this.data.teamId}`
    if (!team) return { title: '社区赛事 · 战队', path }
    const missing = (team.maxMembers || 0) - (team.memberCount || 0)
    const recruiting = team.status === 'forming' && missing > 0
    return {
      title: recruiting ? `「${team.name}」还差 ${missing} 人，邀请你一起参赛` : `「${team.name}」战队阵容`,
      path
    }
  },

  goMe() {
    const tournamentId = this.data.team ? this.data.team.tournamentId : ''
    wx.navigateTo({ url: `/pages/settings/settings?tournamentId=${encodeURIComponent(tournamentId || '')}` })
  }
})
