const crypto = require('node:crypto')
const tcb = require('@cloudbase/node-sdk')
const { ApiError } = require('./lib/shared')
const tournaments = require('./lib/tournaments')
const announcements = require('./lib/announcements')
const registrations = require('./lib/registrations')
const players = require('./lib/players')
const identityClaims = require('./lib/identity-claims')
const teamHandlers = require('./lib/teams')
const matchHandlers = require('./lib/matches')
const tournamentDeletion = require('./lib/tournament-deletion')
const stages = require('./lib/stages')
const stageRounds = require('./lib/stage-rounds')
const plan = require('./lib/plan')
const scheduleDeletion = require('./lib/schedule-deletion')
const auctions = require('./lib/auctions')
const auctionAccounts = require('./lib/auction-accounts')
const auctionPlayers = require('./lib/auction-players')
const auctionOpen = require('./lib/auction-open-core')
const auctionDark = require('./lib/auction-dark-core')
const auctionControls = require('./lib/auction-controls')
const auctionIntegration = require('./lib/auction-integration')
const auctionExport = require('./lib/auction-export')
const auctionUndo = require('./lib/auction-undo')
const auctionLive = require('./lib/auction-live-projection')
const auctionDeletion = require('./lib/auction-deletion')
const auctionTermination = require('./lib/auction-termination')
const honors = require('./lib/honors')

const app = tcb.init({ env: 'cloud1-d9geumc61a10a9703' })
const auth = app.auth()
const db = app.database()

const actions = {
  getSessionInfo: tournaments.getSessionInfo,
  getStageAutomation: tournaments.getStageAutomation,
  listHonors: honors.listHonors,
  saveHonor: honors.saveHonor,
  deleteHonor: honors.deleteHonor,
  createAuctionSession: auctions.createAuctionSession,
  listAuctionSessions: auctions.listAuctionSessions,
  getAuctionSession: auctions.getAuctionSession,
  updateAuctionSession: auctions.updateAuctionSession,
  duplicateAuctionSession: auctions.duplicateAuctionSession,
  cancelAuctionSession: auctions.cancelAuctionSession,
  getAuctionSessionDeletionSummary: auctionDeletion.getAuctionSessionDeletionSummary,
  deleteAuctionSession: auctionDeletion.deleteAuctionSession,
  terminateAuctionSession: auctionTermination.terminateAuctionSession,
  createAuctionTeam: auctionAccounts.createAuctionTeam,
  listAuctionTeams: auctionAccounts.listAuctionTeams,
  listAuctionPointLedger: auctionAccounts.listAuctionPointLedger,
  grantAuctionMatchReward: auctionAccounts.grantAuctionMatchReward,
  getAuctionFunding: auctionAccounts.getAuctionFunding,
  recalculateAuctionTeamPoints: auctionAccounts.recalculateAuctionTeamPoints,
  importAuctionPlayers: auctionPlayers.importAuctionPlayers,
  listAuctionPlayers: auctionPlayers.listAuctionPlayers,
  applyAuctionPlayerValueEvent: auctionPlayers.applyAuctionPlayerValueEvent,
  setAuctionPlayerValue: auctionPlayers.setAuctionPlayerValue,
  listAuctionValueLedger: auctionPlayers.listAuctionValueLedger,
  startAuctionSession: auctionOpen.startSession,
  startNextAuctionLot: auctionOpen.startNextLot,
  settleCurrentAuctionLot: auctionOpen.settleCurrentLot,
  getAuctionControl: auctionOpen.getAdminOverview,
  listAuctionBids: auctionOpen.listAdminBids,
  startDarkAuction: auctionDark.startDark,
  settleDarkAuction: auctionDark.settleDarkAuction,
  markDarkLotUnsold: auctionDark.markDarkLotUnsold,
  getDarkAuctionControl: auctionDark.getAdminDarkOverview,
  pauseAuctionSession: auctionControls.pauseAuction,
  resumeAuctionSession: auctionControls.resumeAuction,
  endCurrentAuctionLotNow: auctionControls.endOpenLotNow,
  endDarkAuctionNow: auctionControls.endDarkNow,
  settleAuctionMatchRewards: auctionIntegration.settleMatchRewards,
  previewAuctionPlacements: auctionIntegration.previewPlacements,
  applyAuctionPlacements: auctionIntegration.applyPlacements,
  getAuctionRosterPreview: auctionIntegration.getRosterPreview,
  syncAuctionRoster: auctionIntegration.syncRoster,
  exportAuctionSettlement: auctionExport.exportAuctionSettlement,
  undoAuctionBid: auctionUndo.undoAuctionBid,
  rebuildAuctionLiveProjection: auctionLive.rebuildPublicProjection,
  getDashboard: tournaments.getDashboard,
  listTournaments: tournaments.listTournaments,
  getTournament: tournaments.getTournament,
  saveTournament: tournaments.saveTournament,
  setTournamentVisibility: tournaments.setTournamentVisibility,
  setPinnedTournament: tournaments.setPinnedTournament,
  getTournamentDeletionSummary: tournamentDeletion.getTournamentDeletionSummary,
  deleteTournament: tournamentDeletion.deleteTournament,
  listStages: stages.listStages,
  previewStageSchedule: stages.previewStageSchedule,
  generateStageSchedule: stages.generateStageSchedule,
  getStageSchedule: stages.getStageSchedule,
  setStagePlanPublishStatus: stages.setStagePlanPublishStatus,
  bindStageTeams: stages.bindStageTeams,
  previewTournamentPlan: plan.previewTournamentPlan,
  generateTournamentPlan: plan.generateTournamentPlan,
  deleteTournamentPlan: plan.deleteTournamentPlan,
  setTournamentPlanPublishStatus: plan.setTournamentPlanPublishStatus,
  bindPlanTeams: plan.bindPlanTeams,
  deleteSchedule: scheduleDeletion.deleteSchedule,
  publishStageRound: stageRounds.publishStageRound,
  rescheduleStage: stageRounds.rescheduleStage,
  getStageStandings: stageRounds.getStageStandings,
  saveRules: tournaments.saveRules,
  publishRules: tournaments.publishRules,
  listAnnouncements: announcements.listAnnouncements,
  saveAnnouncement: announcements.saveAnnouncement,
  setAnnouncementPublishStatus: announcements.setAnnouncementPublishStatus,
  listRegistrations: registrations.listRegistrations,
  listRegistrationCandidates: registrations.listRegistrationCandidates,
  getRegistrationCandidate: registrations.getRegistrationCandidate,
  createRegistration: registrations.createRegistration,
  withdrawRegistration: registrations.withdrawRegistration,
  exportRegistrations: registrations.exportRegistrations,
  updateRegistration: registrations.updateRegistration,
  listPlayers: players.listPlayers,
  getPlayer: players.getPlayer,
  updatePlayer: players.updatePlayer,
  listIdentityClaims: identityClaims.listIdentityClaims,
  reviewIdentityClaim: identityClaims.reviewIdentityClaim,
  listTeams: teamHandlers.listTeams,
  getTeam: teamHandlers.getTeam,
  saveTeam: teamHandlers.saveTeam,
  lockTeam: teamHandlers.lockTeam,
  disbandTeam: teamHandlers.disbandTeam,
  assignGroup: teamHandlers.assignGroup,
  listGroups: teamHandlers.listGroups,
  saveGroup: teamHandlers.saveGroup,
  listMatches: matchHandlers.listMatches,
  getMatch: matchHandlers.getMatch,
  saveMatch: matchHandlers.saveMatch,
  publishMatch: matchHandlers.publishMatch,
  rescheduleMatch: matchHandlers.rescheduleMatch,
  voidMatch: matchHandlers.voidMatch
}

