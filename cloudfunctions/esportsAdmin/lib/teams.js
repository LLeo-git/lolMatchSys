const crypto = require('node:crypto')
const {
  ApiError,
  audit,
  deterministicId,
  findById,
  integerValue,
  optionalString,
  pagination,
  requiredString,
  rollbackTransaction,
  toIso
} = require('./shared')
const { safeAdvanceStage } = require('./stage-progression')

const POSITIONS = ['top', 'jungle', 'mid', 'bot', 'support']

function hashId(prefix, values) {
  return `${prefix}_${crypto.createHash('sha256').update(values.join(':')).digest('hex').slice(0, 32)}`
}

function memberIdFor(tournamentId, playerId) {
  return hashId('member', [tournamentId, playerId])
}

function registrationIdFor(tournamentId, playerId) {
  return hashId('reg', [tournamentId, playerId])
}

function nameValues(value) {
  const name = requiredString(value, '名称', 40)
  return { name, nameKey: name.normalize('NFKC').toLowerCase() }
}

function isDuplicateKey(error) {
  return error.code === 'DUPLICATE_KEY' || error.code === 'ALREADY_EXISTS'
    || /E11000|duplicate key/i.test(String(error.message || ''))
}

function publicProfile(snapshot) {
  const value = snapshot || {}
  return {
    nickname: value.nickname || '',
    displayGameId: value.displayGameId || '',
    primaryPosition: value.primaryPosition || null,
    secondaryPosition: value.secondaryPosition || null,
    currentRankLabel: value.currentRankLabel || '暂未设置'
  }
}

function mapMember(document) {
  return {
    playerId: document.playerId,
    position: document.position,
    status: document.status,
    joinedAt: toIso(document.joinedAt),
    removedAt: toIso(document.removedAt),
    profile: publicProfile(document.profileSnapshot)
  }
}

async function activeMembers(db, teamId) {
  const result = await db.collection('esports_team_members')
    .where({ teamId, status: 'active' })
    .orderBy('joinedAt', 'asc')
    .limit(6)
    .get()
  return result.data
}

async function groupName(db, groupId) {
  if (!groupId) return ''
  const group = await findById(db, 'esports_groups', groupId)
  return group ? group.name : ''
}

async function mapTeamSummary(db, team) {
  const [members, group] = await Promise.all([
    activeMembers(db, team._id),
    groupName(db, team.groupId)
  ])
  const captain = members.find((member) => member.playerId === team.captainPlayerId)
  return {
    id: team._id,
    tournamentId: team.tournamentId,
    name: team.name,
    status: team.status,
    source: team.source,
    captainPlayerId: team.captainPlayerId,
    captainProfile: captain ? publicProfile(captain.profileSnapshot) : null,
    memberCount: members.length,
    maxMembers: 5,
    groupId: team.groupId || null,
    groupName: group,
    version: team.version,
    updatedAt: toIso(team.updatedAt)
  }
}

async function listTeams(data, context) {
  const tournamentId = requiredString(data.tournamentId, 'tournamentId', 128)
  const status = data.status || 'active'
  if (!['active', 'forming', 'locked', 'disbanded', 'all'].includes(status)) {
    throw new ApiError('VALIDATION_ERROR', '战队状态无效')
  }
  const filter = { tournamentId }
  if (status === 'active') filter.status = context.db.command.in(['forming', 'locked'])
  else if (status !== 'all') filter.status = status
  const search = optionalString(data.search, 'search', 40)
  if (search) filter.nameKey = search.normalize('NFKC').toLowerCase()
  const { offset, limit } = pagination(data)
  const result = await context.db.collection('esports_teams')
    .where(filter)
    .orderBy('updatedAt', 'desc')
    .skip(offset)
    .limit(limit)
    .get()
  return {
    items: await Promise.all(result.data.map((team) => mapTeamSummary(context.db, team))),
    nextOffset: result.data.length === limit ? offset + limit : null
  }
}

async function getTeam(data, context) {
  const teamId = requiredString(data.teamId, 'teamId', 128)
  const team = await findById(context.db, 'esports_teams', teamId)
  if (!team) throw new ApiError('NOT_FOUND', '战队不存在')
  const members = await activeMembers(context.db, teamId)
  return {
    team: await mapTeamSummary(context.db, team),
    members: members.map(mapMember)
  }
}

