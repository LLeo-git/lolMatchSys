const crypto = require('node:crypto')
const {
  ApiError,
  audit,
  findById,
  optionalGet,
  registrationId,
  requiredString,
  rollbackTransaction,
  toIso
} = require('./shared')
const { normalizeGameId, POSITIONS } = require('./profile')
const contentSecurity = require('./content-security')

function hashId(prefix, values) {
  return `${prefix}_${crypto.createHash('sha256').update(values.join(':')).digest('hex').slice(0, 32)}`
}

function teamIdFor(tournamentId, captainPlayerId, clientActionId) {
  return hashId('team', [tournamentId, captainPlayerId, clientActionId])
}

function memberIdFor(tournamentId, playerId) {
  return hashId('member', [tournamentId, playerId])
}

function invitationIdFor(tournamentId, teamId, inviteePlayerId) {
  return hashId('invite', [tournamentId, teamId, inviteePlayerId])
}

function tournamentIdFrom(data) {
  return requiredString(data.tournamentId, 'tournamentId', 128)
}

function teamIdFrom(data) {
  return requiredString(data.teamId, 'teamId', 128)
}

function nameValues(value) {
  const name = requiredString(value, '队名', 40)
  return { name, nameKey: name.normalize('NFKC').toLowerCase() }
}

function snapshot(player) {
  return {
    nickname: player.nickname,
    gameName: player.gameName,
    gameTag: player.gameTag,
    displayGameId: player.displayGameId,
    gameIdKey: player.gameIdKey,
    primaryPosition: player.primaryPosition,
    secondaryPosition: player.secondaryPosition,
    currentRank: player.currentRank,
    currentRankLabel: player.currentRankLabel
  }
}

function publicProfile(value) {
  const profile = value || {}
  return {
    nickname: profile.nickname || '未命名选手',
    gameId: profile.displayGameId || '未绑定游戏 ID',
    currentRankLabel: profile.currentRankLabel || '暂未设置'
  }
}

function mapMember(document, isCaptain) {
  return {
    playerId: document.playerId,
    position: document.position,
    joinedAt: toIso(document.joinedAt),
    isCaptain,
    profile: publicProfile(document.profileSnapshot)
  }
}

function mapInvitation(document) {
  return {
    id: document._id,
    tournamentId: document.tournamentId,
    teamId: document.teamId,
    position: document.position,
    status: document.status,
    invitee: publicProfile(document.inviteeSnapshot),
    inviter: publicProfile(document.inviterSnapshot),
    createdAt: toIso(document.createdAt),
    respondedAt: toIso(document.respondedAt)
  }
}

function isDuplicateKey(error) {
  return error.code === 'DUPLICATE_KEY' || error.code === 'ALREADY_EXISTS'
    || /E11000|duplicate key/i.test(String(error.message || ''))
}

async function visibleTournament(reference, tournamentId) {
  const tournament = await optionalGet(reference.collection('esports_tournaments').doc(tournamentId))
  if (!tournament || tournament.visibility !== 'visible') {
    throw new ApiError('NOT_FOUND', '赛事不存在或尚未公开')
  }
  return tournament
}

async function currentPlayer(reference, playerId) {
  const player = await optionalGet(reference.collection('esports_players').doc(playerId))
  if (!player || player.loggedOutAt) throw new ApiError('UNAUTHENTICATED', '请先登录')
  return player
}

async function requireRegistration(reference, tournamentId, playerId) {
  const registration = await optionalGet(
    reference.collection('esports_registrations').doc(registrationId(tournamentId, playerId))
  )
  if (!registration || registration.status !== 'active') {
    throw new ApiError('REGISTRATION_REQUIRED', '请先完成本届有效报名')
  }
  return registration
}

function assertCaptain(team, playerId) {
  if (team.captainPlayerId !== playerId) throw new ApiError('FORBIDDEN', '只有队长可以执行此操作')
}

function assertModifiable(team) {
  if (team.status === 'disbanded') throw new ApiError('INVALID_STATE', '战队已解散')
  if (team.status === 'locked' || team.groupId) {
    throw new ApiError('TEAM_LOCKED', '战队已锁定或已分组，不能修改')
  }
  if (team.status !== 'forming') throw new ApiError('INVALID_STATE', '当前战队状态不可修改')
}

