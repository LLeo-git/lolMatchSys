const SELECTED_TOURNAMENT_KEY = 'tournament:selected'

// 报名与组队已合并为「报名并组队」阶段；报名截止时间只影响报名，不影响组队
function registrationWindowOpen(tournament) {
  if (tournament.registrationOpen === false) return false
  const now = Date.now()
  if (tournament.registrationStartAt && now < new Date(tournament.registrationStartAt).getTime()) return false
  if (tournament.registrationEndAt && now > new Date(tournament.registrationEndAt).getTime()) return false
  return true
}

function buildTournamentAction({ tournament, loggedIn, profile, registration, myTeam, invitations }) {
  const tournamentId = tournament.id
  if (tournament.stage === 'finished') {
    return { key: 'results', label: '查看赛果', path: `/pages/tournament/tournament?id=${tournamentId}`, type: 'navigate', tournamentId }
  }
  if (tournament.stage === 'running') {
    return { key: 'schedule', label: '查看赛程', path: `/pages/tournament/tournament?id=${tournamentId}`, type: 'navigate', tournamentId }
  }
  // 登录和资料完善都在设置页完成，保存后 navigateBack 回到发起页面
  const profilePath = `/pages/settings/settings?tournamentId=${tournamentId}`
  if (!loggedIn) {
    return { key: 'profile', label: '登录后报名', path: profilePath, type: 'navigate', tournamentId }
  }

  const team = myTeam && myTeam.team
  const activeRegistration = registration && registration.status === 'active'
  const invitationCount = invitations ? invitations.length : 0
  if (activeRegistration && !team && invitationCount) {
    return { key: 'invitations', label: `处理邀请（${invitationCount}）`, path: '/pages/invitations/invitations', type: 'navigate', tournamentId }
  }
  if (activeRegistration && !team) {
    return { key: 'team', label: '去创建或加入战队', path: `/pages/teams/teams?tournamentId=${tournamentId}`, type: 'navigate', tournamentId }
  }
  if (team) {
    if (team.status === 'locked') {
      return { key: 'schedule', label: '查看赛程', path: `/pages/tournament/tournament?id=${tournamentId}`, type: 'navigate', tournamentId }
    }
    if (team.isCaptain && team.memberCount < team.maxMembers) {
      return { key: 'manage-team', label: '邀请队友', path: `/pages/team/team?id=${team.id}`, type: 'navigate', tournamentId }
    }
    return { key: 'manage-team', label: '查看我的战队', path: `/pages/team/team?id=${team.id}`, type: 'navigate', tournamentId }
  }
  if (!profile || !profile.gameId || !profile.primaryPosition) {
    return { key: 'profile', label: '完善资料后报名', path: profilePath, type: 'navigate', tournamentId }
  }
  if (tournament.stage === 'registration' && registrationWindowOpen(tournament)) {
    return { key: 'register', label: '立即报名', path: '/pages/registration/registration', type: 'tab', tournamentId }
  }
  return { key: 'registrations', label: '查看报名名单', path: '/pages/registration/registration', type: 'tab', tournamentId }
}

async function resolveTournamentAction(tournament) {
  const player = require('../services/player')
  const me = await player.getMe()
  let registration = null
  let myTeam = null
  let invitations = []
  if (me.loggedIn) {
    const [registrationResult, teamResult, invitationResult] = await Promise.all([
      player.getMyRegistration(tournament.id),
      player.getMyTeam(tournament.id),
      player.listMyInvitations({ status: 'pending', limit: 50 })
    ])
    registration = registrationResult
    myTeam = teamResult
    invitations = invitationResult.items.filter((item) => item.tournamentId === tournament.id)
  }
  return buildTournamentAction({ tournament, loggedIn: me.loggedIn, profile: me.profile, registration, myTeam, invitations })
}

function goTournamentAction(action) {
  if (!action) return
  // switchTab 不能带参数，只有切 tab 时才借 storage 传递赛事；
  // navigateTo 的目标页都从 URL 取赛事，写 storage 反而会被「我的」页误读成待返回的赛事
  if (action.type === 'tab') {
    wx.setStorageSync(SELECTED_TOURNAMENT_KEY, action.tournamentId)
    wx.switchTab({ url: action.path })
    return
  }
  wx.navigateTo({ url: action.path })
}

module.exports = { SELECTED_TOURNAMENT_KEY, buildTournamentAction, goTournamentAction, resolveTournamentAction }
