const { findById } = require('./shared')

const POSITIONS = ['top', 'jungle', 'mid', 'bot', 'support']
// 报名与组队已合并为「报名并组队」，旧值仅作兼容
const REGISTRATION_STAGES = ['registration', 'signup', 'teaming']

function automationConfig(tournament) {
  return {
    enabled: Boolean(tournament.autoStageEnabled),
    teams: tournament.autoAdvanceTeams !== false
  }
}

async function registrationProgress(db, tournament) {
  const slots = tournament.slots || {}
  const total = POSITIONS.reduce((sum, position) => sum + (slots[position] || 0), 0)
  const counter = await findById(db, 'esports_registration_counters', tournament._id)
  let counts = counter?.positionCounts
  if (!counts) {
    const result = await db.collection('esports_registrations')
      .where({ tournamentId: tournament._id, status: 'active' }).limit(1000).get()
    counts = Object.fromEntries(POSITIONS.map((position) => [position, 0]))
    for (const registration of result.data) counts[registration.position] = (counts[registration.position] || 0) + 1
  }
  const used = POSITIONS.reduce((sum, position) => sum + (counts[position] || 0), 0)
  const ready = total > 0 && POSITIONS.every((position) => (slots[position] || 0) >= 0
    && (counts[position] || 0) >= (slots[position] || 0))
  return { used, total, ready }
}

async function teamProgress(db, tournament) {
  const expected = Math.max(0, ...Object.values(tournament.slots || {}).map((value) => Number(value) || 0))
  const teams = expected ? (await db.collection('esports_teams')
    .where({ tournamentId: tournament._id }).limit(100).get()).data : []
  const lockedTeams = teams.filter((team) => team.status === 'locked').slice(0, expected)
  let complete = 0
  for (const team of lockedTeams) {
    const members = await db.collection('esports_team_members')
      .where({ teamId: team._id, status: 'active' }).limit(6).get()
    if (members.data.length === 5) complete += 1
  }
  const invitations = expected ? await db.collection('esports_team_invitations')
    .where({ tournamentId: tournament._id, status: 'pending' }).limit(1).get() : { data: [{}] }
  const stages = expected ? await db.collection('esports_stages')
    .where({ tournamentId: tournament._id }).limit(1).get() : { data: [] }
  const matches = expected && !stages.data.length ? await db.collection('esports_matches')
    .where({ tournamentId: tournament._id }).limit(1).get() : { data: [] }
  const hasSchedule = Boolean(stages.data.length || matches.data.length)
  const ready = expected > 0 && lockedTeams.length >= expected && complete >= expected
    && invitations.data.length === 0 && hasSchedule
  return {
    expected,
    locked: teams.filter((team) => team.status === 'locked').length,
    complete,
    pendingInvitations: invitations.data.length,
    hasSchedule,
    ready
  }
}

async function advanceStage(context, tournament, stage, reason) {
  const now = Date.now()
  await context.db.collection('esports_tournaments').doc(tournament._id).update({
    stage,
    stageChangedBy: 'auto',
    stageChangeReason: reason,
    updatedAt: now
  })
  await context.db.collection('esports_audit_logs').add({
    actorType: 'system',
    actorId: 'stage-progression',
    action: 'autoAdvanceStage',
    targetType: 'tournament',
    targetId: tournament._id,
    changedFields: ['stage'],
    before: { stage: tournament.stage },
    after: { stage },
    reason,
    requestId: context.requestId,
    schemaVersion: 1,
    createdAt: now,
    updatedAt: now
  })
  return { advanced: true, before: tournament.stage, stage }
}

async function maybeAdvanceStage(context) {
  const tournamentId = context.tournamentId
  const tournament = await findById(context.db, 'esports_tournaments', tournamentId)
  if (!tournament || !tournament.autoStageEnabled) return { advanced: false }
  if (REGISTRATION_STAGES.includes(tournament.stage) && tournament.autoAdvanceTeams !== false) {
    const progress = await teamProgress(context.db, tournament)
    if (progress.ready) return advanceStage(context, tournament, 'running', '参赛战队已全部锁定、五人完整且赛程已生成')
  }
  return { advanced: false }
}

async function safeAdvanceStage(context, tournamentId) {
  try {
    return await maybeAdvanceStage({ ...context, tournamentId })
  } catch (error) {
    console.error(`[stage-progression] ${tournamentId}: ${error.message}`)
    return { advanced: false, error: error.message }
  }
}

async function getStageAutomation(data, context) {
  const tournament = await findById(context.db, 'esports_tournaments', data.tournamentId)
  if (!tournament) return null
  const [registration, teams] = await Promise.all([
    registrationProgress(context.db, tournament),
    teamProgress(context.db, tournament)
  ])
  return { stage: tournament.stage, config: automationConfig(tournament), registration, teams }
}

module.exports = { getStageAutomation, registrationProgress, safeAdvanceStage, teamProgress }
