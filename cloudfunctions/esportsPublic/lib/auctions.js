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

async function listAuctionSessions(data, context) {
  const result = await context.db.collection('auction_sessions').orderBy('updatedAt', 'desc').limit(100).get()
  return { items: result.data.filter((item) => PUBLIC_STATUSES.includes(item.status)).map(mapSession) }
}

async function getPublicAuction(data, context) {
  return live.readPublicAuction(context.db, data.sessionId)
}

module.exports = { getPublicAuction, listAuctionSessions }
