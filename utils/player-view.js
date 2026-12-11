const { POSITIONS, positionLabel } = require('./options')
const { formatDateTime, formatMetric } = require('./format')
const { championName } = require('./champion-names')
const { championIcon, itemIcon, remoteChampionIcon } = require('./game-assets')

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
      : `6 维 · 对比全部 ${radar.sampleSize} 位选手`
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

function isDarkTheme() {
  const base = typeof wx.getAppBaseInfo === 'function' ? wx.getAppBaseInfo() : wx.getSystemInfoSync()
  return base.theme === 'dark'
}

// canvas / SVG 拿不到 CSS 变量，主题色只能在这里按明暗各给一套
function radarPalette() {
  return isDarkTheme()
    ? {
      line: 'rgba(255, 255, 255, 0.16)',
      mid: 'rgba(255, 255, 255, 0.55)',
      axis: 'rgba(255, 255, 255, 0.08)',
      label: '#7E918D',
      value: '#EAF1EF',
      area: 'rgba(47, 168, 156, 0.20)',
      stroke: '#2FA89C',
      dot: '#142322'
    }
    : {
      line: 'rgba(15, 31, 30, 0.16)',
      mid: 'rgba(94, 112, 114, 0.60)',
      axis: 'rgba(15, 31, 30, 0.09)',
      label: '#5E7072',
      value: '#0F1F1E',
      area: 'rgba(15, 118, 110, 0.16)',
      stroke: '#0F766E',
      dot: '#FFFFFF'
    }
}

function escapeXml(value) {
  return String(value).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
}

// 雷达用 SVG 画（和设计稿同一套坐标：viewBox 330×300、R=86），再转成 data URI 交给 image。
// 不用 canvas：小程序里 canvas 会盖住固定在底部的操作条，抽屉里同理。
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

// 近期出场：一条对局一行，展示层需要的字段一次算好
function mapAppearance(item) {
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
}

module.exports = {
  RADAR_DIMENSIONS,
  GRID_FIELDS,
  positionIcon,
  isNumber,
  formatCount,
  formatTotal,
  formatAverage,
  buildPerformance,
  buildRadarView,
  buildPool,
  buildRadarImage,
  mapAppearance,
  remoteChampionIcon
}
