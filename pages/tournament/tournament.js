const { getTournamentDetail, getTournamentSchedule, listPublicRegistrations } = require('../../services/public')
const { formatDateTime } = require('../../utils/format')
const { buildBracket } = require('../../utils/tournament-schedule')
const { toMatchView } = require('../../utils/match-view')
const { POSITIONS } = require('../../utils/options')
const { goTournamentAction, resolveTournamentAction } = require('../../utils/tournament-flow')

const stageLabels = { draft: '草稿', registration: '报名并组队', running: '比赛', finished: '已结束' }
const formatLabels = { round_robin: '单循环', single_elimination: '单败淘汰' }
const POSITION_LABELS = { top: '上路', jungle: '打野', mid: '中路', bot: '下路', support: '辅助' }

function positionIcon(position) {
  return POSITIONS.some((item) => item.value === position)
    ? `/assets/match/icons/position-${position}.png`
    : ''
}

// 报名名单一行：游戏 ID 为主，位置 / 段位 / 替补意愿做标签
function rosterRowOf(item) {
  const tags = []
  if (item.position) tags.push({ label: POSITION_LABELS[item.position] || item.position, icon: positionIcon(item.position) })
  if (item.currentRankLabel) tags.push({ label: item.currentRankLabel })
  if (item.willingSubstitute) tags.push({ label: '愿意替补' })
  return {
    id: item.id,
    playerId: item.playerId,
    avatarUrl: item.avatarUrl || '',
    avatarText: (item.nickname || '选').trim().charAt(0) || '选',
    title: item.gameId || item.nickname || '未命名选手',
    tags,
    meta: `${formatDateTime(item.submittedAt)} 报名`
  }
}

const ROSTER_FILTERS = [
  { value: '', label: '全部位置', icon: '' }
].concat(POSITIONS.map((item) => ({
  value: item.value,
  label: item.label,
  icon: positionIcon(item.value)
})))


function splitDateTime(value) {
  const text = formatDateTime(value)
  const index = text.indexOf(' ')
  return index > 0
    ? { date: text.slice(0, index), time: text.slice(index + 1) }
    : { date: text, time: '' }
}

