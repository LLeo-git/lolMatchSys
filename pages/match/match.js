const { getMatchDetail } = require('../../services/public')
const { formatDateTime, formatDuration, formatMetric } = require('../../utils/format')
const { championName } = require('../../utils/champion-names')
const { championIcon, itemIcon, remoteChampionIcon, remoteItemIcon } = require('../../utils/game-assets')

const POSITIONS = [
  { key: 'top', label: '上路' },
  { key: 'jungle', label: '打野' },
  { key: 'mid', label: '中路' },
  { key: 'bot', label: '下路' },
  { key: 'support', label: '辅助' }
]
const METRICS = {
  damage: { label: '伤害差' },
  gold: { label: '经济差' },
  conversion: { label: '转化率差' }
}
const OBJECTIVES = [
  { field: 'turretKills', label: '防御塔', icon: 'tower', max: 11 },
  { field: 'dragonKills', label: '小龙', icon: 'dragon' },
  { field: 'hordeKills', label: '虚空巢虫', icon: 'horde' },
  { field: 'riftHeraldKills', label: '峡谷先锋', icon: 'herald' },
  { field: 'baronKills', label: '大龙', icon: 'baron' }
]

function finite(value) {
  return typeof value === 'number' && Number.isFinite(value)
}

function numberText(value) {
  return finite(value) ? value.toLocaleString('zh-CN') : '—'
}

function metricValue(player, metric) {
  if (!player) return null
  if (metric === 'conversion') return player.conversion
  return player[metric]
}

function metricText(value, metric) {
  if (!finite(value)) return '—'
  return metric === 'conversion' ? value.toFixed(2) : numberText(value)
}

function barWidth(value, maximum) {
  if (!finite(value) || !finite(maximum) || maximum <= 0) return '0%'
  return `${Math.max(3, value / maximum * 100).toFixed(2)}%`
}

function buildPlayer(participant, gameVersion) {
  const champion = participant.champion || ''
  const icon = championIcon(champion, gameVersion)
  const items = Array.from({ length: 7 }, (_, index) => {
    const id = String(participant.items?.[index] || '0')
    const itemUrl = itemIcon(id, gameVersion)
    return {
      id,
      icon: itemUrl,
      remoteIcon: remoteItemIcon(id, gameVersion),
      useRemote: itemUrl.startsWith('https://'),
      failed: false
    }
  })
  const damage = finite(participant.damage) ? participant.damage : null
  const gold = finite(participant.gold) ? participant.gold : null
  return {
    playerId: participant.playerId || '',
    name: participant.rawGameId || participant.rawGameName || participant.profile?.nickname || '未知选手',
    rank: participant.profile?.currentRankLabel || '暂未设置',
    champion: championName(champion) || '英雄未知',
    championInitial: championName(champion) ? championName(champion).trim().charAt(0) : '?',
    championIcon: icon,
    championRemoteIcon: remoteChampionIcon(champion, gameVersion),
    championUseRemote: icon.startsWith('https://'),
    championFailed: false,
    levelText: formatMetric(participant.level),
    kdaText: `${formatMetric(participant.kills)} / ${formatMetric(participant.deaths)} / ${formatMetric(participant.assists)}`,
    csText: `${formatMetric(participant.cs)} CS`,
    damage,
    gold,
    conversion: finite(damage) && finite(gold) && gold > 0 ? damage / gold : null,
    positionLabel: POSITIONS.find((item) => item.key === participant.position)?.label || '未知位置',
    items
  }
}

function buildLane(home, away, key, label, metric) {
  const homeValue = metricValue(home, metric)
  const awayValue = metricValue(away, metric)
  const maximum = finite(homeValue) || finite(awayValue)
    ? Math.max(finite(homeValue) ? homeValue : 0, finite(awayValue) ? awayValue : 0)
    : 0
  const difference = finite(homeValue) && finite(awayValue) ? awayValue - homeValue : null
  return {
    key,
    label,
    positionIcon: POSITIONS.some((item) => item.key === key) ? `/assets/match/icons/position-${key}.png` : '',
    metricLabel: METRICS[metric].label,
    differenceText: finite(difference) ? `${difference > 0 ? '+' : difference < 0 ? '−' : ''}${metricText(Math.abs(difference), metric)}` : '—',
    differenceClass: difference > 0 ? 'away-lead' : difference < 0 ? 'home-lead' : '',
    home: home ? { ...home, metricText: metricText(homeValue, metric), barWidth: barWidth(homeValue, maximum) } : null,
    away: away ? { ...away, metricText: metricText(awayValue, metric), barWidth: barWidth(awayValue, maximum) } : null
  }
}