exports.main = async (event) => {
  const requestId = crypto.randomUUID()
  let uid = null
  try {
    const identity = auth.getUserInfo()
    uid = identity && identity.uid
    if (!uid) throw new ApiError('UNAUTHENTICATED', '请先登录')

    const adminResult = await db.collection('esports_admins')
      .where({ uid, role: 'admin', status: 'active' })
      .limit(1)
      .get()
    const admin = adminResult.data[0]
    if (!admin) throw new ApiError('FORBIDDEN', '当前账号没有赛事管理权限')

    const handler = actions[event && event.action]
    if (!handler) throw new ApiError('VALIDATION_ERROR', '不支持的操作')
    const data = event.data && typeof event.data === 'object' && !Array.isArray(event.data)
      ? event.data
      : {}
    const result = await handler(data, { db, app, admin, uid, actorType: 'admin', requestId })
    return { ok: true, data: result, requestId }
  } catch (error) {
    if (error instanceof ApiError) {
      return { ok: false, code: error.code, message: error.message, requestId }
    }
    const safeMessage = String(error.message || 'Unknown error').slice(0, 1000)
    try {
      await db.collection('esports_audit_logs').add({
        actorType: 'admin',
        actorId: uid || 'unauthenticated',
        action: event && event.action ? event.action : 'unknown',
        targetType: 'functionError',
        targetId: 'esportsAdmin',
        changedFields: ['runtimeError'],
        safeDiff: {
          message: safeMessage,
          code: error.code || 'UNKNOWN',
          stack: String(error.stack || '').slice(0, 3000)
        },
        requestId,
        schemaVersion: 1,
        createdAt: Date.now(),
        updatedAt: Date.now()
      })
    } catch (auditError) {
      console.error(`[esportsAdmin] ${requestId}: error audit failed: ${auditError.message}`)
    }
    console.error(`[esportsAdmin] ${requestId}: ${safeMessage}`)
    return { ok: false, code: 'INTERNAL_ERROR', message: '操作失败，请稍后重试', requestId }
  }
}