async function activeMembers(reference, teamId) {
  const result = await reference.collection('esports_team_members')
    .where({ teamId, status: 'active' })
    .orderBy('joinedAt', 'asc')
    .limit(6)
    .get()
  return result.data
}

async function allDocuments(reference, collection, filter, orderField) {
  const items = []
  let offset = 0
  for (;;) {
    const result = await reference.collection(collection).where(filter)
      .orderBy(orderField, 'asc').skip(offset).limit(100).get()
    items.push(...result.data)
    if (result.data.length < 100) return items
    offset += result.data.length
  }
}

async function listInvitablePlayers(data, context) {
  const teamId = teamIdFrom(data)
  const team = await findById(context.db, 'esports_teams', teamId)
  if (!team) throw new ApiError('NOT_FOUND', '战队不存在')
  await visibleTournament(context.db, team.tournamentId)
  assertCaptain(team, context.playerId)
  assertModifiable(team)
  const [registrations, members, invitations] = await Promise.all([
    allDocuments(context.db, 'esports_registrations', { tournamentId: team.tournamentId, status: 'active' }, 'submittedAt'),
    allDocuments(context.db, 'esports_team_members', { tournamentId: team.tournamentId, status: 'active' }, 'joinedAt'),
    allDocuments(context.db, 'esports_team_invitations', { teamId, status: 'pending' }, 'createdAt')
  ])
  const memberIds = new Set(members.map((member) => member.playerId))
  const invitedIds = new Set(invitations.map((invitation) => invitation.inviteePlayerId))
  return {
    items: registrations.filter((registration) => (
      registration.playerId !== context.playerId
      && !memberIds.has(registration.playerId)
      && !invitedIds.has(registration.playerId)
    )).map((registration) => ({
      gameId: registration.profileSnapshot?.displayGameId || '未绑定游戏 ID',
      nickname: registration.profileSnapshot?.nickname || '未命名选手',
      currentRankLabel: registration.profileSnapshot?.currentRankLabel || '暂未设置',
      position: registration.position
    }))
  }
}

async function getMyTeam(data, context) {
  const tournamentId = tournamentIdFrom(data)
  const member = await findById(context.db, 'esports_team_members', memberIdFor(tournamentId, context.playerId))
  if (!member || member.status !== 'active') return { team: null, members: [], pendingInvitations: [] }
  const team = await findById(context.db, 'esports_teams', member.teamId)
  if (!team || team.status === 'disbanded') throw new ApiError('INVALID_STATE', '战队成员关系异常')
  const members = await activeMembers(context.db, team._id)
  const isCaptain = team.captainPlayerId === context.playerId
  let pendingInvitations = []
  if (isCaptain) {
    const result = await context.db.collection('esports_team_invitations')
      .where({ teamId: team._id, status: 'pending' })
      .orderBy('createdAt', 'asc')
      .limit(50)
      .get()
    pendingInvitations = result.data.map(mapInvitation)
  }
  return {
    team: {
      id: team._id,
      tournamentId: team.tournamentId,
      name: team.name,
      status: team.status,
      source: team.source,
      groupId: team.groupId || null,
      version: team.version,
      memberCount: members.length,
      maxMembers: 5,
      isCaptain,
      canEdit: isCaptain && team.status === 'forming' && !team.groupId,
      createdAt: toIso(team.createdAt),
      updatedAt: toIso(team.updatedAt)
    },
    members: members.map((item) => mapMember(item, item.playerId === team.captainPlayerId)),
    pendingInvitations
  }
}

