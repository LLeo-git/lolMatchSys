const { call } = require('./cloud')

function getHome() {
  return call('esportsPublic', 'getHome')
}

function getHomePortal(tournamentId) {
  return call('esportsPublic', 'getHomePortal', tournamentId ? { tournamentId } : {})
}

function getHomeSummary(tournamentId) {
  return call('esportsPublic', 'getHomeSummary', { tournamentId })
}

function getTournamentDetail(tournamentId) {
  return call('esportsPublic', 'getTournamentDetail', { tournamentId })
}

function listPublicRegistrations(data) {
  return call('esportsPublic', 'listPublicRegistrations', data)
}

function listTeams(data) {
  return call('esportsPublic', 'listTeams', data)
}

function getTeamDetail(teamId) {
  return call('esportsPublic', 'getTeamDetail', { teamId })
}

function listMatches(data) {
  return call('esportsPublic', 'listMatches', data)
}

function getTournamentSchedule(tournamentId) {
  return call('esportsPublic', 'getTournamentSchedule', { tournamentId })
}

function getMatchDetail(matchId) {
  return call('esportsPublic', 'getMatchDetail', { matchId })
}

function listPlayers(data) {
  return call('esportsPublic', 'listPlayers', data)
}

function getPlayerDetail(data) {
  return call('esportsPublic', 'getPlayerDetail', data)
}

function resolvePlayerAvatars(playerIds) {
  return call('esportsPublic', 'resolvePlayerAvatars', { playerIds })
}

module.exports = { getHome, getHomePortal, getHomeSummary, getTournamentDetail, getTournamentSchedule, listPublicRegistrations, listTeams, getTeamDetail, listMatches, getMatchDetail, listPlayers, getPlayerDetail, resolvePlayerAvatars }
