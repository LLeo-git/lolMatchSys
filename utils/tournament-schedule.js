const { formatDateTime } = require('./format')

const CARD_WIDTH = 440
const CARD_HEIGHT = 184
const CARD_GAP = 32
const ROUND_GAP = 96
const PADDING = 24
const ROUND_HEADER = 64
const MIN_WIDTH = 686

function roundLabel(roundNo, roundCount) {
  const remaining = roundCount - roundNo + 1
  if (remaining === 1) return '决赛'
  if (remaining === 2) return '半决赛'
  if (remaining === 3) return '八强'
  if (remaining === 4) return '十六强'
  return `第 ${roundNo} 轮`
}

function matchCode(match, roundCount) {
  const remaining = roundCount - match.roundNo + 1
  const number = (match.matchIndex || 0) + 1
  if (remaining === 1) return `F${number}`
  if (remaining === 2) return `SF${number}`
  if (remaining === 3) return `QF${number}`
  return `R${match.roundNo}-${number}`
}

function pendingName(source, matchesById, roundCount) {
  if (!source) return '待定'
  if (source.type === 'group_rank') return `循环赛第 ${source.rank} 名`
  if (source.type === 'winner') {
    const previous = matchesById.get(source.matchId)
    return `${previous ? matchCode(previous, roundCount) : '前序对阵'} 胜者`
  }
  if (source.type === 'seed') return `种子 ${source.seed}`
  if (source.type === 'slot') return `待定战队 ${source.slot}`
  return '待定'
}

function bracketTeam(match, side, matchesById, roundCount) {
  const teamId = match[`${side}TeamId`] || null
  const teamName = match[`${side}TeamName`]
  const score = match[`${side}Score`]
  const completed = match.status === 'completed'
  const winner = completed && match.winnerTeamId === teamId
  return {
    teamId,
    name: teamId ? teamName : pendingName(match[`${side}Source`], matchesById, roundCount),
    scoreText: completed || match.homeScore + match.awayScore > 0 ? String(score || 0) : '—',
    resultClass: completed ? winner ? 'winner' : 'loser' : '',
    champion: completed && match.roundNo === roundCount && winner
  }
}

function buildBracket(stage) {
  const matches = (stage.matches || []).filter((match) => (
    Number.isInteger(match.roundNo) && Number.isInteger(match.matchIndex)
  ))
  const roundNumbers = [...new Set(matches.map((match) => match.roundNo))].sort((a, b) => a - b)
  const roundCount = roundNumbers.length
  const matchesById = new Map(matches.map((match) => [match.id, match]))
  const rounds = roundNumbers.map((roundNo, index) => ({
    roundNo,
    label: roundLabel(roundNo, roundCount),
    left: roundCount === 1 ? (MIN_WIDTH - CARD_WIDTH) / 2 : PADDING + index * (CARD_WIDTH + ROUND_GAP)
  }))
  const cards = []
  const cardsById = new Map()
  const firstRoundCount = matches.filter((match) => match.roundNo === roundNumbers[0]).length
  const contentHeight = Math.max(CARD_HEIGHT, firstRoundCount * CARD_HEIGHT + Math.max(0, firstRoundCount - 1) * CARD_GAP)

  for (const [roundIndex, roundNo] of roundNumbers.entries()) {
    const roundMatches = matches.filter((match) => match.roundNo === roundNo)
      .sort((left, right) => left.matchIndex - right.matchIndex)
    for (const [matchIndex, match] of roundMatches.entries()) {
      const incoming = cards.filter((card) => card.nextMatchId === match.id)
      const centeredTop = incoming.length
        ? incoming.reduce((sum, card) => sum + card.top + CARD_HEIGHT / 2, 0) / incoming.length - CARD_HEIGHT / 2
        : ROUND_HEADER + matchIndex * (contentHeight + CARD_GAP) / Math.max(1, roundMatches.length)
      const top = Math.max(ROUND_HEADER, Math.round(centeredTop))
      const left = rounds[roundIndex].left
      const statusText = match.planning
        ? '赛程预告'
        : match.status === 'completed'
          ? '已完成'
          : match.homeScore + match.awayScore > 0 ? '进行中' : '尚未开赛'
      const teams = [bracketTeam(match, 'home', matchesById, roundCount), bracketTeam(match, 'away', matchesById, roundCount)]
      const card = {
        id: match.id,
        roundNo,
        nextMatchId: match.nextMatchId || null,
        nextSlot: match.nextSlot || null,
        winnerTeamId: match.winnerTeamId || null,
        homeTeamId: match.homeTeamId || null,
        awayTeamId: match.awayTeamId || null,
        code: matchCode(match, roundCount),
        bestOfText: `BO${match.bestOf}`,
        timeText: formatDateTime(match.scheduledAt),
        statusText,
        clickable: Boolean(!match.planning && match.homeTeamId && match.awayTeamId && !match.isBye),
        teams,
        hasChampion: teams.some((team) => team.champion),
        left,
        top,
        style: `left:${left}rpx;top:${top}rpx;`
      }
      cards.push(card)
      cardsById.set(card.id, card)
    }
  }

  const lines = []
  for (const card of cards) {
    const target = cardsById.get(card.nextMatchId)
    if (!target) continue
    const startX = card.left + CARD_WIDTH
    const startY = card.top + CARD_HEIGHT / 2
    const endY = target.top + CARD_HEIGHT / 2
    const middleX = Math.round((startX + target.left) / 2)
    const active = card.winnerTeamId
      && (card.nextSlot === 'away' ? target.awayTeamId : target.homeTeamId) === card.winnerTeamId
    const className = active ? 'bracket-line active' : 'bracket-line'
    lines.push(
      { key: `${card.id}-horizontal`, className, style: `left:${startX}rpx;top:${startY}rpx;width:${middleX - startX}rpx;height:2rpx;` },
      { key: `${card.id}-vertical`, className, style: `left:${middleX}rpx;top:${Math.min(startY, endY)}rpx;width:2rpx;height:${Math.abs(endY - startY)}rpx;` },
      { key: `${card.id}-target`, className, style: `left:${middleX}rpx;top:${endY}rpx;width:${target.left - middleX}rpx;height:2rpx;` }
    )
  }

  const cardBottom = cards.reduce((height, card) => Math.max(height, card.top + CARD_HEIGHT + PADDING), 0)
  return {
    rounds: rounds.map((round) => ({ ...round, style: `left:${round.left}rpx;width:${CARD_WIDTH}rpx;` })),
    cards,
    lines,
    width: Math.max(MIN_WIDTH, PADDING * 2 + roundCount * CARD_WIDTH + Math.max(0, roundCount - 1) * ROUND_GAP),
    height: Math.max(ROUND_HEADER + CARD_HEIGHT + PADDING, ROUND_HEADER + contentHeight + PADDING, cardBottom)
  }
}

function listMatch(item) {
  const completed = item.status === 'completed'
  const hasScore = item.homeScore + item.awayScore > 0
  return {
    ...item,
    scheduledAtText: formatDateTime(item.scheduledAt),
    bestOfText: `BO${item.bestOf}`,
    statusText: completed ? '已完成' : hasScore ? '进行中' : '尚未开赛',
    scoreText: completed || hasScore ? `${item.homeScore} : ${item.awayScore}` : 'VS'
  }
}

module.exports = { buildBracket, matchCode, roundLabel }
