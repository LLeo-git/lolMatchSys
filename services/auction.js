const { call } = require('./cloud')
const { createClientActionId } = require('./player')

function listSessions() {
  return call('esportsPublic', 'listAuctionSessions')
}

function getPublic(sessionId) {
  return call('esportsPublic', 'getPublicAuction', { sessionId })
}

function getLiveState(sessionId) {
  return call('esportsPlayer', 'getMyAuctionLiveState', { sessionId })
}

function getMyOpen(sessionId) {
  return call('esportsPlayer', 'getMyAuction', { sessionId })
}

function getMyDark(sessionId) {
  return call('esportsPlayer', 'getMyDarkAuction', { sessionId })
}

function placeOpenBid(sessionId, lotId, amount, actionId) {
  return call('esportsPlayer', 'placeMyAuctionBid', {
    sessionId, lotId, amount, clientActionId: actionId || createClientActionId('open-bid')
  })
}

function placeDarkBid(sessionId, lotId, amount, actionId) {
  return call('esportsPlayer', 'placeMyDarkBid', {
    sessionId, lotId, amount, clientActionId: actionId || createClientActionId('dark-bid')
  })
}

function listMyBids(sessionId, lotId) {
  return call('esportsPlayer', 'listMyAuctionBids', { sessionId, lotId, limit: 50 })
}

function listMyRoster(sessionId) {
  return call('esportsPlayer', 'listMyAuctionRoster', { sessionId })
}

function getReverseChoices(sessionId) {
  return call('esportsPlayer', 'getMyAuctionReverseChoices', { sessionId })
}

function selectTeam(sessionId, lotId, teamId) {
  return call('esportsPlayer', 'selectMyAuctionTeam', { sessionId, lotId, teamId })
}

module.exports = {
  getMyDark,
  getMyOpen,
  getPublic,
  getLiveState,
  getReverseChoices,
  listMyBids,
  listMyRoster,
  listSessions,
  placeDarkBid,
  placeOpenBid,
  selectTeam
}