async function createTeam(data, context) {
  const tournamentId = tournamentIdFrom(data)
  const clientActionId = requiredString(data.clientActionId, 'clientActionId', 128)
  const values = nameValues(data.name)
  await contentSecurity.assertTextSafe(values.name, context, '队名')
  const id = teamIdFor(tournamentId, context.playerId, clientActionId)
  const now = Date.now()
  const transaction = await context.db.startTransaction()
  try {
    await visibleTournament(transaction, tournamentId)
    const [player, registration] = await Promise.all([
      currentPlayer(transaction, context.playerId),
      requireRegistration(transaction, tournamentId, context.playerId)
    ])
    const teamRef = transaction.collection('esports_teams').doc(id)
    const existingTeam = await optionalGet(teamRef)
    if (existingTeam) {
      if (existingTeam.status === 'forming' && existingTeam.nameKey === values.nameKey
        && existingTeam.captainPlayerId === context.playerId) {
        await rollbackTransaction(transaction, 'duplicate-create-team')
        return getMyTeam({ tournamentId }, context)
      }
      throw new ApiError('CONFLICT', '本次创建操作已失效，请刷新后重试')
    }
    const memberRef = transaction.collection('esports_team_members').doc(memberIdFor(tournamentId, context.playerId))
    const existingMember = await optionalGet(memberRef)
    if (existingMember && existingMember.status === 'active') {
      throw new ApiError('ALREADY_IN_TEAM', '你本届已加入其他战队')
    }
    await teamRef.create({
      _id: id,
      tournamentId,
      name: values.name,
      nameKey: values.nameKey,
      logoFileId: null,
      captainPlayerId: context.playerId,
      status: 'forming',
      source: 'player',
      groupId: null,
      version: 1,
      disbandedAt: null,
      schemaVersion: 1,
      createdAt: now,
      updatedAt: now
    })
    const memberValues = {
      tournamentId,
      teamId: id,
      playerId: context.playerId,
      position: registration.position,
      status: 'active',
      joinedAt: now,
      removedAt: null,
      profileSnapshot: snapshot(player),
      updatedAt: now
    }
    if (existingMember) await memberRef.update(memberValues)
    else await memberRef.create({ ...memberValues, schemaVersion: 1, createdAt: now })
    await transaction.commit()
  } catch (error) {
    await rollbackTransaction(transaction, error.message)
    if (isDuplicateKey(error)) throw new ApiError('CONFLICT', '该队名已被本届其他战队使用')
    throw error
  }
  await audit(context.db, context, 'createTeam', 'team', id, ['name', 'captainPlayerId', 'members'])
  return getMyTeam({ tournamentId }, context)
}

async function updateMyTeam(data, context) {
  const teamId = teamIdFrom(data)
  const values = nameValues(data.name)
  await contentSecurity.assertTextSafe(values.name, context, '队名')
  const now = Date.now()
  const transaction = await context.db.startTransaction()
  try {
    const teamRef = transaction.collection('esports_teams').doc(teamId)
    const team = await optionalGet(teamRef)
    if (!team) throw new ApiError('NOT_FOUND', '战队不存在')
    assertCaptain(team, context.playerId)
    assertModifiable(team)
    if (team.nameKey === values.nameKey && team.name === values.name) {
      await rollbackTransaction(transaction, 'duplicate-team-name')
      return getMyTeam({ tournamentId: team.tournamentId }, context)
    }
    await teamRef.update({ name: values.name, nameKey: values.nameKey, version: (team.version || 0) + 1, updatedAt: now })
    await transaction.commit()
    await audit(context.db, context, 'updateMyTeam', 'team', teamId, ['name', 'version'])
    return getMyTeam({ tournamentId: team.tournamentId }, context)
  } catch (error) {
    await rollbackTransaction(transaction, error.message)
    if (isDuplicateKey(error)) throw new ApiError('CONFLICT', '该队名已被本届其他战队使用')
    throw error
  }
}