Page({
  data: {
    tournamentId: '',
    loading: true,
    error: '',
    tournament: null,
    announcements: [],
    rules: [],
    typeLabel: '',
    stageLabel: '',
    rulesPublishedAt: '',
    activeTab: 'schedule',
    tabs: [
      { value: 'schedule', label: '赛程' },
      { value: 'roster', label: '名单' },
      { value: 'announcements', label: '公告' },
      { value: 'rules', label: '规则' }
    ],
    rosterRows: [],
    rosterSlots: [],
    rosterCount: 0,
    rosterLoading: false,
    rosterLoaded: false,
    rosterNextOffset: null,
    rosterFilterIndex: 0,
    rosterFilterOptions: ROSTER_FILTERS,
    stages: [],
    selectedStageId: '',
    navTitle: '',
    primaryAction: null,
    selectedStage: null,
    formatLabel: '',
    progressPercent: 0,
    matches: [],
    standings: [],
    groupSections: [],
    bracket: null,
    bracketScrollLeft: 0
  },

  onLoad(options) {
    this.setData({ tournamentId: options.id || '' })
    this.loadDetail()
  },

  // 从设置页、报名页、战队页返回时，用户状态可能已变（刚报名、刚建队），只刷新主按钮
  onShow() {
    if (this.detailLoadedAt && this.data.tournament) this.resolvePrimaryAction(this.data.tournament)
  },

  async loadDetail() {
    if (!this.data.tournamentId) {
      this.setData({ loading: false, error: '缺少赛事 ID' })
      return
    }
    this.setData({ loading: true, error: '' })
    try {
      const [detail, schedule] = await Promise.all([
        getTournamentDetail(this.data.tournamentId),
        getTournamentSchedule(this.data.tournamentId)
      ])
      const tournament = detail.tournament
      const stages = schedule.stages || []
      const currentExists = stages.some((stage) => stage.id === this.data.selectedStageId)
      const activeStage = stages.find((stage) => stage.totalCount > stage.completedCount) || stages[stages.length - 1]
      const selectedStageId = currentExists ? this.data.selectedStageId : activeStage?.id || ''
      this.setData({
        loading: false,
        navTitle: tournament.name,
        tournament: {
          ...tournament,
          registrationEndAtText: formatDateTime(tournament.registrationEndAt)
        },
        announcements: (detail.announcements || []).map((item) => ({
          ...item,
          publishedAtText: formatDateTime(item.publishedAt),
          ...splitDateTime(item.publishedAt)
        })),
        rules: tournament.rules || [],
        typeLabel: tournament.type === 'cup' ? '杯赛' : '内战',
        stageLabel: stageLabels[tournament.stage] || tournament.stage,
        rulesPublishedAt: formatDateTime(tournament.rulesPublishedAt),
        stages,
        selectedStageId
      })
      this.applyStage(selectedStageId)
      this.detailLoadedAt = Date.now()
      await this.resolvePrimaryAction(tournament)
    } catch (error) {
      this.setData({ loading: false, error: error.message || '赛事加载失败' })
    }
  },

  async resolvePrimaryAction(tournament) {
    const serial = (this.actionSerial || 0) + 1
    this.actionSerial = serial
    try {
      const action = await resolveTournamentAction(tournament)
      // 报名名单已经作为页内页签展示，不再保留"查看报名名单"按钮
      const primaryAction = action && action.key === 'registrations' ? null : action
      if (serial === this.actionSerial) this.setData({ primaryAction })
    } catch (error) {
      if (serial === this.actionSerial) this.setData({ primaryAction: null })
    }
  },

  runPrimaryAction() {
    const action = this.data.primaryAction
    if (!action) return
    if (['schedule', 'results'].includes(action.key)) {
      this.setData({ activeTab: 'schedule' })
      return
    }
    goTournamentAction(action)
  },

  applyStage(stageId) {
    const selectedStage = this.data.stages.find((stage) => stage.id === stageId) || null
    if (!selectedStage) {
      this.setData({ selectedStage: null, formatLabel: '', progressPercent: 0, matches: [], standings: [], groupSections: [], bracket: null, bracketScrollLeft: 0 })
      return
    }
    const advancement = this.data.stages.find((stage) => stage.advanceFromStageId === selectedStage.id)
    const showQualification = Boolean(advancement?.advanceTopN)
      && selectedStage.totalCount > 0
      && selectedStage.completedCount === selectedStage.totalCount
    const bracket = selectedStage.format === 'single_elimination' ? buildBracket(selectedStage) : null
    const toView = (item) => {
      const view = toMatchView(item)
      return { ...view, statusText: item.planning ? '赛程预告' : view.statusText }
    }
    const groupSections = selectedStage.format === 'round_robin' && (selectedStage.groups || []).length > 1
      ? selectedStage.groups.map((group) => ({
        groupId: group.groupId,
        name: group.name,
        matches: (group.matches || []).map(toView),
        standings: (group.standings || []).map((item) => ({
          ...item,
          qualified: showQualification && item.rank <= advancement.advanceTopN
        }))
      }))
      : []
    this.setData({
      selectedStage,
      formatLabel: `${formatLabels[selectedStage.format] || '公开赛程'}${selectedStage.planning ? ' · 赛程预告' : ''}`,
      progressPercent: selectedStage.totalCount > 0
        ? Math.round(selectedStage.completedCount / selectedStage.totalCount * 100)
        : 0,
      matches: groupSections.length ? [] : selectedStage.matches.map(toView),
      standings: groupSections.length ? [] : selectedStage.standings.map((item) => ({
        ...item,
        qualified: showQualification && item.rank <= advancement.advanceTopN
      })),
      groupSections,
      bracket,
      bracketScrollLeft: 0
    })
    if (bracket?.rounds.length) {
      const activeCard = bracket.cards.find((card) => card.statusText !== '已完成')
      const roundNo = activeCard?.roundNo || bracket.rounds[bracket.rounds.length - 1].roundNo
      this.scrollToRound(roundNo)
    }
  },

  onTabChange(event) {
    const activeTab = event.currentTarget.dataset.tab
    this.setData({ activeTab })
    if (activeTab === 'roster' && !this.data.rosterLoaded && !this.data.rosterLoading) {
      this.loadRoster(false)
    }
  },

  // 报名名单：按位置筛选 + 分页，数据与报名页的公开名单一致
  async loadRoster(append) {
    if (!this.data.tournamentId || this.data.rosterLoading) return
    this.setData({ rosterLoading: true })
    try {
      const position = this.data.rosterFilterOptions[this.data.rosterFilterIndex].value
      const result = await listPublicRegistrations({
        tournamentId: this.data.tournamentId,
        position: position || undefined,
        offset: append ? this.data.rosterNextOffset : 0,
        limit: 20
      })
      const counts = result.positionCounts || {}
      const slots = POSITIONS.map((item) => ({
        ...item,
        icon: positionIcon(item.value),
        count: counts[item.value] || 0,
        limit: (result.tournament && result.tournament.slots && result.tournament.slots[item.value]) || 0
      }))
      const rows = (append ? this.data.rosterRows : []).concat((result.items || []).map(rosterRowOf))
      this.setData({
        rosterLoaded: true,
        rosterRows: rows,
        rosterSlots: slots,
        rosterCount: Object.keys(counts).reduce((total, key) => total + (Number(counts[key]) || 0), 0),
        rosterNextOffset: result.nextOffset
      })
    } catch (error) {
      wx.showToast({ title: error.message || '名单加载失败', icon: 'none' })
    } finally {
      this.setData({ rosterLoading: false })
    }
  },

  onRosterFilter(event) {
    const rosterFilterIndex = Number(event.currentTarget.dataset.index)
    if (rosterFilterIndex === this.data.rosterFilterIndex) return
    this.setData({ rosterFilterIndex }, () => this.loadRoster(false))
  },

  onRosterMore() {
    if (this.data.rosterNextOffset !== null) this.loadRoster(true)
  },

  openRosterPlayer(event) {
    const item = event.detail && event.detail.item
    if (!item || !item.playerId) return
    wx.navigateTo({
      url: `/pages/player/player?id=${encodeURIComponent(item.playerId)}&tournamentId=${encodeURIComponent(this.data.tournamentId)}`
    })
  },

  onStageChange(event) {
    const stageId = event.currentTarget.dataset.id
    if (!stageId || stageId === this.data.selectedStageId) return
    this.setData({ selectedStageId: stageId })
    this.applyStage(stageId)
  },

  onRoundChange(event) {
    this.scrollToRound(Number(event.currentTarget.dataset.roundNo))
  },

  scrollToRound(roundNo) {
    const round = this.data.bracket?.rounds.find((item) => item.roundNo === roundNo)
    if (!round) return
    const windowInfo = wx.getWindowInfo ? wx.getWindowInfo() : wx.getSystemInfoSync()
    const bracketScrollLeft = Math.max(0, Math.round((round.left - 24) * windowInfo.windowWidth / 750))
    this.setData({ bracketScrollLeft })
  },

  openMatch(event) {
    const id = event.detail && event.detail.id ? event.detail.id : event.currentTarget.dataset.id
    const match = this.data.selectedStage?.matches.find((item) => item.id === id)
    if (match?.planning) return
    if (id) wx.navigateTo({ url: `/pages/match/match?id=${id}` })
  },

  onShareAppMessage() {
    const name = this.data.tournament?.name || '社区赛事'
    return {
      title: `${name} · 赛程与积分`,
      path: `/pages/tournament/tournament?id=${this.data.tournamentId}`
    }
  }
})