function buildLanes(participants, gameVersion, metric) {
  const remaining = participants.map((participant) => ({
    side: participant.side,
    position: participant.position,
    player: buildPlayer(participant, gameVersion)
  }))
  const lanes = []
  const take = (side, position) => {
    const index = remaining.findIndex((item) => item.side === side && item.position === position)
    return index >= 0 ? remaining.splice(index, 1)[0].player : null
  }
  for (const position of POSITIONS) {
    const home = take('home', position.key)
    const away = take('away', position.key)
    if (home || away) lanes.push(buildLane(home, away, position.key, position.label, metric))
  }
  let extraIndex = 0
  while (remaining.length) {
    const homeIndex = remaining.findIndex((item) => item.side === 'home')
    const awayIndex = remaining.findIndex((item) => item.side === 'away')
    const home = homeIndex >= 0 ? remaining.splice(homeIndex, 1)[0].player : null
    const away = awayIndex >= 0 ? remaining.splice(awayIndex, 1)[0].player : null
    const label = home?.positionLabel || away?.positionLabel || '未知位置'
    lanes.push(buildLane(home, away, `extra-${extraIndex}`, label, metric))
    extraIndex += 1
  }
  return lanes
}

function sideLabels(game) {
  return {
    home: game.homeSide === '100' ? '蓝方' : game.homeSide === '200' ? '红方' : '主队',
    away: game.homeSide === '100' ? '红方' : game.homeSide === '200' ? '蓝方' : '客队'
  }
}

function comparison(label, home, away, labels) {
  const difference = finite(home) && finite(away) ? away - home : null
  const leader = difference > 0 ? labels.away : labels.home
  return {
    label,
    homeText: numberText(home),
    awayText: numberText(away),
    homeWidth: barWidth(home, Math.max(home || 0, away || 0)),
    awayWidth: barWidth(away, Math.max(home || 0, away || 0)),
    differenceText: finite(difference)
      ? difference === 0 ? `${label} · 双方持平` : `${label} · ${leader} +${numberText(Math.abs(difference))}`
      : label
  }
}

function buildObjectives(teamStats) {
  let hasInvalid = false
  const items = OBJECTIVES.map((objective) => {
    const homeValue = teamStats?.home?.[objective.field]
    const awayValue = teamStats?.away?.[objective.field]
    const homeInvalid = objective.max && finite(homeValue) && homeValue > objective.max
    const awayInvalid = objective.max && finite(awayValue) && awayValue > objective.max
    if (homeInvalid || awayInvalid) hasInvalid = true
    return {
      ...objective,
      icon: `/assets/match/icons/objective-${objective.icon}.png`,
      homeText: homeInvalid ? '—' : formatMetric(homeValue),
      awayText: awayInvalid ? '—' : formatMetric(awayValue)
    }
  })
  return { items, hasInvalid }
}