async function invitePlayer(data, context) {
  const teamId = teamIdFrom(data)
  if (!POSITIONS.includes(data.position)) throw new ApiError('VALIDATION_ERROR', '邀请位置无效')
  const game = normalizeGameId(data.gameId)
  if (!game.gameIdKey) throw new ApiError('VALIDATION_ERROR', '请输入完整游戏 ID')
  const now = Date.now()
  const transaction = await context.db.startTransaction()
  try {
    const teamRef = transaction.collection('esports_teams').doc(teamId)
    const team = await optionalGet(teamRef)
    if (!team) throw new ApiError('NOT_FOUND', '战队不存在')
    await visibleTournament(transaction, team.tournamentId)
    assertCaptain(team, context.playerId)
    assertModifiable(team)
    const inviter = await currentPlayer(transaction, context.playerId)
    const registrations = await transaction.collection('esports_registrations')
      .where({ tournamentId: team.tournamentId, gameIdKey: game.gameIdKey, status: 'active' })
      .limit(1)
      .get()
    const registration = registrations.data[0]
    if (!registration) throw new ApiError('NOT_FOUND', '未找到本届有效报名的该游戏 ID')
    if (registration.playerId === context.playerId) throw new ApiError('CONFLICT', '不能邀请自己')
    const memberRef = transaction.collection('esports_team_members')
      .doc(memberIdFor(team.tournamentId, registration.playerId))
    const existingMember = await optionalGet(memberRef)
    if (existingMember && existingMember.status === 'active') {
      throw new ApiError('ALREADY_IN_TEAM', '该选手本届已加入战队')
    }
    const invitationId = invitationIdFor(team.tournamentId, teamId, registration.playerId)
    const invitationRef = transaction.collection('esports_team_invitations').doc(invitationId)
    const existingInvitation = await optionalGet(invitationRef)
    if (existingInvitation && existingInvitation.status === 'pending') {
      await rollbackTransaction(transaction, 'duplicate-pending-invitation')
      return mapInvitation(existingInvitation)
    }
    const members = await activeMembers(transaction, teamId)
    if (members.length >= 5) throw new ApiError('TEAM_FULL', '战队成员已满')
    const invitee = await optionalGet(transaction.collection('esports_players').doc(registration.playerId))
    if (!invitee || invitee.loggedOutAt) throw new ApiError('NOT_FOUND', '该选手当前不可邀请')
    const values = {
      tournamentId: team.tournamentId,
      teamId,
      inviterPlayerId: context.playerId,
      inviteePlayerId: registration.playerId,
      inviterSnapshot: snapshot(inviter),
      inviteeSnapshot: invitee ? snapshot(invitee) : registration.profileSnapshot,
      position: data.position,
      status: 'pending',
      respondedAt: null,
      createdAt: now,
      updatedAt: now
    }
    if (existingInvitation) await invitationRef.update(values)
    else await invitationRef.create({ _id: invitationId, ...values, schemaVersion: 1 })
    await transaction.commit()
    await audit(context.db, context, 'invitePlayer', 'teamInvitation', invitationId, ['status', 'position', 'inviteePlayerId'])
    return mapInvitation({ _id: invitationId, ...values })
  } catch (error) {
    await rollbackTransaction(transaction, error.message)
    if (isDuplicateKey(error)) throw new ApiError('CONFLICT', '邀请已存在，请刷新后查看')
    throw error
  }
}

async function respondInvitation(data, context) {
  const invitationId = requiredString(data.invitationId, 'invitationId', 128)
  if (!['accept', 'reject'].includes(data.decision)) {
    throw new ApiError('VALIDATION_ERROR', '邀请处理决定无效')
  }
  const now = Date.now()
  const transaction = await context.db.startTransaction()
  try {
    const invitationRef = transaction.collection('esports_team_invitations').doc(invitationId)
    const invitation = await optionalGet(invitationRef)
    if (!invitation || invitation.inviteePlayerId !== context.playerId) {
      throw new ApiError('NOT_FOUND', '邀请不存在')
    }
    if (invitation.status !== 'pending') {
      const expectedStatus = data.decision === 'accept' ? 'accepted' : 'rejected'
      if (invitation.status === expectedStatus) {
        await rollbackTransaction(transaction, 'duplicate-invitation-response')
        return mapInvitation(invitation)
      }
      throw new ApiError('INVALID_STATE', '邀请已处理，请刷新后查看')
    }
    if (data.decision === 'reject') {
      await invitationRef.update({ status: 'rejected', respondedAt: now, updatedAt: now })
      await transaction.commit()
      await audit(context.db, context, 'rejectInvitation', 'teamInvitation', invitationId, ['status', 'respondedAt'])
      return mapInvitation({ ...invitation, status: 'rejected', respondedAt: now, updatedAt: now })
    }
    const teamRef = transaction.collection('esports_teams').doc(invitation.teamId)
    const team = await optionalGet(teamRef)
    if (!team) throw new ApiError('NOT_FOUND', '战队不存在')
    await visibleTournament(transaction, team.tournamentId)
    assertModifiable(team)
    const [player] = await Promise.all([
      currentPlayer(transaction, context.playerId),
      requireRegistration(transaction, team.tournamentId, context.playerId)
    ])
    const memberRef = transaction.collection('esports_team_members')
      .doc(memberIdFor(team.tournamentId, context.playerId))
    const existingMember = await optionalGet(memberRef)
    if (existingMember && existingMember.status === 'active') {
      throw new ApiError('ALREADY_IN_TEAM', '你本届已加入其他战队')
    }
    const members = await activeMembers(transaction, team._id)
    if (members.length >= 5) throw new ApiError('TEAM_FULL', '战队成员已满')
    const memberValues = {
      tournamentId: team.tournamentId,
      teamId: team._id,
      playerId: context.playerId,
      position: invitation.position,
      status: 'active',
      joinedAt: now,
      removedAt: null,
      profileSnapshot: snapshot(player),
      updatedAt: now
    }
    if (existingMember) await memberRef.update(memberValues)
    else await memberRef.create({ ...memberValues, schemaVersion: 1, createdAt: now })
    await invitationRef.update({ status: 'accepted', respondedAt: now, updatedAt: now })
    await teamRef.update({ version: (team.version || 0) + 1, updatedAt: now })
    await transaction.commit()
    await audit(context.db, context, 'acceptInvitation', 'teamInvitation', invitationId, ['status', 'respondedAt', 'members'])
    return mapInvitation({ ...invitation, status: 'accepted', respondedAt: now, updatedAt: now })
  } catch (error) {
    await rollbackTransaction(transaction, error.message)
    if (isDuplicateKey(error)) throw new ApiError('ALREADY_IN_TEAM', '你本届已加入其他战队')
    throw error
  }
}

