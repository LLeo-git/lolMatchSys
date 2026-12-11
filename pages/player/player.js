const { getPlayerDetail } = require('../../services/public')
const { POSITIONS } = require('../../utils/options')
const { formatDateTime, formatMetric } = require('../../utils/format')
const { championName } = require('../../utils/champion-names')
const { championIcon, itemIcon, remoteChampionIcon } = require('../../utils/game-assets')

// 能力雷达六维：全部是「均 / 率」，不受出场次数影响，可以和同位置任何人对标
const RADAR_DIMENSIONS = [
  { key: 'dpm', label: '输出', full: '分均伤害', digits: 0 },
  { key: 'kp', label: '参团', full: '参团率', digits: 0, percent: true },
  { key: 'gpm', label: '经济', full: '分均经济', digits: 0 },
  { key: 'cspm', label: '补刀', full: '分均补刀', digits: 1 },
  { key: 'kda', label: '生存', full: 'KDA', digits: 2 },
  { key: 'vspm', label: '视野', full: '分均视野', digits: 2 }
]

const GRID_FIELDS = [
  { key: 'kills', label: '击杀' },
  { key: 'deaths', label: '死亡' },
  { key: 'assists', label: '助攻' },
  { key: 'cs', label: '补刀' },
  { key: 'damage', label: '伤害' },
  { key: 'gold', label: '金币' }
]

// 小程序 image 里的 SVG：font-family 带单引号会让整张图渲染成空白，字体名只能裸写
const FONT_CN = 'PingFang SC,Microsoft YaHei,Noto Sans SC,sans-serif'
const FONT_NUM = 'DIN Alternate,Bahnschrift,Roboto Condensed,Helvetica Neue,Arial,sans-serif'

function positionLabel(value) {
  return (POSITIONS.find((item) => item.value === value) || {}).label || '未设置位置'
}

function positionIcon(value) {
  return POSITIONS.some((item) => item.value === value) ? `/assets/match/icons/position-${value}.png` : ''
}

function isNumber(value) {
  return typeof value === 'number' && Number.isFinite(value)
}

function formatCount(value) {
  if (!isNumber(value)) return '—'
  return String(Math.round(value)).replace(/\B(?=(\d{3})+(?!\d))/g, ',')
}

// 累计值：过万折成 k，其余给千分位，和设计稿一致（2,890 / 258.4k）
function formatTotal(value) {
  if (!isNumber(value)) return '—'
  if (Math.abs(value) >= 10000) return `${(value / 1000).toFixed(1)}k`
  return formatCount(value)
}

// 场均值：过千折成 k，百位以上取整，其余留一位小数（4.4 / 206 / 18.5k）
function formatAverage(value, games) {
  if (!isNumber(value) || !(games > 0)) return '—'
  const average = value / games
  if (average >= 1000) return `${(average / 1000).toFixed(1)}k`
  if (average >= 100) return String(Math.round(average))
  return average.toFixed(1)
}

function formatRadarValue(dimension, value) {
  if (!isNumber(value)) return '—'
  if (dimension.percent) return `${Math.round(value * 100)}%`
  return value.toFixed(dimension.digits)
}

// 胜负条：精确值已经有了，再给一个可感知的量；超过 24 场就按比例给两段
function buildSegments(wins, losses) {
  const total = wins + losses
  if (!total) return []
  if (total <= 24) {
    const segments = []
    for (let index = 0; index < wins; index += 1) segments.push({ key: `w${index}`, type: 'win', flex: 1 })
    for (let index = 0; index < losses; index += 1) segments.push({ key: `l${index}`, type: 'loss', flex: 1 })
    return segments
  }
  return [
    { key: 'w', type: 'win', flex: wins },
    { key: 'l', type: 'loss', flex: losses }
  ]
}