async function publishedMatchForTeam(db, teamId) {
  for (const status of ['scheduled', 'completed']) {
    const home = await db.collection('esports_matches')
      .where({ homeTeamId: teamId, publishStatus: 'published', status })
      .limit(1)
      .get()
    if (home.data.length) return true
    const away = await db.collection('esports_matches')
      .where({ awayTeamId: teamId, publishStatus: 'published', status })
      .limit(1)
      .get()
    if (away.data.length) return true
  }
  return false
}

function memberInputs(data) {
  if (!Array.isArray(data.members) || data.members.length < 1 || data.members.length > 5) {
    throw new ApiError('VALIDATION_ERROR', '成员人数必须为 1 到 5 人')
  }
  const captainPlayerId = requiredString(data.captainPlayerId, 'captainPlayerId', 128)
  const ids = new Set()
  const members = data.members.map((member) => {
    const playerId = requiredString(member && member.playerId, 'playerId', 128)
    if (ids.has(playerId)) throw new ApiError('VALIDATION_ERROR', '成员不能重复')
    ids.add(playerId)
    if (!POSITIONS.includes(member.position)) throw new ApiError('VALIDATION_ERROR', '成员位置无效')
    return { playerId, position: member.position }
  })
  if (!ids.has(captainPlayerId)) throw new ApiError('VALIDATION_ERROR', '队长必须在成员列表中')
  return { captainPlayerId, members }
}

async function saveTeam(data, context) {
  const tournamentId = requiredString(data.tournamentId, 'tournamentId', 128)
  const values = nameValues(data.name)
  const { captainPlayerId, members } = memberInputs(data)
  const teamId = data.teamId
    ? requiredString(data.teamId, 'teamId', 128)
    : deterministicId('team', context.uid, data.clientActionId)
  const now = Date.now()
  const transaction = await context.db.startTransaction()
  try {
    const teamRef = transaction.collection('esports_teams').doc(teamId)
    const existing = await findById(transaction, 'esports_teams', teamId)
    if (existing && existing.status === 'disbanded') throw new ApiError('INVALID_STATE', '已解散战队不能直接恢复')
    if (existing && !data.teamId) {
      await rollbackTransaction(transaction, 'duplicate-save-team')
      return getTeam({ teamId }, context)
    }
    if (existing && await publishedMatchForTeam(transaction, teamId)) {
      throw new ApiError('INVALID_STATE', '该战队已有发布对阵，请先作废相关对阵')
    }
    const registrations = []
    for (const member of members) {
      const registration = await findById(
        transaction,
        'esports_registrations',
        registrationIdFor(data.tournamentId, member.playerId)
      )
      if (!registration || registration.status !== 'active') {
        throw new ApiError('VALIDATION_ERROR', '所有成员都必须具有本届有效报名')
      }
      registrations.push(registration)
    }
    if (registrations[0].tournamentId !== tournamentId) {
      throw new ApiError('VALIDATION_ERROR', '成员报名与目标赛事不一致')
    }
    const tournament = await findById(transaction, 'esports_tournaments', tournamentId)
    if (!tournament) throw new ApiError('NOT_FOUND', '赛事不存在')
    if (existing && existing.tournamentId !== tournamentId) {
      throw new ApiError('VALIDATION_ERROR', '不能跨赛事调整战队')
    }
    const oldMembers = existing ? await activeMembers(transaction, teamId) : []
    const nextIds = new Set(members.map((member) => member.playerId))
    for (const oldMember of oldMembers) {
      if (!nextIds.has(oldMember.playerId)) {
        await transaction.collection('esports_team_members').doc(oldMember._id).update({
          status: 'removed', removedAt: now, updatedAt: now
        })
      }
    }
    for (const [index, member] of members.entries()) {
      const registration = registrations[index]
      const memberRef = transaction.collection('esports_team_members')
        .doc(memberIdFor(tournamentId, member.playerId))
      const previous = await findById(transaction, 'esports_team_members', memberIdFor(tournamentId, member.playerId))
      if (previous && previous.status === 'active' && previous.teamId !== teamId) {
        throw new ApiError('ALREADY_IN_TEAM', '有成员已加入其他战队')
      }
      const sameTeam = previous && previous.teamId === teamId && previous.status === 'active'
      const memberValues = {
        tournamentId,
        teamId,
        playerId: member.playerId,
        position: member.position,
        status: 'active',
        joinedAt: sameTeam ? previous.joinedAt : now,
        removedAt: null,
        profileSnapshot: registration.profileSnapshot,
        updatedAt: now
      }
      if (previous) await memberRef.update(memberValues)
      else await memberRef.create({ ...memberValues, schemaVersion: 1, createdAt: now })
    }
    const teamValues = {
      tournamentId,
      name: values.name,
      nameKey: values.nameKey,
      captainPlayerId,
      status: existing ? existing.status : 'forming',
      source: existing ? existing.source : 'admin',
      groupId: existing ? existing.groupId || null : null,
      version: (existing ? existing.version || 0 : 0) + 1,
      updatedAt: now
    }
    if (existing) await teamRef.update(teamValues)
    else {
      await teamRef.create({
        _id: teamId,
        ...teamValues,
        logoFileId: null,
        disbandedAt: null,
        schemaVersion: 1,
        createdAt: now
      })
    }
    await transaction.commit()
  } catch (error) {
    await rollbackTransaction(transaction, error.message)
    if (isDuplicateKey(error)) throw new ApiError('CONFLICT', '该队名已被本届其他战队使用')
    throw error
  }
  await audit(context.db, context, 'saveTeam', 'team', teamId, ['name', 'captainPlayerId', 'members', 'version'])
  await safeAdvanceStage(context, tournamentId)
  return getTeam({ teamId }, context)
}