async function cancelInvitation(data, context) {
  const invitationId = requiredString(data.invitationId, 'invitationId', 128)
  const now = Date.now()
  const transaction = await context.db.startTransaction()
  try {
    const invitationRef = transaction.collection('esports_team_invitations').doc(invitationId)
    const invitation = await optionalGet(invitationRef)
    if (!invitation) throw new ApiError('NOT_FOUND', '邀请不存在')
    const team = await optionalGet(transaction.collection('esports_teams').doc(invitation.teamId))
    if (!team) throw new ApiError('NOT_FOUND', '战队不存在')
    assertCaptain(team, context.playerId)
    assertModifiable(team)
    if (invitation.status === 'cancelled') {
      await rollbackTransaction(transaction, 'duplicate-cancel-invitation')
      return mapInvitation(invitation)
    }
    if (invitation.status !== 'pending') throw new ApiError('INVALID_STATE', '只有待处理邀请可以取消')
    await invitationRef.update({ status: 'cancelled', respondedAt: now, updatedAt: now })
    await transaction.commit()
    await audit(context.db, context, 'cancelInvitation', 'teamInvitation', invitationId, ['status', 'respondedAt'])
    return mapInvitation({ ...invitation, status: 'cancelled', respondedAt: now, updatedAt: now })
  } catch (error) {
    await rollbackTransaction(transaction, error.message)
    throw error
  }
}

async function leaveTeam(data, context) {
  const teamId = teamIdFrom(data)
  const now = Date.now()
  const transaction = await context.db.startTransaction()
  try {
    const teamRef = transaction.collection('esports_teams').doc(teamId)
    const team = await optionalGet(teamRef)
    if (!team) throw new ApiError('NOT_FOUND', '战队不存在')
    assertModifiable(team)
    if (team.captainPlayerId === context.playerId) {
      throw new ApiError('CONFLICT', '队长不能直接退出，请解散战队或由管理员更换队长')
    }
    const memberRef = transaction.collection('esports_team_members')
      .doc(memberIdFor(team.tournamentId, context.playerId))
    const member = await optionalGet(memberRef)
    if (!member || member.teamId !== teamId) {
      throw new ApiError('NOT_FOUND', '你不是该战队成员')
    }
    if (member.status === 'removed') {
      await rollbackTransaction(transaction, 'duplicate-leave-team')
      return { teamId, status: 'removed' }
    }
    if (member.status !== 'active') throw new ApiError('NOT_FOUND', '你不是该战队成员')
    await memberRef.update({ status: 'removed', removedAt: now, updatedAt: now })
    await teamRef.update({ version: (team.version || 0) + 1, updatedAt: now })
    await transaction.commit()
    await audit(context.db, context, 'leaveTeam', 'team', teamId, ['members', 'version'])
    return { teamId, status: 'removed' }
  } catch (error) {
    await rollbackTransaction(transaction, error.message)
    throw error
  }
}

