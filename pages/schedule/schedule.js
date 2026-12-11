const { getHome, listMatches } = require('../../services/public')
const invitationBadge = require('../../utils/invitation-badge')
const { toMatchView, groupByDay } = require('../../utils/match-view')
const { shouldSilentRefreshList } = require('../../utils/page-refresh')

Page({
  data: {
    loading: true,
    loadingMore: false,
    error: '',
    empty: false,
    filterType: 'all',
    typeFilters: [
      { value: 'all', label: '全部' },
      { value: 'internal', label: '内战' },
      { value: 'cup', label: '杯赛' }
    ],
    allTournaments: [],
    tournament: null,
    tournamentOptions: [],
    tournamentIndex: 0,
    headerTitle: '全部公开赛程',
    headerSubtitle: '所有公开赛事',
    items: [],
    groups: [],
    nextOffset: null
  },

  onShow() {
    const tabBar = this.getTabBar && this.getTabBar()
    if (tabBar) tabBar.setData({ selected: 1 })
    invitationBadge.sync(this)
    // 首次进入完整加载；之后回到赛程不再闪骨架屏，数据过期且没翻页时才静默刷新
    if (!this.loadedAt) {
      this.load()
      return
    }
    if (shouldSilentRefreshList(this.loadedAt, this.data.items.length)) this.load({ silent: true })
  },

  // 下拉刷新：静默重拉，失败时保留现有内容并提示
  async onPullDownRefresh() {
    const ok = await this.load({ silent: true })
    wx.stopPullDownRefresh()
    if (ok === false) wx.showToast({ title: '刷新失败，请稍后重试', icon: 'none' })
  },

  matchQuery(offset) {
    const query = { offset, limit: 20 }
    if (this.data.filterType !== 'all' && this.data.tournament) query.tournamentId = this.data.tournament.id
    return query
  },

  // silent：静默刷新，不显示骨架屏，失败时保留现有内容
  async load(options) {
    const silent = Boolean(options && options.silent === true)
    if (!silent) this.setData({ loading: true, error: '', empty: false })
    try {
      const home = await getHome()
      const allTournaments = Array.isArray(home.tournamentOptions) ? home.tournamentOptions : []
      const filterType = this.data.filterType
      const tournamentOptions = filterType === 'all'
        ? []
        : allTournaments.filter((item) => item.type === filterType)
      const currentIndex = tournamentOptions.findIndex((item) => item.id === this.data.tournament?.id)
      const tournamentIndex = currentIndex >= 0 ? currentIndex : 0
      const tournament = tournamentOptions[tournamentIndex] || null
      const headerTitle = filterType === 'all'
        ? '全部公开赛程'
        : tournament ? tournament.name : filterType === 'internal' ? '内战赛程' : '杯赛赛程'
      const headerSubtitle = filterType === 'all'
        ? '所有公开赛事'
        : filterType === 'internal' ? '内战' : '杯赛'
      this.setData({
        allTournaments,
        tournamentOptions,
        tournamentIndex,
        tournament,
        headerTitle,
        headerSubtitle
      })
      if (filterType !== 'all' && !tournament) {
        this.loadedAt = Date.now()
        this.setData({ loading: false, empty: true, items: [], groups: [], nextOffset: null })
        return
      }
      const result = await listMatches(this.matchQuery(0))
      const items = result.items.map((item) => toMatchView(item))
      this.loadedAt = Date.now()
      this.setData({
        loading: false,
        error: '',
        items,
        groups: groupByDay(items),
        nextOffset: result.nextOffset,
        empty: items.length === 0
      })
      return true
    } catch (error) {
      if (silent) {
        console.warn('赛程静默刷新失败', error)
        return false
      }
      this.setData({ loading: false, error: error.message || '赛程加载失败' })
    }
  },

  onTypeChange(event) {
    const filterType = event.currentTarget.dataset.type
    if (!['all', 'internal', 'cup'].includes(filterType) || filterType === this.data.filterType) return
    this.setData({ filterType, tournament: null, tournamentIndex: 0 }, () => this.load())
  },

  onTournamentChange(event) {
    const tournamentIndex = Number(event.detail.value)
    const tournament = this.data.tournamentOptions[tournamentIndex]
    if (!tournament || tournament.id === this.data.tournament?.id) return
    this.setData({ tournamentIndex, tournament }, () => this.load())
  },

  openMatch(event) {
    const id = event.detail && event.detail.id ? event.detail.id : event.currentTarget.dataset.id
    const item = this.data.items.find((match) => match.id === id)
    if (item && item.planning) {
      wx.showToast({ title: '赛程预告，战队待定', icon: 'none' })
      return
    }
    if (id) wx.navigateTo({ url: `/pages/match/match?id=${id}` })
  },

  async loadMore() {
    if (this.data.nextOffset === null || this.data.loadingMore) return
    this.setData({ loadingMore: true })
    try {
      const result = await listMatches(this.matchQuery(this.data.nextOffset))
      const items = this.data.items.concat(result.items.map((item) => toMatchView(item)))
      this.setData({
        items,
        groups: groupByDay(items),
        nextOffset: result.nextOffset
      })
    } catch (error) {
      wx.showToast({ title: error.message || '加载失败', icon: 'none' })
    } finally {
      this.setData({ loadingMore: false })
    }
  }
})
