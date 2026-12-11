const { getHomePortal, getHomeSummary, listPlayers } = require('../../services/public')
const invitationBadge = require('../../utils/invitation-badge')
const liveAuction = require('../../utils/live-auction')
const { formatDateTime } = require('../../utils/format')
const { toMatchView } = require('../../utils/match-view')
const { POSITIONS } = require('../../utils/options')
const { championIcon } = require('../../utils/game-assets')
const { championName } = require('../../utils/champion-names')

const stageLabels = { draft: '草稿', registration: '报名并组队', running: '比赛中', finished: '已结束' }
const phaseText = { live: '进行中', soon: '尚未开赛', done: '已完成' }

function pad(value) {
  return String(value).padStart(2, '0')
}

function countdownText(target) {
  const diff = Date.parse(target) - Date.now()
  if (!Number.isFinite(diff)) return ''
  if (diff <= 0) return '即将开始'
  const total = Math.floor(diff / 1000)
  return `${pad(Math.floor(total / 3600))}:${pad(Math.floor((total % 3600) / 60))}:${pad(total % 60)}`
}

function toScheduleView(item) {
  const view = toMatchView(item)
  return {
    ...view,
    statusType: item.planning ? 'todo' : item.phase === 'live' ? 'live' : item.phase === 'done' ? 'done' : 'todo',
    statusText: item.planning ? '赛程预告' : phaseText[item.phase] || view.statusText
  }
}

function standingGroupsOf(standings) {
  if (!standings) return []
  const advanceTopN = standings.advanceTopN || 0
  return standings.groups.map((group) => ({
    groupId: group.groupId,
    name: group.name,
    rows: group.rows.map((row) => ({
      ...row,
      advance: advanceTopN > 0 && row.rank <= advanceTopN
    }))
  }))
}

function formatHours(durationMs) {
  const hours = (Number(durationMs) || 0) / 3600000
  return hours.toFixed(1)
}

// 全站累计：与当前选中赛事无关，切换赛事时保持不变
function communityStatsOf(community) {
  if (!community) return []
  return [
    { label: '已打对局', value: String(community.games || 0), suffix: '局' },
    { label: '游戏时长', value: formatHours(community.durationMs), suffix: '小时' },
    { label: '已办杯赛', value: String(community.cupCount || 0), suffix: '场' },
    { label: '已办内战', value: String(community.internalCount || 0), suffix: '场' }
  ]
}

// —— 站内数据：社区之最 + 选手墙（全部来自已发布对局的选手累计）——
const HUB_METRICS = [
  { key: 'kills', label: '击杀王', unit: '总击杀' },
  { key: 'assists', label: '助攻王', unit: '总助攻' },
  { key: 'damagePerMinute', label: '分均输出', unit: '伤害/分' },
  { key: 'visionPerGame', label: '视野王', unit: '视野/场' }
]

function compactNumber(value) {
  const num = Number(value) || 0
  return num >= 10000 ? `${(num / 10000).toFixed(1)}万` : String(num)
}

function playerName(item) {
  return item.profile.nickname || item.profile.gameId || '匿名选手'
}

function avatarTextOf(item) {
  return (item.profile.nickname || '选').trim().charAt(0) || '选'
}

// 分均输出需要时长、视野得分需要场次，缺数据时一律按 0 处理，不参与榜首
function hubValues(stats) {
  const games = Number(stats.games) || 0
  const minutes = Number(stats.minutes) || 0
  return {
    kills: Number(stats.kills) || 0,
    assists: Number(stats.assists) || 0,
    damagePerMinute: minutes > 0 ? (Number(stats.damageTimed) || 0) / minutes : 0,
    visionPerGame: games > 0 ? (Number(stats.vision) || 0) / games : 0
  }
}

function hubValueText(key, value) {
  if (key === 'damagePerMinute') return String(Math.round(value))
  if (key === 'visionPerGame') return value.toFixed(1)
  return compactNumber(value)
}