function buildGameView(game, match, metric) {
  const winnerName = game.winnerSide === 'home' ? match.homeTeamName : match.awayTeamName
  if (game.sourceType === 'forfeit') {
    const forfeitName = game.forfeitSide === 'home' ? match.homeTeamName : match.awayTeamName
    return {
      id: game.id,
      isForfeit: true,
      title: `第 ${game.gameNumber} 局 · 弃权`,
      winnerText: `${winnerName} 获胜`,
      forfeitCopy: `${forfeitName} 弃权。本局不生成个人出场或 KDA，系列赛比分仍正常计入。`
    }
  }
  const labels = sideLabels(game)
  const homeStats = game.teamStats?.home || {}
  const awayStats = game.teamStats?.away || {}
  return {
    id: game.id,
    isForfeit: false,
    title: `第 ${game.gameNumber} 局 · 团队表现`,
    sourceText: 'ROFL 回放',
    homeSideLabel: labels.home,
    awaySideLabel: labels.away,
    homeResult: game.winnerSide === 'home' ? '胜利' : '落败',
    awayResult: game.winnerSide === 'away' ? '胜利' : '落败',
    homeKills: formatMetric(homeStats.kills),
    awayKills: formatMetric(awayStats.kills),
    homeTeamName: match.homeTeamName,
    awayTeamName: match.awayTeamName,
    durationText: formatDuration(game.durationMs),
    comparisons: [
      comparison('总经济', homeStats.gold, awayStats.gold, labels),
      comparison('英雄伤害', homeStats.damage, awayStats.damage, labels)
    ],
    objectives: buildObjectives(game.teamStats),
    lanes: buildLanes(game.participants || [], game.gameVersion, metric)
  }
}

