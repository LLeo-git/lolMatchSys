const { listPlayers } = require('../../services/public')
const invitationBadge = require('../../utils/invitation-badge')
const { POSITIONS } = require('../../utils/options')
const { formatMetric } = require('../../utils/format')
const { shouldSilentRefreshList } = require('../../utils/page-refresh')

function positionIcon(position) {
  return POSITIONS.some((item) => item.value === position)
    ? `/assets/match/icons/position-${position}.png`
    : ''
}

Page({
  data: {
    loading: true,
    loadingMore: false,
    error: '',
    empty: false,
    items: [],
    rows: [],
    nextOffset: null,
    total: 0,
    search: '',
    position: '',
    positionIndex: 0,
    positionOptions: [
      { value: '', label: '全部位置', icon: '' },
      ...POSITIONS.map((position) => ({ ...position, icon: positionIcon(position.value) }))
    ]
  },

  onShow() {
    const tabBar = this.getTabBar && this.getTabBar()
    if (tabBar) tabBar.setData({ selected: 3 })
    invitationBadge.sync(this)
    // 首次进入完整加载；之后回到选手页不再闪骨架屏，数据过期且没翻页时才静默刷新
    if (!this.loadedAt) {
      this.load()
      return
    }
    if (shouldSilentRefreshList(this.loadedAt, this.data.items.length)) this.load({ silent: true })
  },

  // silent：静默刷新，不显示骨架屏，失败时保留现有内容
  async load(options) {
    const silent = Boolean(options && options.silent === true)
    if (!silent) this.setData({ loading: true, error: '', empty: false })
    try {
      const result = await listPlayers({
        position: this.data.position,
        search: this.data.search.trim(),
        limit: 20
      })
      const items = result.items.map((item) => this.mapPlayer(item))
      this.loadedAt = Date.now()
      this.setData({
        loading: false,
        error: '',
        items,
        rows: items.map((item) => this.toRow(item)),
        total: result.total,
        nextOffset: result.nextOffset,
        empty: result.items.length === 0
      })
      return true
    } catch (error) {
      if (silent) {
        console.warn('选手静默刷新失败', error)
        return false
      }
      this.setData({ loading: false, error: error.message || '选手加载失败' })
    }
  },

  // 下拉刷新：静默重拉，失败时保留现有内容并提示
  async onPullDownRefresh() {
    const ok = await this.load({ silent: true })
    wx.stopPullDownRefresh()
    if (ok === false) wx.showToast({ title: '刷新失败，请稍后重试', icon: 'none' })
  },

  mapPlayer(item) {
    const games = item.stats.games || 0
    const wins = item.stats.wins || 0
    const losses = item.stats.losses || 0
    return {
      ...item,
      avatarText: (item.profile.nickname || '选').trim().charAt(0) || '选',
      avatarUrl: item.profile.avatarUrl || '',
      positionLabel: (POSITIONS.find((position) => position.value === item.primaryPosition) || {}).label || '未设置位置',
      gamesText: `出场 ${games} · 胜 ${wins} · 负 ${losses}`,
      kdaText: `${formatMetric(item.stats.kills)} / ${formatMetric(item.stats.deaths)} / ${formatMetric(item.stats.assists)}`,
      damageText: formatMetric(item.stats.damage),
      goldText: formatMetric(item.stats.gold),
      winRateText: games > 0 ? `${Math.round((wins / games) * 100)}%` : '',
      recordText: games > 0 ? `${wins} 胜 ${losses} 负` : '暂无对局'
    }
  },

  toRow(item) {
    const tags = []
    if (item.primaryPosition) tags.push({ label: item.positionLabel, icon: positionIcon(item.primaryPosition) })
    if (item.profile.currentRankLabel) tags.push({ label: item.profile.currentRankLabel })
    if (item.hasAppeared) tags.push({ label: '已出场', dot: '#0F766E' })
    return {
      id: item.id,
      avatarUrl: item.avatarUrl,
      avatarText: item.avatarText,
      title: item.profile.nickname || item.profile.gameId || '未命名选手',
      tags,
      meta: item.profile.gameId || '',
      statValue: item.winRateText,
      statLabel: item.winRateText ? item.recordText : ''
    }
  },

  onSearchInput(event) {
    this.setData({ search: event.detail.value })
  },

  onPositionTap(event) {
    const positionIndex = Number(event.currentTarget.dataset.index)
    const option = this.data.positionOptions[positionIndex]
    if (!option || positionIndex === this.data.positionIndex) return
    this.setData({ positionIndex, position: option.value }, () => this.load())
  },

  openPlayer(event) {
    const detail = event.detail && event.detail.item
    const id = detail ? detail.id : event.currentTarget.dataset.id
    if (id) wx.navigateTo({ url: `/pages/player/player?id=${encodeURIComponent(id)}` })
  },

  async loadMore() {
    if (this.data.nextOffset === null || this.data.loadingMore) return
    this.setData({ loadingMore: true })
    try {
      const result = await listPlayers({
        position: this.data.position,
        search: this.data.search.trim(),
        offset: this.data.nextOffset,
        limit: 20
      })
      const items = this.data.items.concat(result.items.map((item) => this.mapPlayer(item)))
      this.setData({
        items,
        rows: items.map((item) => this.toRow(item)),
        nextOffset: result.nextOffset
      })
    } catch (error) {
      wx.showToast({ title: error.message || '加载失败', icon: 'none' })
    } finally {
      this.setData({ loadingMore: false })
    }
  }
})
