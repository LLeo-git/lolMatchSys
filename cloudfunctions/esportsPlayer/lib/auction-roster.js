const { requiredString, toIso } = require('./shared')
const open = require('./auction-open-core')

async function listMyAuctionRoster(data, context) {
  const sessionId = requiredString(data.sessionId, '拍卖场次', 128)
  const account = await open.captainAccount(context.db, sessionId, context.playerId)
  const result = await context.db.collection('auction_roster').where({ sessionId, teamId: account.teamId }).limit(1000).get()
  const items = result.data.sort((a, b) => b.createdAt - a.createdAt).map((item) => ({
    id: item._id,
    playerId: item.playerId,
    profile: item.profileSnapshot,
    lotId: item.lotId,
    price: item.price,
    status: item.status,
    createdAt: toIso(item.createdAt)
  }))
  return { items }
}

module.exports = { listMyAuctionRoster }