Page({
  data: {
    loading: true,
    error: '',
    matchId: '',
    match: null,
    header: null,
    games: [],
    selectedGameId: '',
    selectedGame: null,
    activeMetric: 'damage',
    posterVisible: false,
    posterPayload: null
  },

  onLoad(options) {
    this.setData({ matchId: options.id || '' })
  },

  onShow() {
    this.load()
  },

  async load() {
    if (!this.data.matchId) {
      this.setData({ loading: false, error: '缺少对阵 ID' })
      return
    }
    this.setData({ loading: true, error: '' })
    try {
      const result = await getMatchDetail(this.data.matchId)
      this.matchResult = result
      const match = result.match
      const hasPublishedScore = Number(match.homeScore) + Number(match.awayScore) > 0
      const statusText = match.status === 'completed' ? '已完成' : hasPublishedScore ? '进行中' : '尚未开赛'
      const selectedGameId = result.games.some((game) => game.id === this.data.selectedGameId)
        ? this.data.selectedGameId
        : result.games[result.games.length - 1]?.id || ''
      const selectedGame = result.games.find((game) => game.id === selectedGameId)
      this.setData({
        loading: false,
        match,
        header: {
          groupName: match.groupName || '未分组',
          title: `${match.round} · BO${match.bestOf}`,
          statusText,
          statusType: match.status === 'completed' ? 'done' : hasPublishedScore ? 'live' : 'todo',
          homeInitial: match.homeTeamName.trim().charAt(0) || '主',
          awayInitial: match.awayTeamName.trim().charAt(0) || '客',
          homeResult: match.status === 'completed' && match.homeScore > match.awayScore ? '系列赛胜利' : match.status === 'completed' ? '系列赛落败' : statusText,
          awayResult: match.status === 'completed' && match.awayScore > match.homeScore ? '系列赛胜利' : match.status === 'completed' ? '系列赛落败' : statusText,
          scoreText: match.status === 'completed' || hasPublishedScore ? `${match.homeScore} : ${match.awayScore}` : 'VS',
          scheduledAtText: `${formatDateTime(match.scheduledAt).replace(/-/g, '.')} · 北京时间`
        },
        games: result.games.map((game) => ({
          id: game.id,
          title: `第 ${game.gameNumber} 局`,
          winnerSide: game.winnerSide,
          resultText: `${game.winnerSide === 'home' ? match.homeTeamName : match.awayTeamName} 胜`,
          metaText: game.sourceType === 'forfeit' ? '弃权' : formatDuration(game.durationMs)
        })),
        selectedGameId,
        selectedGame: selectedGame ? buildGameView(selectedGame, match, this.data.activeMetric) : null,
        activeMetric: this.data.activeMetric
      })
    } catch (error) {
      this.setData({ loading: false, error: error.message || '对阵加载失败' })
    }
  },

  openPoster() {
    const { match, header, games } = this.data
    if (!match || !header) return
    this.setData({
      posterVisible: true,
      posterPayload: {
        kind: 'match',
        tournamentName: match.tournamentName || '社区赛事',
        title: header.title,
        statusText: header.statusText,
        scheduledAtText: header.scheduledAtText,
        homeName: match.homeTeamName,
        awayName: match.awayTeamName,
        homeInitial: header.homeInitial,
        awayInitial: header.awayInitial,
        homeResult: header.homeResult,
        awayResult: header.awayResult,
        scoreText: header.scoreText,
        games: (games || []).slice(0, 5).map((game) => ({
          title: game.title,
          resultText: game.resultText,
          metaText: game.metaText,
          winnerSide: game.winnerSide
        })),
        mvp: null
      }
    })
  },

  closePoster() {
    this.setData({ posterVisible: false })
  },

  // 选手名、队名可点：未映射到选手档案（无 playerId）或轮空（无战队）时不跳转
  openPlayer(event) {
    const playerId = event.currentTarget.dataset.playerId
    if (!playerId) return
    const tournamentId = this.data.match && this.data.match.tournamentId
    wx.navigateTo({
      url: `/pages/player/player?id=${encodeURIComponent(playerId)}${tournamentId ? `&tournamentId=${encodeURIComponent(tournamentId)}` : ''}`
    })
  },

  openTeam(event) {
    const teamId = event.currentTarget.dataset.teamId
    if (teamId) wx.navigateTo({ url: `/pages/team/team?id=${encodeURIComponent(teamId)}` })
  },

  onShareAppMessage() {
    const { match, header, matchId } = this.data
    const title = match && header
      ? `${match.homeTeamName} ${header.scoreText} ${match.awayTeamName} · 赛后战报`
      : '社区赛事 · 赛后战报'
    return { title, path: `/pages/match/match?id=${matchId}` }
  },

  selectGame(event) {
    const id = event.currentTarget.dataset.id
    const game = this.matchResult?.games.find((item) => item.id === id)
    if (!game || id === this.data.selectedGameId) return
    this.setData({
      selectedGameId: id,
      selectedGame: buildGameView(game, this.matchResult.match, this.data.activeMetric)
    })
  },

  selectMetric(event) {
    const metric = event.currentTarget.dataset.metric
    if (!METRICS[metric] || metric === this.data.activeMetric) return
    const game = this.matchResult?.games.find((item) => item.id === this.data.selectedGameId)
    this.setData({
      activeMetric: metric,
      selectedGame: game ? buildGameView(game, this.matchResult.match, metric) : this.data.selectedGame
    })
  },

  handleChampionError(event) {
    const laneIndex = Number(event.currentTarget.dataset.laneIndex)
    const side = event.currentTarget.dataset.side
    if (!['home', 'away'].includes(side)) return
    const player = this.data.selectedGame?.lanes[laneIndex]?.[side]
    if (!player) return
    if (!player.championUseRemote && player.championRemoteIcon) {
      this.setData({
        [`selectedGame.lanes[${laneIndex}].${side}.championIcon`]: player.championRemoteIcon,
        [`selectedGame.lanes[${laneIndex}].${side}.championUseRemote`]: true
      })
    } else {
      this.setData({
        [`selectedGame.lanes[${laneIndex}].${side}.championIcon`]: '',
        [`selectedGame.lanes[${laneIndex}].${side}.championFailed`]: true
      })
    }
  },

  handleItemError(event) {
    const laneIndex = Number(event.currentTarget.dataset.laneIndex)
    const side = event.currentTarget.dataset.side
    const itemIndex = Number(event.currentTarget.dataset.itemIndex)
    if (!['home', 'away'].includes(side)) return
    const item = this.data.selectedGame?.lanes[laneIndex]?.[side]?.items[itemIndex]
    if (!item) return
    if (!item.useRemote && item.remoteIcon) {
      this.setData({
        [`selectedGame.lanes[${laneIndex}].${side}.items[${itemIndex}].icon`]: item.remoteIcon,
        [`selectedGame.lanes[${laneIndex}].${side}.items[${itemIndex}].useRemote`]: true
      })
    } else {
      this.setData({
        [`selectedGame.lanes[${laneIndex}].${side}.items[${itemIndex}].icon`]: '',
        [`selectedGame.lanes[${laneIndex}].${side}.items[${itemIndex}].failed`]: true
      })
    }
  }
})