// 近 7 天有对局就按本周口径排榜，否则退回总榜
function leadersOf(items) {
  const weekPool = items.filter((item) => item.stats && item.stats.week && (item.stats.week.games || 0) > 0)
  const useWeek = weekPool.length > 0
  const pool = (useWeek ? weekPool : items.filter((item) => item.stats && (item.stats.games || 0) > 0))
    .map((item) => ({ item, values: hubValues(useWeek ? item.stats.week : item.stats) }))
  const leaders = HUB_METRICS.map((metric) => {
    let best = null
    pool.forEach((entry) => {
      const value = entry.values[metric.key] || 0
      if (value > 0 && (!best || value > best.value)) best = { item: entry.item, value }
    })
    if (!best) return null
    return {
      key: metric.key,
      label: metric.label,
      unit: metric.unit,
      value: hubValueText(metric.key, best.value),
      id: best.item.id,
      nickname: playerName(best.item),
      avatarUrl: best.item.profile.avatarUrl || '',
      avatarText: avatarTextOf(best.item)
    }
  }).filter(Boolean)
  return { leaders, useWeek }
}

// 选手墙 = 胜率榜：按胜率降序，同胜率看场次，最多 5 位
// 先只取满 3 场的选手，避免 1 场 100% 霸榜；样本不足时退回全量
const WALL_MIN_GAMES = 3

function playerWallOf(items) {
  const pool = items
    .filter((item) => item.stats && (item.stats.games || 0) > 0)
    .map((item) => {
      const games = item.stats.games || 0
      const wins = item.stats.wins || 0
      return {
        item,
        games,
        wins,
        rate: wins / games
      }
    })
  const qualified = pool.filter((entry) => entry.games >= WALL_MIN_GAMES)
  return (qualified.length ? qualified : pool)
    .sort((left, right) => right.rate - left.rate || right.games - left.games)
    .slice(0, 5)
    .map((entry) => {
      const item = entry.item
      const position = POSITIONS.find((option) => option.value === item.primaryPosition)
      return {
        id: item.id,
        nickname: playerName(item),
        gameId: item.profile.gameId || '',
        avatarUrl: item.profile.avatarUrl || '',
        avatarText: avatarTextOf(item),
        winRateText: `${Math.round(entry.rate * 100)}%`,
        recordText: `${entry.wins} 胜 ${entry.games - entry.wins} 负`,
        rankText: item.profile.currentRankLabel || '未定级',
        positionText: position ? position.label : '未设位置',
        positionIcon: position ? `/assets/match/icons/position-${position.value}.png` : '',
        champions: (item.stats.champions || []).map((champion) => {
          const name = championName(champion) || champion
          return {
            key: champion,
            icon: championIcon(champion, null),
            name,
            initial: name.trim().charAt(0) || '?'
          }
        })
      }
    })
}

function eyebrowOf(tournament, withStage) {
  if (!tournament) return ''
  const parts = [
    tournament.categoryLabel,
    tournament.edition ? `第 ${tournament.edition} 届` : '',
    tournament.seasonLabel
  ]
  // 卡片里的阶段由步进条表达，横幅上的 eyebrow 只留赛事属性，避免重复
  if (withStage !== false) parts.push(stageLabels[tournament.stage] || tournament.stage)
  return parts.filter(Boolean).join(' · ')
}

function tournamentView(tournament) {
  return {
    tournament,
    eyebrow: eyebrowOf(tournament)
  }
}

// 横滑卡片：每场赛事一张，数据来自该赛事的 summary 缓存
// swiper 必须定高，卡片内容节奏固定，所以高度是常量而不是逐卡累加
const CARD_HEIGHT = { base: 420 }
// 首页聚合很重：30 秒内回到首页不再重新拉取，只把倒计时接回去
const PORTAL_FRESH_MS = 30 * 1000

