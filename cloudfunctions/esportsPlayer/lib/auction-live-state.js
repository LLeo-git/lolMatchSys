const { ApiError, findById, requiredString } = require('./shared')
const open = require('./auction-open-core')
const dark = require('./auction-dark-core')
const roster = require('./auction-roster')
const live = require('./auction-live-projection')

async function getMyAuctionLiveState(data, context) {
  const sessionId = requiredString(data.sessionId, '拍卖场次', 128)
  const player = await findById(context.db, 'esports_players', context.playerId)
  if (!player || player.loggedOutAt) throw new ApiError('UNAUTHENTICATED', '请先登录')
  await open.settleExpired(context.db, context, sessionId)
  await dark.processExpired(context.db, context, sessionId)
  const child = { ...context, skipAutoSettle: true }
  const publicData = await live.readPublicAuction(context.db, sessionId)
  let openData = null
  let darkData = null
  let captain = false
  try {
    openData = await open.getCaptainOverview({ sessionId }, child)
    captain = true
    if (['dark_auction', 'completed'].includes(openData.session.status)) {
      darkData = await dark.getCaptainDarkOverview({ sessionId }, child)
    }
  } catch (error) {
    if (!['UNAUTHENTICATED', 'FORBIDDEN'].includes(error.code)) throw error
  }
  const reverse = await dark.reverseChoices({ sessionId }, child)
  const [rosterData, bidData] = captain
    ? await Promise.all([
      roster.listMyAuctionRoster({ sessionId }, child),
      openData.currentLot
        ? open.listCaptainBids({ sessionId, lotId: openData.currentLot.id, limit: 50 }, child)
        : { items: [] }
    ])
    : [{ items: [] }, { items: [] }]
  return {
    role: captain ? 'captain' : reverse.items.length ? 'player' : 'observer',
    public: publicData,
    open: openData,
    dark: darkData,
    reverseChoices: reverse.items,
    roster: rosterData.items,
    bids: bidData.items
  }
}

module.exports = { getMyAuctionLiveState }
