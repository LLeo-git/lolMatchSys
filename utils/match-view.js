const { formatDateTime } = require('./format')
const { crestColor, initial } = require('./crest')

const WEEKDAYS = ['周日', '周一', '周二', '周三', '周四', '周五', '周六']

/**
 * 把公共对阵记录映射成展示字段。只做展示计算，不改变业务字段。
 * statusType: todo 未开赛 / live 进行中 / done 已完成 / void 已作废
 */
function toMatchView(item) {
  const completed = item.status === 'completed'
  const voided = item.status === 'void'
  const planning = Boolean(item.planning)
  const started = completed || item.homeScore + item.awayScore > 0
  const homeWin = started && item.homeScore > item.awayScore
  const awayWin = started && item.awayScore > item.homeScore
  return {
    ...item,
    scheduledAtText: formatDateTime(item.scheduledAt),
    bestOfText: `BO${item.bestOf}`,
    started,
    homeWin,
    awayWin,
    scoreText: started ? `${item.homeScore} : ${item.awayScore}` : 'VS',
    statusType: voided ? 'void' : completed ? 'done' : started ? 'live' : 'todo',
    statusText: planning ? '赛程预告' : voided ? '已作废' : completed ? '已完成' : started ? '进行中' : '尚未开赛',
    homeInitial: initial(item.homeTeamName),
    awayInitial: initial(item.awayTeamName),
    homeCrest: crestColor(item.homeTeamName),
    awayCrest: crestColor(item.awayTeamName)
  }
}

function dayKey(text) {
  const value = String(text || '')
  return /^\d{4}-\d{2}-\d{2}/.test(value) ? value.slice(0, 10) : ''
}

function dayLabel(key) {
  const matched = /^(\d{4})-(\d{2})-(\d{2})$/.exec(key)
  if (!matched) return '时间待定'
  const date = new Date(Number(matched[1]), Number(matched[2]) - 1, Number(matched[3]))
  return `${Number(matched[2])}月${Number(matched[3])}日 ${WEEKDAYS[date.getDay()]}`
}

/** 按比赛日分组，日期缺失的归入「时间待定」 */
function groupByDay(items) {
  const groups = []
  const index = {}
  items.forEach((item) => {
    const key = dayKey(item.scheduledAtText)
    if (index[key] === undefined) {
      index[key] = groups.length
      groups.push({ key, label: dayLabel(key), items: [] })
    }
    groups[index[key]].items.push(item)
  })
  return groups
}

module.exports = { toMatchView, groupByDay }