const STATUS_LABEL = { registration: '报名中', running: '比赛进行中', finished: '已结束', draft: '筹备中' }
const STATUS_KEY = { registration: 'reg', running: 'run', finished: 'done', draft: 'idle' }

// 没有"下一场"时，按真实进度给一句准确的说明，不要一律写"待安排"
function scheduleFootOf(hero, nextMatch) {
  if (nextMatch) return ''
  const schedule = (hero && hero.schedule) || {}
  const total = Number(schedule.total) || 0
  const done = Number(schedule.done) || 0
  const draft = Number(schedule.draft) || 0
  if (draft > 0 && total === 0) return `赛程已编排 · ${draft} 场待发布`
  if (total > done) return `还有 ${total - done} 场待进行`
  if (total > 0) return `已完赛 ${total} 场`
  return '赛程待安排'
}

function cardViewOf(option, summary) {
  const tournament = (summary && summary.tournament) || option
  const hero = summary && summary.hero ? summary.hero : null
  const nextMatch = hero && hero.nextMatch ? hero.nextMatch : null
  const stage = tournament.stage || 'draft'
  const steps = (hero && hero.stageSteps) || []
  const finished = stage === 'finished'
  return {
    id: option.id,
    name: option.name,
    eyebrow: eyebrowOf(tournament, false),
    editionText: tournament.edition ? `第 ${tournament.edition} 届` : '',
    ready: Boolean(hero),
    statusText: STATUS_LABEL[stage] || STATUS_LABEL.draft,
    statusKey: STATUS_KEY[stage] || 'idle',
    // 已结束就让整条进度走满，不再留一段"进行中"的浅色段
    parts: steps.map((step) => ({
      key: step.key,
      label: step.label,
      state: finished ? 'done' : step.state
    })),
    stageNo: finished
      ? steps.length
      : steps.filter((step) => step.state === 'done').length + (steps.some((step) => step.state === 'now') ? 1 : 0),
    stageCount: steps.length,
    teamText: String(hero ? hero.teamCount : 0),
    regText: hero ? `${hero.registration.used}/${hero.registration.total}` : '0/0',
    matchText: hero ? `${hero.schedule.done}/${hero.schedule.total}` : '0/0',
    deadlineText: stage === 'registration' && tournament.registrationEndAt
      ? `截止 ${formatDateTime(tournament.registrationEndAt).slice(5)}`
      : '',
    nextText: nextMatch
      ? `${nextMatch.homeTeamName} vs ${nextMatch.awayTeamName}${nextMatch.bestOf ? ` · BO${nextMatch.bestOf}` : ''}`
      : '',
    nextTime: nextMatch ? formatDateTime(nextMatch.scheduledAt).slice(5) : '',
    footText: scheduleFootOf(hero, nextMatch)
  }
}

function standingsView(standings, requestedIndex) {
  const standingGroups = standingGroupsOf(standings)
  // 没有任何已开赛的对局（内战、纯淘汰赛、未开赛的小组赛）就不展示积分模块
  const hasPoints = standingGroups.some((group) => group.rows.some((row) => row.played > 0))
  if (!hasPoints) {
    return { standings: null, standingGroups: [], activeGroupIndex: 0, standingRows: [] }
  }
  const activeGroupIndex = Math.min(requestedIndex, Math.max(standingGroups.length - 1, 0))
  return {
    standings,
    standingGroups,
    activeGroupIndex,
    standingRows: standingGroups[activeGroupIndex].rows
  }
}

