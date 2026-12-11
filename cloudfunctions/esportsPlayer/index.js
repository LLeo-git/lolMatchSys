const crypto = require('node:crypto')
const cloud = require('wx-server-sdk')
const tcb = require('@cloudbase/node-sdk')
const { ApiError, playerIdForOpenid } = require('./lib/shared')
const profile = require('./lib/profile')
const account = require('./lib/account')
const identityClaims = require('./lib/identity-claims')
const registrations = require('./lib/registrations')
const teams = require('./lib/teams')
const matches = require('./lib/matches')
const auctionOpen = require('./lib/auction-open-core')
const auctionDark = require('./lib/auction-dark-core')
const auctionRoster = require('./lib/auction-roster')
const auctionLiveState = require('./lib/auction-live-state')
const contentSecurity = require('./lib/content-security')

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV })
const app = tcb.init({ env: 'cloud1-d9geumc61a10a9703' })
const db = app.database()

const actions = {
  getMe: profile.getMe,
  login: profile.login,
  logout: profile.logout,
  updateMyProfile: profile.updateMyProfile,
  deactivateMyAccount: account.deactivateMyAccount,
  previewGameIdentityClaim: identityClaims.previewGameIdentityClaim,
  requestGameIdentityClaim: identityClaims.requestGameIdentityClaim,
  updateMyAvatar: profile.updateMyAvatar,
  getMyRegistration: registrations.getMyRegistration,
  submitRegistration: registrations.submitRegistration,
  withdrawMyRegistration: registrations.withdrawMyRegistration,
  listMyRegistrations: registrations.listMyRegistrations,
  getMyTeam: teams.getMyTeam,
  createTeam: teams.createTeam,
  updateMyTeam: teams.updateMyTeam,
  listInvitablePlayers: teams.listInvitablePlayers,
  invitePlayer: teams.invitePlayer,
  respondInvitation: teams.respondInvitation,
  cancelInvitation: teams.cancelInvitation,
  leaveTeam: teams.leaveTeam,
  removeMember: teams.removeMember,
  disbandTeam: teams.disbandTeam,
  listMyInvitations: teams.listMyInvitations,
  listMyMatches: matches.listMyMatches,
  getMyAuction: auctionOpen.getCaptainOverview,
  placeMyAuctionBid: auctionOpen.placeBid,
  listMyAuctionBids: auctionOpen.listCaptainBids,
  getMyDarkAuction: auctionDark.getCaptainDarkOverview,
  placeMyDarkBid: auctionDark.placeDarkBid,
  getMyAuctionReverseChoices: auctionDark.reverseChoices,
  selectMyAuctionTeam: auctionDark.reverseLot,
  listMyAuctionRoster: auctionRoster.listMyAuctionRoster,
  getMyAuctionLiveState: auctionLiveState.getMyAuctionLiveState
}

exports.main = async (event) => {
  const requestId = crypto.randomUUID()
  try {
    // 微信内容安全异步审核回调（控制台「消息推送」指向本函数）：没有用户身份，必须在身份校验前处理
    if (event && typeof event.Event === 'string' && /media_check/i.test(event.Event)) {
      return await contentSecurity.handleMediaCheckCallback(event, { db, requestId })
    }
    const { OPENID } = cloud.getWXContext()
    if (!OPENID) throw new ApiError('UNAUTHENTICATED', '无法确认微信身份')
    const handler = actions[event && event.action]
    if (!handler) throw new ApiError('VALIDATION_ERROR', '不支持的操作')
    const data = event.data && typeof event.data === 'object' && !Array.isArray(event.data)
      ? event.data
      : {}
    const result = await handler(data, {
      db,
      openid: OPENID,
      playerId: playerIdForOpenid(OPENID),
      actorType: 'player',
      requestId
    })
    return { ok: true, data: result, requestId }
  } catch (error) {
    if (error instanceof ApiError) {
      return { ok: false, code: error.code, message: error.message, requestId }
    }
    console.error(`[esportsPlayer] ${requestId}: ${error.message}`)
    const message = String(error.message || '')
    if (/transaction is busy|transaction is conflict|transaction does not exist/i.test(message)) {
      return { ok: false, code: 'CONFLICT', message: '系统繁忙，请稍后重试', requestId }
    }
    return { ok: false, code: 'INTERNAL_ERROR', message: '操作失败，请稍后重试', requestId }
  }
}
