const { toIso } = require('./shared')
const live = require('./auction-live-projection')

const PUBLIC_STATUSES = ['open_auction', 'dark_auction', 'completed']

function mapSession(document) {
  return {
    id: document._id,
    tournamentId: document.tournamentId,
    name: document.name,
    status: document.status,
    isDemo: Boolean(document.isDemo),
    pausedAt: toIso(document.pausedAt),
    startedAt: toIso(document.startedAt),
    completedAt: toIso(document.completedAt),
    updatedAt: toIso(document.updatedAt)
  }
}

// 场次跟着赛事走：只保留所属赛事仍公开可见的场次，隐藏赛事的场次不能出现在公开列表里。
// 例外：isDemo 演示场次（假数据、不产生真实出价）和没有 tournamentId 的场次，不参与过滤。
async function visibleTournamentIds(context, ids) {
  const unique = [...new Set(ids.filter(Boolean))]
  const visible = new Set()
  for (let start = 0; start < unique.length; start += 100) {
    const result = await context.db.collection('esports_tournaments')
      .where({ _id: context.db.command.in(unique.slice(start, start + 100)), visibility: 'visible' })
      .field({ _id: true })
      .limit(100)
      .get()
    for (const item of result.data) visible.add(item._id)
  }
  return visible
}

async function listAuctionSessions(data, context) {
  const result = await context.db.collection('auction_sessions').orderBy('updatedAt', 'desc').limit(100).get()
  const sessions = result.data.filter((item) => PUBLIC_STATUSES.includes(item.status))
  const visible = await visibleTournamentIds(context, sessions.map((item) => item.tournamentId))
  return {
    items: sessions
      // 演示场次是假数据、不产生真实出价，不受赛事可见性约束；其余场次必须挂在公开赛事上
      .filter((item) => item.isDemo || !item.tournamentId || visible.has(item.tournamentId))
      .map(mapSession)
  }
}

async function getPublicAuction(data, context) {
  return live.readPublicAuction(context.db, data.sessionId)
}

module.exports = { getPublicAuction, listAuctionSessions }