function buildPerformance(stats) {
  const games = isNumber(stats.games) ? stats.games : 0
  const wins = isNumber(stats.wins) ? stats.wins : 0
  const losses = isNumber(stats.losses) ? stats.losses : 0
  const hasKda = ['kills', 'deaths', 'assists'].every((key) => isNumber(stats[key]))
  const kda = hasKda ? (stats.kills + stats.assists) / Math.max(stats.deaths, 1) : null
  return {
    summary: {
      games,
      wins,
      losses,
      recordText: `${wins} 胜 / ${losses} 负`,
      winRateText: games > 0 ? `${Math.round(wins / games * 100)}%` : '—',
      kdaText: games > 0 && kda !== null ? kda.toFixed(2) : '—',
      kdaParts: [
        { key: 'kills', label: '击杀', value: formatAverage(stats.kills, games) },
        { key: 'deaths', label: '死亡', value: formatAverage(stats.deaths, games) },
        { key: 'assists', label: '助攻', value: formatAverage(stats.assists, games) }
      ]
    },
    segments: buildSegments(wins, losses),
    grid: GRID_FIELDS.map((field) => ({
      key: field.key,
      label: `场均${field.label}`,
      value: formatAverage(stats[field.key], games),
      total: `累计 ${formatTotal(stats[field.key])}`
    }))
  }
}

function buildRadarView(radar, position) {
  if (!radar || !Array.isArray(radar.dimensions) || !radar.dimensions.length) return null
  const dims = RADAR_DIMENSIONS.map((dimension) => {
    const hit = radar.dimensions.find((item) => item.key === dimension.key)
    const value = hit && isNumber(hit.value) ? hit.value : null
    return {
      key: dimension.key,
      label: dimension.label,
      full: dimension.full,
      value,
      score: hit && isNumber(hit.score) ? hit.score : null,
      text: formatRadarValue(dimension, value)
    }
  })
  const byPosition = radar.scope === 'position'
  const scored = dims.filter((item) => item.score !== null).sort((a, b) => b.score - a.score)
  return {
    dims,
    note: scored.length >= 3 ? {
      strong: scored.slice(0, 2).map((item) => item.label).join('、'),
      weak: scored[scored.length - 1].label,
      peer: byPosition ? '同位置' : '全部选手'
    } : null,
    caption: byPosition
      ? `6 维 · 对比 ${radar.sampleSize} 位${position}选手`
      : `6 维 · 对比全部 ${radar.sampleSize} 位选手`,
    source: byPosition
      ? '虚线圈是同位置中位（50 分），实心是本人；分值按同位置选手的百分位映射到 10–90 分。'
      : '同位置选手不足 8 人，改为对比全部选手；虚线圈是全部选手中位（50 分），实心是本人。'
  }
}

function buildPool(championPool) {
  const pool = (championPool || []).map((entry) => ({
    champion: entry.champion,
    name: championName(entry.champion) || entry.champion,
    icon: championIcon(entry.champion, null),
    games: entry.games,
    wins: entry.wins,
    recordText: `${entry.games} 场 · ${entry.wins} 胜`,
    winRate: entry.games > 0 ? Math.round(entry.wins / entry.games * 100) : 0
  }))
  return { pool, caption: pool.length ? `${pool.length} 个英雄 · 按出场排序` : '' }
}

function buildPositions(positionShare) {
  const rows = (positionShare || []).map((entry, index) => ({
    position: entry.position,
    label: positionLabel(entry.position),
    games: entry.games,
    colorClass: `c${Math.min(index + 1, 5)}`
  }))
  return { rows, total: rows.reduce((sum, row) => sum + row.games, 0) }
}

function isDarkTheme() {
  const base = typeof wx.getAppBaseInfo === 'function' ? wx.getAppBaseInfo() : wx.getSystemInfoSync()
  return base.theme === 'dark'
}

// canvas 拿不到 CSS 变量，主题色只能在这里按明暗各给一套
function radarPalette() {
  return isDarkTheme()
    ? {
      line: 'rgba(255, 255, 255, 0.10)',
      mid: 'rgba(255, 255, 255, 0.30)',
      axis: 'rgba(255, 255, 255, 0.07)',
      label: '#6C7872',
      value: '#F0F4F1',
      area: 'rgba(215, 249, 77, 0.18)',
      stroke: '#D7F94D',
      dot: '#0A0E0C'
    }
    : {
      line: 'rgba(22, 34, 30, 0.10)',
      mid: 'rgba(22, 34, 30, 0.30)',
      axis: 'rgba(22, 34, 30, 0.07)',
      label: '#5F6F68',
      value: '#0E1815',
      area: 'rgba(92, 110, 0, 0.14)',
      stroke: '#5C6E00',
      dot: '#FBFCF8'
    }
}

