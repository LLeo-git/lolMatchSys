const { call } = require('./cloud')

function getMe() {
  return call('esportsPlayer', 'getMe')
}

function login() {
  return call('esportsPlayer', 'login')
}

function logout() {
  return call('esportsPlayer', 'logout')
}

function deactivateAccount() {
  return call('esportsPlayer', 'deactivateMyAccount')
}

function updateMyProfile(input) {
  return call('esportsPlayer', 'updateMyProfile', { input })
}

function previewGameIdentityClaim(gameId) {
  return call('esportsPlayer', 'previewGameIdentityClaim', { gameId })
}

function requestGameIdentityClaim(gameId, reason = '') {
  return call('esportsPlayer', 'requestGameIdentityClaim', { gameId, reason })
}

function updateMyAvatar(avatarFileId) {
  return call('esportsPlayer', 'updateMyAvatar', { avatarFileId })
}

function getMyRegistration(tournamentId) {
  return call('esportsPlayer', 'getMyRegistration', { tournamentId })
}

function submitRegistration(data) {
  return call('esportsPlayer', 'submitRegistration', data)
}

function withdrawMyRegistration(tournamentId) {
  return call('esportsPlayer', 'withdrawMyRegistration', { tournamentId })
}

function listMyRegistrations() {
  return call('esportsPlayer', 'listMyRegistrations')
}

function getMyTeam(tournamentId) {
  return call('esportsPlayer', 'getMyTeam', { tournamentId })
}

function createTeam(data) {
  return call('esportsPlayer', 'createTeam', data)
}

function updateMyTeam(data) {
  return call('esportsPlayer', 'updateMyTeam', data)
}

function listInvitablePlayers(teamId) {
  return call('esportsPlayer', 'listInvitablePlayers', { teamId })
}

function invitePlayer(data) {
  return call('esportsPlayer', 'invitePlayer', data)
}

function respondInvitation(data) {
  return call('esportsPlayer', 'respondInvitation', data)
}

function cancelInvitation(invitationId) {
  return call('esportsPlayer', 'cancelInvitation', { invitationId })
}

function leaveTeam(teamId) {
  return call('esportsPlayer', 'leaveTeam', { teamId })
}

function removeMember(data) {
  return call('esportsPlayer', 'removeMember', data)
}

function disbandTeam(teamId) {
  return call('esportsPlayer', 'disbandTeam', { teamId })
}

function listMyInvitations(data) {
  return call('esportsPlayer', 'listMyInvitations', data)
}

function listMyMatches(data = {}) {
  return call('esportsPlayer', 'listMyMatches', data)
}

function createClientActionId(prefix) {
  return `${prefix}_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 12)}`
}

module.exports = {
  getMe,
  login,
  logout,
  deactivateAccount,
  updateMyProfile,
  previewGameIdentityClaim,
  requestGameIdentityClaim,
  updateMyAvatar,
  getMyRegistration,
  submitRegistration,
  withdrawMyRegistration,
  listMyRegistrations,
  getMyTeam,
  createTeam,
  updateMyTeam,
  listInvitablePlayers,
  invitePlayer,
  respondInvitation,
  cancelInvitation,
  leaveTeam,
  removeMember,
  disbandTeam,
  listMyInvitations,
  listMyMatches,
  createClientActionId
}