async function removeMember(data, context) {
  const teamId = teamIdFrom(data)
  const playerId = requiredString(data.playerId, 'playerId', 128)
  const now = Date.now()
  const transaction = await context.db.startTransaction()
  try {
    const teamRef = transaction.collection('esports_teams').doc(teamId)
    const team = await optionalGet(teamRef)
    if (!team) throw new ApiError('NOT_FOUND', '战队不存在')
    assertCaptain(team, context.playerId)
    assertModifiable(team)
    if (playerId === team.captainPlayerId) throw new ApiError('CONFLICT', '不能移除队长')
    const memberRef = transaction.collection('esports_team_members')
      .doc(memberIdFor(team.tournamentId, playerId))
    const member = await optionalGet(memberRef)
    if (!member || member.teamId !== teamId || member.status !== 'active') {
      throw new ApiError('NOT_FOUND', '成员不存在或已离开')
    }
    await memberRef.update({ status: 'removed', removedAt: now, updatedAt: now })
    await teamRef.update({ version: (team.version || 0) + 1, updatedAt: now })
    await transaction.commit()
    await audit(context.db, context, 'removeMember', 'team', teamId, ['members', 'version'])
    return { teamId, playerId, status: 'removed' }
  } catch (error) {
    await rollbackTransaction(transaction, error.message)
    throw error
  }
}

async function disbandTeam(data, context) {
  const teamId = teamIdFrom(data)
  const now = Date.now()
  const transaction = await context.db.startTransaction()
  try {
    const teamRef = transaction.collection('esports_teams').doc(teamId)
    const team = await optionalGet(teamRef)
    if (!team) throw new ApiError('NOT_FOUND', '战队不存在')
    assertCaptain(team, context.playerId)
    if (team.status === 'disbanded') {
      await rollbackTransaction(transaction, 'duplicate-disband-team')
      return { teamId, status: 'disbanded' }
    }
    assertModifiable(team)
    const members = await activeMembers(transaction, teamId)
    for (const member of members) {
      await transaction.collection('esports_team_members').doc(member._id).update({
        status: 'removed', removedAt: now, updatedAt: now
      })
    }
    await transaction.collection('esports_team_invitations')
      .where({ teamId, status: 'pending' })
      .update({ status: 'cancelled', respondedAt: now, updatedAt: now })
    await teamRef.update({
      status: 'disbanded',
      nameKey: `${team.nameKey}:disbanded:${teamId}`,
      disbandedAt: now,
      version: (team.version || 0) + 1,
      updatedAt: now
    })
    await transaction.commit()
    await audit(context.db, context, 'disbandTeam', 'team', teamId, ['status', 'members', 'invitations'])
    return { teamId, status: 'disbanded' }
  } catch (error) {
    await rollbackTransaction(transaction, error.message)
    throw error
  }
}

async function listMyInvitations(data, context) {
  const status = data.status || 'pending'
  if (!['pending', 'accepted', 'rejected', 'cancelled', 'all'].includes(status)) {
    throw new ApiError('VALIDATION_ERROR', '邀请状态无效')
  }
  const offset = Number.isInteger(data.offset) && data.offset >= 0 ? data.offset : 0
  const limit = Number.isInteger(data.limit) && data.limit > 0 ? Math.min(data.limit, 50) : 20
  const filter = { inviteePlayerId: context.playerId }
  if (status !== 'all') filter.status = status
  const result = await context.db.collection('esports_team_invitations')
    .where(filter)
    .orderBy('createdAt', 'desc')
    .skip(offset)
    .limit(limit)
    .get()
  const items = await Promise.all(result.data.map(async (invitation) => {
    const [team, tournament] = await Promise.all([
      findById(context.db, 'esports_teams', invitation.teamId),
      findById(context.db, 'esports_tournaments', invitation.tournamentId)
    ])
    return {
      ...mapInvitation(invitation),
      teamName: team ? team.name : '战队已解散',
      tournamentName: tournament ? tournament.name : '赛事不存在'
    }
  }))
  return { items, nextOffset: result.data.length === limit ? offset + limit : null }
}

module.exports = {
  cancelInvitation,
  createTeam,
  disbandTeam,
  getMyTeam,
  invitationIdFor,
  invitePlayer,
  leaveTeam,
  listInvitablePlayers,
  listMyInvitations,
  memberIdFor,
  removeMember,
  respondInvitation,
  updateMyTeam
}