async function lockTeam(data, context) {
  const teamId = requiredString(data.teamId, 'teamId', 128)
  if (typeof data.locked !== 'boolean') throw new ApiError('VALIDATION_ERROR', 'locked 必须是布尔值')
  const now = Date.now()
  const transaction = await context.db.startTransaction()
  try {
    const ref = transaction.collection('esports_teams').doc(teamId)
    const team = await findById(transaction, 'esports_teams', teamId)
    if (!team || team.status === 'disbanded') throw new ApiError('NOT_FOUND', '战队不存在或已解散')
    if (await publishedMatchForTeam(transaction, teamId)) {
      throw new ApiError('INVALID_STATE', '该战队已有发布对阵，请先作废相关对阵')
    }
    await ref.update({
      status: data.locked ? 'locked' : 'forming',
      version: (team.version || 0) + 1,
      updatedAt: now
    })
    await transaction.commit()
    await audit(context.db, context, 'lockTeam', 'team', teamId, ['status', 'version'])
    await safeAdvanceStage(context, team.tournamentId)
    return getTeam({ teamId }, context)
  } catch (error) {
    await rollbackTransaction(transaction, error.message)
    throw error
  }
}

async function disbandTeam(data, context) {
  const teamId = requiredString(data.teamId, 'teamId', 128)
  const reason = requiredString(data.reason, '解散原因', 200)
  const now = Date.now()
  const transaction = await context.db.startTransaction()
  try {
    const ref = transaction.collection('esports_teams').doc(teamId)
    const team = await findById(transaction, 'esports_teams', teamId)
    if (!team) throw new ApiError('NOT_FOUND', '战队不存在')
    if (team.status === 'disbanded') {
      await rollbackTransaction(transaction, 'duplicate-disband-team')
      return mapTeamSummary(context.db, team)
    }
    if (await publishedMatchForTeam(transaction, teamId)) {
      throw new ApiError('INVALID_STATE', '该战队已有发布对阵，请先作废相关对阵')
    }
    const members = await activeMembers(transaction, teamId)
    for (const member of members) {
      await transaction.collection('esports_team_members').doc(member._id).update({
        status: 'removed', removedAt: now, updatedAt: now
      })
    }
    await transaction.collection('esports_team_invitations')
      .where({ teamId, status: 'pending' })
      .update({ status: 'cancelled', respondedAt: now, updatedAt: now })
    await ref.update({
      status: 'disbanded',
      nameKey: `${team.nameKey}:disbanded:${teamId}`,
      disbandReason: reason,
      disbandedAt: now,
      version: (team.version || 0) + 1,
      updatedAt: now
    })
    await transaction.commit()
    await audit(context.db, context, 'disbandTeam', 'team', teamId, ['status', 'members', 'disbandReason'])
    return mapTeamSummary(context.db, team)
  } catch (error) {
    await rollbackTransaction(transaction, error.message)
    throw error
  }
}