function escapeXml(value) {
  return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

// 雷达用 SVG 画（和设计稿同一套坐标：viewBox 330×300、R=86），再转成 data URI 交给 image。
// 不用 canvas：小程序里 canvas 会盖住固定在底部的操作条。
function buildRadarSvg(dims, palette) {
  const cx = 165
  const cy = 150
  const R = 86
  const point = (index, radius) => {
    const angle = (-90 + index * 60) * Math.PI / 180
    return [cx + radius * Math.cos(angle), cy + radius * Math.sin(angle)]
  }
  const scoreOf = (dim) => (dim.score === null ? 50 : dim.score)
  const points = (radiusOf) => dims
    .map((dim, index) => point(index, radiusOf(dim)).map((value) => value.toFixed(1)).join(','))
    .join(' ')
  let markup = ''

  // 四圈网格，50 分那圈是虚线：同位置中位
  ;[25, 50, 75, 100].forEach((percent) => {
    const mid = percent === 50
    markup += `<polygon points="${points(() => R * percent / 100)}" fill="none" stroke="${mid ? palette.mid : palette.line}" stroke-width="1"${mid ? ' stroke-dasharray="3 3"' : ''}/>`
  })
  dims.forEach((dim, index) => {
    const [x, y] = point(index, R)
    markup += `<line x1="${cx}" y1="${cy}" x2="${x.toFixed(1)}" y2="${y.toFixed(1)}" stroke="${palette.axis}" stroke-width="1"/>`
  })

  // 本人：面积 + 描边 + 端点
  markup += `<polygon points="${points((dim) => R * scoreOf(dim) / 100)}" fill="${palette.area}" stroke="${palette.stroke}" stroke-width="2" stroke-linejoin="round"/>`
  dims.forEach((dim, index) => {
    const [x, y] = point(index, R * scoreOf(dim) / 100)
    markup += `<circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="3.5" fill="${palette.dot}" stroke="${palette.stroke}" stroke-width="2"/>`
  })

  // 轴端两行：维度名 + 原始值；左右两侧按顶点高度居中，上下两侧推离顶点
  dims.forEach((dim, index) => {
    const [, vertexY] = point(index, R)
    const [x, y] = point(index, R + 24)
    const anchor = (index === 0 || index === 3) ? 'middle' : (index === 1 || index === 2) ? 'start' : 'end'
    const baseline = (index === 0 || index === 3) ? y : vertexY
    markup += `<text x="${x.toFixed(1)}" y="${(baseline - 4).toFixed(1)}" text-anchor="${anchor}" font-family="${FONT_CN}" font-size="12" fill="${palette.label}">${escapeXml(dim.label)}</text>`
    markup += `<text x="${x.toFixed(1)}" y="${(baseline + 12).toFixed(1)}" text-anchor="${anchor}" font-family="${FONT_NUM}" font-size="14" font-weight="700" fill="${palette.value}">${escapeXml(dim.text)}</text>`
  })

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 330 300" width="330" height="300">${markup}</svg>`
}

function buildRadarImage(dims) {
  if (!dims || !dims.length) return ''
  const svg = buildRadarSvg(dims, radarPalette())
  return `data:image/svg+xml;utf8,${encodeURIComponent(svg)}`
}

Page({
  data: {
    loading: true,
    loadingMore: false,
    error: '',
    playerId: '',
    profile: null,
    avatarUrl: '',
    avatarText: '选',
    primaryPositionLabel: '未设置位置',
    primaryPositionIcon: '',
    tournamentCount: 0,
    summary: {
      games: 0,
      wins: 0,
      losses: 0,
      recordText: '0 胜 / 0 负',
      winRateText: '—',
      kdaText: '—',
      kdaParts: []
    },
    segments: [],
    grid: [],
    radar: null,
    radarDims: [],
    radarImage: '',
    radarNote: null,
    radarCaption: '',
    radarSource: '',
    pool: [],
    poolCaption: '',
    positions: [],
    positionTotal: 0,
    filter: 'all',
    filterCounts: { all: 0, win: 0, lose: 0 },
    items: [],
    rows: [],
    total: 0,
    nextOffset: null,
    expanded: {},
    posterVisible: false,
    posterPayload: null
  },

  onLoad(options) {
    this.setData({ playerId: options.id || '' })
    if (typeof wx.onThemeChange === 'function') {
      this.handleThemeChange = () => this.drawRadar()
      wx.onThemeChange(this.handleThemeChange)
    }
  },

  onUnload() {
    if (this.handleThemeChange && typeof wx.offThemeChange === 'function') {
      wx.offThemeChange(this.handleThemeChange)
    }
  },

  onShow() {
    this.load()
  },

  async load() {
    if (!this.data.playerId) {
      this.setData({ loading: false, error: '缺少选手参数' })
      return
    }
    this.setData({ loading: true, error: '' })
    try {
      const result = await getPlayerDetail({ playerId: this.data.playerId, limit: 20 })
      const performance = buildPerformance(result.stats || {})
      const pool = buildPool(result.championPool)
      const positions = buildPositions(result.positionShare)
      const primaryPosition = result.primaryPosition
      const primaryLabel = positionLabel(primaryPosition)
      const radarView = buildRadarView(result.radar, primaryLabel)
      const items = (result.items || []).map((item) => this.mapAppearance(item))
      this.setData({
        loading: false,
        profile: result.profile,
        avatarUrl: result.profile.avatarUrl || '',
        avatarText: (result.profile.nickname || '选').trim().charAt(0) || '选',
        primaryPositionLabel: primaryLabel,
        primaryPositionIcon: positionIcon(primaryPosition),
        tournamentCount: result.tournamentCount || 0,
        summary: performance.summary,
        segments: performance.segments,
        grid: performance.grid,
        radar: radarView ? result.radar : null,
        radarDims: radarView ? radarView.dims : [],
        radarNote: radarView ? radarView.note : null,
        radarCaption: radarView ? radarView.caption : '',
        radarSource: radarView ? radarView.source : '',
        pool: pool.pool,
        poolCaption: pool.caption,
        positions: positions.rows,
        positionTotal: positions.total,
        items,
        total: result.total,
        nextOffset: result.nextOffset
      }, () => {
        this.refreshRows()
        this.drawRadar()
      })
    } catch (error) {
      this.setData({ loading: false, error: error.message || '选手详情加载失败' })
    }
  },

  async loadMore() {
    if (this.data.nextOffset === null || this.data.loadingMore) return
    this.setData({ loadingMore: true })
    try {
      const result = await getPlayerDetail({
        playerId: this.data.playerId,
        offset: this.data.nextOffset,
        limit: 20
      })
      this.setData({
        items: this.data.items.concat((result.items || []).map((item) => this.mapAppearance(item))),
        nextOffset: result.nextOffset
      }, () => this.refreshRows())
    } catch (error) {
      wx.showToast({ title: error.message || '加载失败', icon: 'none' })
    } finally {
      this.setData({ loadingMore: false })
    }
  },

  // 筛选只作用于已加载的记录，段上的数字也跟着已加载的走，不假装是全部
  refreshRows() {
    const { items, filter } = this.data
    const wins = items.filter((item) => item.won === true).length
    const losses = items.filter((item) => item.won === false).length
    const rows = items.filter((item) => {
      if (filter === 'win') return item.won === true
      if (filter === 'lose') return item.won === false
      return true
    })
    this.setData({
      rows,
      filterCounts: { all: items.length, win: wins, lose: losses }
    })
  },

  setFilter(event) {
    const filter = event.currentTarget.dataset.filter
    if (!filter || filter === this.data.filter) return
    this.setData({ filter }, () => this.refreshRows())
  },

  toggleRow(event) {
    const id = event.currentTarget.dataset.id
    if (!id) return
    this.setData({ [`expanded.${id}`]: !this.data.expanded[id] })
  },

  copyGameId() {
    const gameId = this.data.profile && this.data.profile.gameId
    if (!gameId) return
    wx.setClipboardData({ data: gameId })
  },

  mapAppearance(item) {
    const isHome = item.isHome === true ? true : item.isHome === false ? false : null
    const away = isHome === false
    return {
      ...item,
      championId: item.champion,
      champion: championName(item.champion) || '英雄未知',
      championInitial: (championName(item.champion) || '?').trim().charAt(0),
      championIcon: championIcon(item.champion, item.gameVersion),
      resultType: item.won === true ? 'win' : item.won === false ? 'loss' : 'done',
      resultText: item.won === true ? '胜利' : item.won === false ? '失败' : '未知',
      positionLabel: positionLabel(item.position),
      sideText: isHome === null ? '' : (isHome ? '我方' : '敌方'),
      myTeam: away ? item.awayTeamName : item.homeTeamName,
      opponent: away ? item.homeTeamName : item.awayTeamName,
      scoreText: `${away ? item.awayScore : item.homeScore} : ${away ? item.homeScore : item.awayScore}`,
      kdaText: `${formatMetric(item.kills)} / ${formatMetric(item.deaths)} / ${formatMetric(item.assists)}`,
      kdaParts: [formatMetric(item.kills), formatMetric(item.deaths), formatMetric(item.assists)],
      csText: formatCount(item.cs),
      damageText: formatTotal(item.damage),
      goldText: formatTotal(item.gold),
      publishedAtText: formatDateTime(item.publishedAt),
      itemIcons: (item.items || [])
        .map((id, index) => ({ key: `${id}-${index}`, icon: itemIcon(id, item.gameVersion) }))
        .filter((gear) => gear.icon)
    }
  },

  handleChampionError(event) {
    const id = event.currentTarget.dataset.id
    const item = this.data.items.find((row) => row.gameId === id)
    if (!item || !item.championId) return
    const remote = remoteChampionIcon(item.championId, item.gameVersion)
    const next = remote && item.championIcon !== remote ? remote : ''
    const patch = (row) => (row.gameId === id ? { ...row, championIcon: next } : row)
    this.setData({ items: this.data.items.map(patch), rows: this.data.rows.map(patch) })
  },

  handleItemError(event) {
    const id = event.currentTarget.dataset.id
    const key = event.currentTarget.dataset.key
    if (!id || !key) return
    const patch = (row) => (row.gameId === id
      ? { ...row, itemIcons: row.itemIcons.filter((gear) => gear.key !== key) }
      : row)
    this.setData({ items: this.data.items.map(patch), rows: this.data.rows.map(patch) })
  },

  drawRadar() {
    const dims = this.data.radarDims
    if (!this.data.radar || !dims.length) return
    this.setData({ radarImage: buildRadarImage(dims) })
  },

  openMatch(event) {
    const id = event.currentTarget.dataset.id
    if (id) wx.navigateTo({ url: `/pages/match/match?id=${id}` })
  },

  goSchedule() {
    wx.switchTab({ url: '/pages/schedule/schedule' })
  },

  openPoster() {
    const { profile, summary, items, primaryPositionLabel } = this.data
    if (!profile || !summary.games) return
    this.setData({
      posterVisible: true,
      posterPayload: {
        kind: 'player',
        nickname: profile.nickname || '未命名选手',
        gameId: profile.gameId || '',
        rankLabel: profile.currentRankLabel || '未定级',
        positionLabel: primaryPositionLabel,
        games: summary.games,
        recordText: summary.recordText,
        winRateText: summary.winRateText,
        kdaText: summary.kdaText,
        items: items.slice(0, 3).map((item) => ({
          champion: item.champion,
          tournamentName: item.tournamentName,
          resultText: item.resultText,
          kdaText: item.kdaText,
          won: item.won
        }))
      }
    })
  },

  closePoster() {
    this.setData({ posterVisible: false })
  },

  onShareAppMessage() {
    const { profile, playerId } = this.data
    const title = profile ? `${profile.nickname} 的选手名片 · 社区赛事` : '社区赛事 · 选手名片'
    return { title, path: `/pages/player/player?id=${playerId}` }
  }
})