Page({
  data: {
    loading: true,
    error: '',
    empty: false,
    pendingInvitationCount: 0,
    liveAuctionSession: null,
    switching: false,
    tournament: null,
    tournamentOptions: [],
    activeTournamentId: '',
    eyebrow: '',
    cards: [],
    activeCardIndex: 0,
    cardHeight: CARD_HEIGHT.base,
    communityStats: [],
    hubTitle: '本周之最',
    leaders: [],
    playerWall: [],
    countdown: '',
    scheduleFilters: [],
    activeFilter: 'all',
    matches: [],
    standings: null,
    standingGroups: [],
    activeGroupIndex: 0,
    standingRows: []
  },

  onLoad() {
    this.summaryCache = {}
    this.switchSerial = 0
    this.portalLoadedAt = 0
    this.lastCountdownTarget = ''
  },

  onShow() {
    const tabBar = this.getTabBar && this.getTabBar()
    if (tabBar) tabBar.setData({ selected: 0 })
    invitationBadge.sync(this).then((count) => {
      if (count !== this.data.pendingInvitationCount) this.setData({ pendingInvitationCount: count })
    })
    this.syncLiveAuction()
    // 30 秒内已经加载过：只把倒计时接回去，不再拉一次全量聚合
    if (this.data.tournament && Date.now() - (this.portalLoadedAt || 0) < PORTAL_FRESH_MS) {
      this.countdownTarget = this.lastCountdownTarget || ''
      this.startCountdown(this.countdownTarget)
      return
    }
    // 已有内容时静默刷新，避免每次回到首页都闪骨架屏
    this.loadPortal({ silent: Boolean(this.data.tournament || this.data.matches.length) })
  },

  onHide() {
    this.stopCountdown(true)
  },

  onUnload() {
    this.stopCountdown(true)
  },

  // 只写入真正变化的字段，避免列表与卡片无谓重渲染
  applyPatch(next) {
    const patch = {}
    Object.keys(next).forEach((key) => {
      if (JSON.stringify(next[key]) !== JSON.stringify(this.data[key])) patch[key] = next[key]
    })
    if (Object.keys(patch).length) this.setData(patch)
  },

  async loadPortal(options) {
    const silent = Boolean(options && options.silent)
    if (!silent) this.setData({ loading: true, error: '' })
    try {
      const portal = await getHomePortal(this.data.activeTournamentId)
      const tournament = portal.tournament || null
      const hero = portal.hero || null
      const scheduleFilters = (portal.schedule.filters || []).map((filter) => ({
        ...filter,
        views: (filter.items || []).map(toScheduleView)
      }))
      const active = scheduleFilters.find((filter) => filter.key === this.data.activeFilter) || scheduleFilters[0]
      const options = portal.tournamentOptions || []
      const activeId = tournament ? tournament.id : ''
      this.applyPatch({
        loading: false,
        empty: !tournament,
        activeTournamentId: activeId,
        tournamentOptions: options,
        scheduleFilters,
        matches: active ? active.views : [],
        communityStats: communityStatsOf(portal.community || null),
        activeCardIndex: Math.max(options.findIndex((option) => option.id === activeId), 0),
        ...tournamentView(tournament),
        ...standingsView(portal.standings || null, this.data.activeGroupIndex)
      })
      this.syncCountdown(hero && hero.nextMatch ? hero.nextMatch.scheduledAt : '')
      if (tournament) {
        this.summaryCache[tournament.id] = { tournament, hero, standings: portal.standings || null }
      }
      this.refreshCards()
      this.prefetchSummaries(options, activeId)
      this.portalLoadedAt = Date.now()
      if (!silent || !this.hubLoaded) {
        this.hubLoaded = true
        this.loadHub()
      }
    } catch (error) {
      if (silent && this.data.tournament) {
        wx.showToast({ title: error.message || '刷新失败', icon: 'none' })
        return
      }
      this.stopCountdown(true)
      this.setData({ loading: false, error: error.message || '内容加载失败' })
    }
  },

  // 站内数据是增强模块：单独取数，失败时静默降级，不影响首页主体
  async loadHub() {
    if (this.hubLoading) return
    this.hubLoading = true
    try {
      const result = await listPlayers({ offset: 0, limit: 100 })
      const items = result.items || []
      const hub = leadersOf(items)
      this.applyPatch({
        leaders: hub.leaders,
        hubTitle: hub.useWeek ? '本周之最' : '社区之最',
        playerWall: playerWallOf(items)
      })
    } catch (error) {
      this.applyPatch({ leaders: [], playerWall: [] })
    } finally {
      this.hubLoading = false
    }
  },

  openPlayers() {
    wx.switchTab({ url: '/pages/players/players' })
  },

  openPlayer(event) {
    const id = event.currentTarget.dataset.id
    if (id) wx.navigateTo({ url: `/pages/player/player?id=${encodeURIComponent(id)}` })
  },

  selectFilter(event) {
    const activeFilter = event.currentTarget.dataset.key || 'all'
    const filter = this.data.scheduleFilters.find((item) => item.key === activeFilter)
    this.applyPatch({ activeFilter, matches: filter ? filter.views : [] })
  },

  resetFilter() {
    const filter = this.data.scheduleFilters.find((item) => item.key === 'all')
    this.applyPatch({ activeFilter: 'all', matches: filter ? filter.views : [] })
  },

  selectGroup(event) {
    const activeGroupIndex = Number(event.currentTarget.dataset.index) || 0
    const group = this.data.standingGroups[activeGroupIndex]
    this.applyPatch({ activeGroupIndex, standingRows: group ? group.rows : [] })
  },

  // 顶部 chip / 横滑切换都走这里：按卡片下标对齐，再切换赛事数据
  selectTournament(event) {
    const id = event.currentTarget.dataset.id
    const index = this.data.cards.findIndex((card) => card.id === id)
    if (index < 0) return
    this.switchToIndex(index)
  },

  onCardChange(event) {
    const index = Number(event.detail.current) || 0
    if (index === this.data.activeCardIndex) return
    this.switchToIndex(index)
  },

  // 切换赛事：先看缓存立即渲染，再后台校验；无缓存时先拉数据
  async switchToIndex(index) {
    const card = this.data.cards[index]
    if (!card) return
    if (index !== this.data.activeCardIndex) {
      this.applyPatch({ activeCardIndex: index })
    }
    if (card.id === this.data.activeTournamentId) return
    const serial = (this.switchSerial || 0) + 1
    this.switchSerial = serial
    const cached = this.summaryCache[card.id]
    if (cached) {
      this.setData({ switching: false })
      this.applySummary(card.id, cached)
      this.refreshSummary(card.id, serial)
      return
    }
    this.setData({ switching: true })
    try {
      const summary = await getHomeSummary(card.id)
      this.summaryCache[card.id] = summary
      this.refreshCards()
      if (serial !== this.switchSerial) return
      this.applySummary(card.id, summary)
    } catch (error) {
      wx.showToast({ title: error.message || '切换失败', icon: 'none' })
    } finally {
      if (serial === this.switchSerial) this.setData({ switching: false })
    }
  },

  // 用缓存重建每张横滑卡片，缓存没到的先显示占位
  refreshCards() {
    const cards = (this.data.tournamentOptions || [])
      .map((option) => cardViewOf(option, this.summaryCache[option.id]))
    this.applyPatch({ cards, cardHeight: CARD_HEIGHT.base })
  },

  openCard(event) {
    const id = event.currentTarget.dataset.id
    if (id) wx.navigateTo({ url: `/pages/tournament/tournament?id=${id}` })
  },

  applySummary(id, summary) {
    const tournament = summary.tournament || null
    const hero = summary.hero || null
    this.applyPatch({
      activeTournamentId: id,
      ...tournamentView(tournament),
      ...standingsView(summary.standings || null, 0)
    })
    this.syncCountdown(hero && hero.nextMatch ? hero.nextMatch.scheduledAt : '')
  },

  async refreshSummary(id, serial) {
    try {
      const summary = await getHomeSummary(id)
      this.summaryCache[id] = summary
      this.refreshCards()
      if (serial !== this.switchSerial || id !== this.data.activeTournamentId) return
      this.applySummary(id, summary)
    } catch (error) {
      // 后台校验失败不打扰用户，保留已渲染内容
    }
  },

  // 首屏加载后把其他赛事的首屏数据预取进内存，切换时零等待
  prefetchSummaries(options, currentId) {
    (options || [])
      .filter((option) => option.id && option.id !== currentId)
      .slice(0, 6)
      .forEach((option) => {
        if (this.summaryCache[option.id]) return
        getHomeSummary(option.id)
          .then((summary) => {
            this.summaryCache[option.id] = summary
            this.refreshCards()
          })
          .catch(() => {})
      })
  },

  syncCountdown(target) {
    const next = target || ''
    // 目标单独留一份：onHide 会清掉 countdownTarget，回来时靠它把倒计时接回去
    this.lastCountdownTarget = next
    if (next === this.countdownTarget) return
    this.countdownTarget = next
    this.startCountdown(next)
  },

  startCountdown(target) {
    this.stopCountdown()
    if (!target) {
      this.setData({ countdown: '' })
      return
    }
    const tick = () => this.setData({ countdown: countdownText(target) })
    tick()
    this.countdownTimer = setInterval(tick, 1000)
  },

  // resetTarget：离开页面或加载失败时连目标一起清掉，
  // 否则回来后 syncCountdown 发现目标没变会直接 return，倒计时不再重启
  stopCountdown(resetTarget) {
    if (this.countdownTimer) {
      clearInterval(this.countdownTimer)
      this.countdownTimer = null
    }
    if (resetTarget) this.countdownTarget = null
  },

  shareTitle() {
    const name = this.data.tournament && this.data.tournament.name
    return name ? `${name} · 报名、赛程与战绩` : '社区赛事 · 报名、赛程与战绩'
  },

  onShareAppMessage() {
    return { title: this.shareTitle(), path: '/pages/index/index' }
  },

  // 朋友圈打开的是单页模式：需要在云开发控制台开启「未登录用户访问权限」，否则首页数据拉不到
  onShareTimeline() {
    return { title: this.shareTitle(), query: '' }
  },

  openInvitations() {
    wx.navigateTo({ url: '/pages/invitations/invitations' })
  },

  // 拍卖进行中：首页顶部显示直播入口
  syncLiveAuction() {
    const tournamentId = this.data.tournament && this.data.tournament.id
    liveAuction.find(tournamentId).then((session) => {
      const liveAuctionSession = session
        ? { id: session.id, name: session.name || '选手拍卖', phase: session.status === 'dark_auction' ? '暗标' : '明标', paused: Boolean(session.pausedAt) }
        : null
      const current = this.data.liveAuctionSession
      if (JSON.stringify(current) !== JSON.stringify(liveAuctionSession)) this.setData({ liveAuctionSession })
    })
  },

  openLiveAuction() {
    const session = this.data.liveAuctionSession
    if (session) wx.navigateTo({ url: `/pages/auction/auction?sessionId=${encodeURIComponent(session.id)}` })
  },

  openTournament() {
    const tournament = this.data.tournament
    if (tournament) wx.navigateTo({ url: `/pages/tournament/tournament?id=${tournament.id}` })
  },

  openMatch(event) {
    const id = event.detail && event.detail.id ? event.detail.id : event.currentTarget.dataset.id
    const item = this.data.matches.find((match) => match.id === id)
    if (item && item.planning) {
      wx.showToast({ title: '赛程预告，战队待定', icon: 'none' })
      return
    }
    if (id) wx.navigateTo({ url: `/pages/match/match?id=${id}` })
  },

  openSchedule() {
    wx.switchTab({ url: '/pages/schedule/schedule' })
  },

  scrollToStandings() {
    wx.pageScrollTo({ selector: '#home-standings', duration: 300 })
  }
})
