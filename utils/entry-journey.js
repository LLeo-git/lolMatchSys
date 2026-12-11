// 参赛中心「我的参赛」：把 报名 → 组队 → 比赛 三步的当前状态算出来。
// 纯函数，不依赖 wx，方便单独测试。

const POSITION_LABELS = { top: '上路', jungle: '打野', mid: '中路', bot: '下路', support: '辅助' }

// listMatches 第一页已按“未完赛在前、开赛时间升序”排好，取第一场属于本队且未完赛的
function findNextMatch(matches, teamId) {
  if (!teamId || !Array.isArray(matches)) return null
  return matches.find((match) => (
    match
    && !match.isBye
    && !match.planning
    && match.status !== 'completed'
    && match.status !== 'void'
    && (match.homeTeamId === teamId || match.awayTeamId === teamId)
  )) || null
}

function buildEntryJourney({
  loggedIn = false,
  tournament = null,
  myRegistration = null,
  myTeam = null,
  invitationCount = 0,
  nextMatch = null,
  nextMatchTimeText = ''
} = {}) {
  const registered = Boolean(myRegistration && myRegistration.status === 'active')
  const team = myTeam && myTeam.team ? myTeam.team : null
  const registrationOpen = Boolean(tournament && tournament.registrationOpen)

  const signup = registered
    ? { key: 'signup', label: '报名', state: 'done', detail: `已报名 · ${POSITION_LABELS[myRegistration.position] || '位置待定'}`, action: '' }
    : {
      key: 'signup',
      label: '报名',
      state: 'current',
      detail: !loggedIn ? '登录后即可报名' : registrationOpen ? '报名开放中，在下方提交' : '当前不在报名时间',
      action: ''
    }

  let teamStep
  if (team) {
    teamStep = { key: 'team', label: '组队', state: 'done', detail: `${team.name} · ${team.memberCount || 0}/${team.maxMembers || 5} 人`, action: 'team' }
  } else if (registered && invitationCount > 0) {
    teamStep = { key: 'team', label: '组队', state: 'current', detail: `${invitationCount} 条邀请待处理`, action: 'invitations' }
  } else if (registered) {
    teamStep = { key: 'team', label: '组队', state: 'current', detail: '创建战队，或等队长邀请', action: 'teams' }
  } else {
    teamStep = { key: 'team', label: '组队', state: 'todo', detail: '报名后可创建或加入战队', action: 'teams' }
  }

  let matchStep
  if (team && nextMatch) {
    const opponent = nextMatch.homeTeamId === team.id ? nextMatch.awayTeamName : nextMatch.homeTeamName
    matchStep = {
      key: 'match',
      label: '比赛',
      state: 'current',
      detail: `下一场 vs ${opponent || '待定'}${nextMatchTimeText ? ` · ${nextMatchTimeText}` : ''}`,
      action: 'match',
      matchId: nextMatch.id
    }
  } else if (team) {
    matchStep = { key: 'match', label: '比赛', state: 'todo', detail: '赛程发布后在这里显示', action: 'schedule' }
  } else {
    matchStep = { key: 'match', label: '比赛', state: 'todo', detail: '组队完成后参加比赛', action: 'schedule' }
  }

  return [signup, teamStep, matchStep]
}

module.exports = { buildEntryJourney, findNextMatch }