async function assignGroup(data, context) {
  const teamId = requiredString(data.teamId, 'teamId', 128)
  const groupId = data.groupId ? requiredString(data.groupId, 'groupId', 128) : null
  const now = Date.now()
  const transaction = await context.db.startTransaction()
  try {
    const ref = transaction.collection('esports_teams').doc(teamId)
    const team = await findById(transaction, 'esports_teams', teamId)
    if (!team || team.status === 'disbanded') throw new ApiError('NOT_FOUND', '战队不存在或已解散')
    if (groupId) {
      const group = await findById(transaction, 'esports_groups', groupId)
      if (!group || group.tournamentId !== team.tournamentId) throw new ApiError('VALIDATION_ERROR', '分组与战队不属于同一赛事')
    }
    if ((team.groupId || null) !== groupId && await publishedMatchForTeam(transaction, teamId)) {
      throw new ApiError('INVALID_STATE', '该战队已有发布对阵，请先作废相关对阵')
    }
    await ref.update({ groupId, version: (team.version || 0) + 1, updatedAt: now })
    await transaction.commit()
    await audit(context.db, context, 'assignGroup', 'team', teamId, ['groupId', 'version'])
    return getTeam({ teamId }, context)
  } catch (error) {
    await rollbackTransaction(transaction, error.message)
    throw error
  }
}

async function listGroups(data, context) {
  const tournamentId = requiredString(data.tournamentId, 'tournamentId', 128)
  const { offset, limit } = pagination(data)
  const result = await context.db.collection('esports_groups')
    .where({ tournamentId })
    .orderBy('createdAt', 'asc')
    .skip(offset)
    .limit(limit)
    .get()
  const items = await Promise.all(result.data.map(async (group) => {
    const count = await context.db.collection('esports_teams')
      .where({ groupId: group._id, status: context.db.command.in(['forming', 'locked']) })
      .count()
    return {
      id: group._id,
      tournamentId: group.tournamentId,
      name: group.name,
      teamCount: count.total,
      createdAt: toIso(group.createdAt),
      updatedAt: toIso(group.updatedAt)
    }
  }))
  return { items, nextOffset: result.data.length === limit ? offset + limit : null }
}

async function saveGroup(data, context) {
  const values = nameValues(data.name)
  const groupId = data.groupId
    ? requiredString(data.groupId, 'groupId', 128)
    : deterministicId('group', context.uid, data.clientActionId)
  const tournamentId = requiredString(data.tournamentId, 'tournamentId', 128)
  const now = Date.now()
  try {
    const tournament = await findById(context.db, 'esports_tournaments', tournamentId)
    if (!tournament) throw new ApiError('NOT_FOUND', '赛事不存在')
    const ref = context.db.collection('esports_groups').doc(groupId)
    const existing = await findById(context.db, 'esports_groups', groupId)
    if (existing && existing.tournamentId !== tournamentId) {
      throw new ApiError('VALIDATION_ERROR', '不能跨赛事调整分组')
    }
    const fields = { tournamentId, name: values.name, nameKey: values.nameKey, updatedAt: now }
    if (existing) await ref.update(fields)
    else await ref.create({ _id: groupId, ...fields, sortOrder: 0, schemaVersion: 1, createdAt: now })
    await audit(context.db, context, 'saveGroup', 'group', groupId, ['name'])
    return { id: groupId, ...fields, createdAt: toIso(existing ? existing.createdAt : now), updatedAt: toIso(now) }
  } catch (error) {
    if (isDuplicateKey(error)) throw new ApiError('CONFLICT', '该分组名称已存在')
    throw error
  }
}

module.exports = {
  assignGroup,
  disbandTeam,
  getTeam,
  listGroups,
  listTeams,
  lockTeam,
  saveGroup,
  saveTeam
}
