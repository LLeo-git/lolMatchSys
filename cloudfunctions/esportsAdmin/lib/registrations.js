const crypto = require('node:crypto')
const {
  ApiError,
  audit,
  booleanValue,
  findById,
  first,
  optionalString,
  pagination,
  requiredString,
  rollbackTransaction,
  toIso
} = require('./shared')
const { mapPlayer } = require('./players')
const { safeAdvanceStage } = require('./stage-progression')

const POSITIONS = ['top', 'jungle', 'mid', 'bot', 'support']
const GAME_ID_PATTERN = /^[\u4e00-\u9fa5a-zA-Z0-9+]{3,16}#[a-zA-Z0-9]{3,5}$/

function emptyCounts() {
  return Object.fromEntries(POSITIONS.map((position) => [position, 0]))
}

function optionalTransactionGet(reference) {
  return reference.get().then(first).catch((error) => {
    if (error.code === 'DOCUMENT_NOT_FOUND' || error.message === 'Document not found') return null
    throw error
  })
}

function registrationHash(tournamentId, playerId) {
  return `reg_${crypto.createHash('sha256').update(`${tournamentId}:${playerId}`).digest('hex').slice(0, 32)}`
}

function receiptNumber() {
  return `R${Date.now().toString(36).toUpperCase()}${crypto.randomBytes(3).toString('hex').toUpperCase()}`
}

function registrationIsOpen(tournament, now) {
  const withinWindow = (!tournament.registrationStartAt || now >= tournament.registrationStartAt)
    && (!tournament.registrationEndAt || now <= tournament.registrationEndAt)
  return ['registration', 'signup', 'teaming'].includes(tournament.stage)
    && tournament.registrationEnabled && withinWindow
}

function assertRegistrationOpen(tournament, now) {
  if (!registrationIsOpen(tournament, now)) {
    throw new ApiError('REGISTRATION_CLOSED', '当前赛事未开放报名')
  }
}

function displayProfile(document, player) {
  const snapshot = document.profileSnapshot || {}
  if (!player) return snapshot
  return {
    nickname: player.nickname || snapshot.nickname || '未命名选手',
    displayGameId: player.displayGameId || '未绑定游戏 ID',
    primaryPosition: player.primaryPosition || null,
    secondaryPosition: player.secondaryPosition || null,
    currentRankLabel: player.currentRankLabel || '暂未设置',
    highestRankLabel: player.highestRankLabel || '暂未设置'
  }
}

async function currentPlayers(db, documents) {
  const playerIds = [...new Set(documents.map((document) => document.playerId).filter(Boolean))]
  const players = new Map()
  for (let offset = 0; offset < playerIds.length; offset += 100) {
    const result = await db.collection('esports_players')
      .where({ _id: db.command.in(playerIds.slice(offset, offset + 100)) })
      .limit(100)
      .get()
    for (const player of result.data) players.set(player._id, player)
  }
  return players
}

function mapAdminRegistration(document, player) {
  return {
    id: document._id,
    tournamentId: document.tournamentId,
    playerId: document.playerId,
    position: document.position,
    willingSubstitute: document.willingSubstitute,
    status: document.status,
    receiptNo: document.receiptNo,
    profile: displayProfile(document, player),
    auctionValue: player ? player.auctionValue || 0 : 0,
    withdrawReason: document.withdrawReason,
    withdrawnBy: document.withdrawnBy,
    submittedAt: toIso(document.submittedAt),
    withdrawnAt: toIso(document.withdrawnAt),
    updatedAt: toIso(document.updatedAt)
  }
}

function searchKey(value) {
  const search = optionalString(value, 'search', 22)
  if (!search) return null
  if (!GAME_ID_PATTERN.test(search)) throw new ApiError('VALIDATION_ERROR', '请输入完整游戏 ID')
  const [name, tag] = search.split('#')
  return `${name.normalize('NFKC')}#${tag.normalize('NFKC')}`.toLowerCase()
}

async function registrationFilter(data, context) {
  const tournamentId = requiredString(data.tournamentId, 'tournamentId', 128)
  const status = data.status || 'active'
  if (!['active', 'withdrawn'].includes(status)) throw new ApiError('VALIDATION_ERROR', '报名状态无效')
  const filter = { tournamentId, status }
  if (data.position) {
    if (!POSITIONS.includes(data.position)) throw new ApiError('VALIDATION_ERROR', '位置无效')
    filter.position = data.position
  }
  const gameIdKey = searchKey(data.search)
  if (gameIdKey) {
    const players = await context.db.collection('esports_players').where({ gameIdKey }).limit(1).get()
    filter.playerId = players.data[0]?._id || '__missing_current_player__'
  }
  return { filter, status, tournamentId, gameIdKey }
}

async function listRegistrations(data, context) {
  const { filter, tournamentId } = await registrationFilter(data, context)
  const { offset, limit } = pagination(data)
  const [result, counter, tournament] = await Promise.all([
    context.db.collection('esports_registrations')
      .where(filter)
      .orderBy('submittedAt', 'asc')
      .skip(offset)
      .limit(limit)
      .get(),
    findById(context.db, 'esports_registration_counters', tournamentId),
    findById(context.db, 'esports_tournaments', tournamentId)
  ])
  if (!tournament) throw new ApiError('NOT_FOUND', '赛事不存在')
  const players = await currentPlayers(context.db, result.data)
  return {
    tournament: {
      id: tournament._id,
      name: tournament.name,
      stage: tournament.stage,
      registrationEnabled: tournament.registrationEnabled,
      registrationStartAt: toIso(tournament.registrationStartAt),
      registrationEndAt: toIso(tournament.registrationEndAt),
      allowSecondaryPosition: Boolean(tournament.allowSecondaryPosition),
      registrationOpen: registrationIsOpen(tournament, Date.now()),
      slots: tournament.slots
    },
    positionCounts: counter ? counter.positionCounts : emptyCounts(),
    items: result.data.map((document) => mapAdminRegistration(document, players.get(document.playerId))),
    nextOffset: result.data.length === limit ? offset + limit : null
  }
}

async function getRegistrationCandidate(data, context) {
  const tournamentId = requiredString(data.tournamentId, 'tournamentId', 128)
  const gameIdKey = searchKey(data.gameId)
  if (!gameIdKey) throw new ApiError('VALIDATION_ERROR', '请输入完整游戏 ID')
  const tournament = await findById(context.db, 'esports_tournaments', tournamentId)
  if (!tournament) throw new ApiError('NOT_FOUND', '赛事不存在')
  const players = await context.db.collection('esports_players').where({ gameIdKey }).limit(1).get()
  const player = players.data[0]
  if (!player) throw new ApiError('NOT_FOUND', '未找到绑定该游戏 ID 的选手')
  const registration = await findById(context.db, 'esports_registrations', registrationHash(tournamentId, player._id))
  return {
    player: mapPlayer(player),
    registration: registration ? mapAdminRegistration(registration, player) : null
  }
}

const CANDIDATE_PAGE_SIZE = 100

function sortById(documents) {
  return [...documents].sort((left, right) => (left._id < right._id ? -1 : left._id > right._id ? 1 : 0))
}

async function searchPlayersByKeyword(db, keyword, offset, limit) {
  const needle = keyword.toLowerCase()
  const matched = []
  let scanOffset = 0
  for (;;) {
    const result = await db.collection('esports_players')
      .orderBy('_id', 'asc').skip(scanOffset).limit(CANDIDATE_PAGE_SIZE).get()
    for (const player of result.data) {
      const haystack = `${player.displayGameId || ''} ${player.nickname || ''}`.toLowerCase()
      if (haystack.includes(needle)) matched.push(player)
    }
    if (result.data.length < CANDIDATE_PAGE_SIZE || matched.length > offset + limit) break
    scanOffset += result.data.length
  }
  return {
    items: sortById(matched).slice(offset, offset + limit),
    nextOffset: matched.length > offset + limit ? offset + limit : null
  }
}

async function registrationsByPlayer(db, tournamentId, players) {
  const ids = players.map((player) => registrationHash(tournamentId, player._id))
  const found = new Map()
  for (let offset = 0; offset < ids.length; offset += 100) {
    const result = await db.collection('esports_registrations')
      .where({ _id: db.command.in(ids.slice(offset, offset + 100)) })
      .limit(100)
      .get()
    for (const document of result.data) found.set(document.playerId, document)
  }
  return found
}

function mapCandidate(player, registration) {
  // 代报名不再要求主位置：报名位置由管理员在弹窗里手选，主位置只是资料字段
  const blockedReason = player.loggedOutAt
    ? '已退出登录'
    : !player.gameIdKey
      ? '未绑定游戏 ID'
      : ''
  return {
    player: mapPlayer(player),
    loggedOut: Boolean(player.loggedOutAt),
    selectable: !blockedReason,
    blockedReason,
    registration: registration
      ? {
        status: registration.status,
        position: registration.position,
        receiptNo: registration.receiptNo,
        willingSubstitute: Boolean(registration.willingSubstitute),
        submittedAt: toIso(registration.submittedAt)
      }
      : null
  }
}

async function listRegistrationCandidates(data, context) {
  const tournamentId = requiredString(data.tournamentId, 'tournamentId', 128)
  const keyword = optionalString(data.keyword, 'keyword', 40)
  const { offset, limit } = pagination(data)
  const db = context.db
  const tournament = await findById(db, 'esports_tournaments', tournamentId)
  if (!tournament) throw new ApiError('NOT_FOUND', '赛事不存在')
  let players
  let nextOffset = null
  if (keyword) {
    const result = await searchPlayersByKeyword(db, keyword, offset, limit)
    players = result.items
    nextOffset = result.nextOffset
  } else {
    const result = await db.collection('esports_players')
      .orderBy('_id', 'asc').skip(offset).limit(limit).get()
    players = result.data
    nextOffset = result.data.length === limit ? offset + limit : null
  }
  const registrations = await registrationsByPlayer(db, tournamentId, players)
  return {
    items: players.map((player) => mapCandidate(player, registrations.get(player._id))),
    nextOffset,
    truncated: false
  }
}

async function createRegistration(data, context) {
  const tournamentId = requiredString(data.tournamentId, 'tournamentId', 128)
  const playerId = requiredString(data.playerId, 'playerId', 128)
  const position = requiredString(data.position, '报名位置', 30)
  if (!POSITIONS.includes(position)) throw new ApiError('VALIDATION_ERROR', '报名位置无效')
  const willingSubstitute = booleanValue(data.willingSubstitute, '愿意替补')
  const reason = optionalString(data.reason, '代报名原因', 200)
  const now = Date.now()
  const id = registrationHash(tournamentId, playerId)
  const transaction = await context.db.startTransaction()
  let completedRegistration = null
  let duplicate = false
  let restored = false
  let beforeStatus = null
  let positionCounts = null
  try {
    const tournament = await optionalTransactionGet(transaction.collection('esports_tournaments').doc(tournamentId))
    if (!tournament) throw new ApiError('NOT_FOUND', '赛事不存在')
    const player = await optionalTransactionGet(transaction.collection('esports_players').doc(playerId))
    if (!player || player.loggedOutAt) throw new ApiError('NOT_FOUND', '选手不存在或已退出登录')
    if (!player.gameIdKey) {
      throw new ApiError('VALIDATION_ERROR', '该选手尚未绑定游戏 ID，请先在用户名单修正资料')
    }
    const registrationRef = transaction.collection('esports_registrations').doc(id)
    const existing = await optionalTransactionGet(registrationRef)
    beforeStatus = existing ? existing.status : null
    if (existing && existing.status === 'active') {
      duplicate = true
      completedRegistration = existing
      await rollbackTransaction(transaction, 'duplicate-admin-registration')
    } else {
      assertRegistrationOpen(tournament, now)
      restored = Boolean(existing && existing.status === 'withdrawn')
      const counterRef = transaction.collection('esports_registration_counters').doc(tournamentId)
      const counter = await optionalTransactionGet(counterRef)
      positionCounts = { ...emptyCounts(), ...(counter ? counter.positionCounts : {}) }
      const limit = tournament.slots && tournament.slots[position]
      if (!Number.isInteger(limit) || limit <= 0 || positionCounts[position] >= limit) {
        throw new ApiError('POSITION_FULL', '该位置名额已满')
      }
      positionCounts[position] += 1
      const profileSnapshot = {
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
      const values = {
        tournamentId,
        playerId,
        profileSnapshot,
        gameIdKey: player.gameIdKey,
        position,
        willingSubstitute,
        status: 'active',
        receiptNo: receiptNumber(),
        withdrawReason: '',
        withdrawnBy: null,
        withdrawnAt: null,
        submittedAt: now,
        updatedAt: now
      }
      if (existing) {
        await registrationRef.update({ $set: values })
      } else {
        await registrationRef.create({ ...values, schemaVersion: 1, createdAt: now })
      }
      if (counter) {
        await counterRef.update({ $set: { positionCounts, version: (counter.version || 0) + 1, updatedAt: now } })
      } else {
        await counterRef.create({
          tournamentId,
          positionCounts,
          version: 1,
          schemaVersion: 1,
          createdAt: now,
          updatedAt: now
        })
      }
      await transaction.commit()
      completedRegistration = await findById(context.db, 'esports_registrations', id)
    }
  } catch (error) {
    if (!completedRegistration) await rollbackTransaction(transaction, error.message)
    throw error
  }
  await audit(context.db, context, 'createRegistration', 'registration', id, ['status', 'position', 'positionCounts'], {
    reason,
    duplicate,
    restored,
    before: { status: beforeStatus },
    after: { status: completedRegistration.status, position: completedRegistration.position, willingSubstitute: completedRegistration.willingSubstitute },
    positionCounts
  })
  await safeAdvanceStage(context, tournamentId)
  const players = await currentPlayers(context.db, [completedRegistration])
  return {
    registration: mapAdminRegistration(completedRegistration, players.get(completedRegistration.playerId)),
    duplicate,
    restored
  }
}

async function withdrawRegistration(data, context) {
  const tournamentId = requiredString(data.tournamentId, 'tournamentId', 128)
  const playerId = requiredString(data.playerId, 'playerId', 128)
  const reason = requiredString(data.reason, 'reason', 200)
  const id = registrationHash(tournamentId, playerId)
  const now = Date.now()
  const transaction = await context.db.startTransaction()
  let withdrawn = null
  try {
    const tournament = await optionalTransactionGet(transaction.collection('esports_tournaments').doc(tournamentId))
    if (!tournament) throw new ApiError('NOT_FOUND', '赛事不存在')
    const withinWindow = (!tournament.registrationStartAt || now >= tournament.registrationStartAt)
      && (!tournament.registrationEndAt || now <= tournament.registrationEndAt)
    if (!['registration', 'signup', 'teaming'].includes(tournament.stage) || !tournament.registrationEnabled || !withinWindow) {
      throw new ApiError('REGISTRATION_CLOSED', '名单已冻结，请先合法重开报名')
    }
    const registrationRef = transaction.collection('esports_registrations').doc(id)
    const registration = await optionalTransactionGet(registrationRef)
    if (!registration) throw new ApiError('NOT_FOUND', '报名记录不存在')
    if (registration.status === 'withdrawn') {
      withdrawn = registration
      await rollbackTransaction(transaction, 'duplicate-admin-withdraw')
    } else {
      const counterRef = transaction.collection('esports_registration_counters').doc(tournamentId)
      const counter = await optionalTransactionGet(counterRef)
      if (counter) {
        const positionCounts = { ...emptyCounts(), ...counter.positionCounts }
        positionCounts[registration.position] = Math.max(0, positionCounts[registration.position] - 1)
        await counterRef.update({ positionCounts, version: (counter.version || 0) + 1, updatedAt: now })
      }
      await registrationRef.update({
        status: 'withdrawn',
        withdrawReason: reason,
        withdrawnBy: `admin:${context.uid}`,
        withdrawnAt: now,
        updatedAt: now
      })
      await transaction.commit()
      withdrawn = await findById(context.db, 'esports_registrations', id)
    }
  } catch (error) {
    if (!withdrawn) await rollbackTransaction(transaction, error.message)
    throw error
  }
  await audit(context.db, context, 'withdrawRegistration', 'registration', id, ['status', 'withdrawReason', 'positionCounts'])
  const players = await currentPlayers(context.db, [withdrawn])
  return mapAdminRegistration(withdrawn, players.get(withdrawn.playerId))
}

async function updateRegistration(data, context) {
  const registrationId = requiredString(data.registrationId, 'registrationId', 128)
  const position = requiredString(data.position, '报名位置', 30)
  if (!POSITIONS.includes(position)) throw new ApiError('VALIDATION_ERROR', '报名位置无效')
  if (typeof data.willingSubstitute !== 'boolean') throw new ApiError('VALIDATION_ERROR', '愿意替补必须是布尔值')
  const willingSubstitute = booleanValue(data.willingSubstitute, '愿意替补')
  const reason = optionalString(data.reason, '调整原因', 200)
  const now = Date.now()
  const transaction = await context.db.startTransaction()
  let beforeAudit = null
  let afterAudit = null
  let positionCounts = null
  try {
    const registration = await optionalTransactionGet(transaction.collection('esports_registrations').doc(registrationId))
    if (!registration) throw new ApiError('NOT_FOUND', '报名记录不存在')
    const tournamentId = registration.tournamentId
    const tournament = await optionalTransactionGet(transaction.collection('esports_tournaments').doc(tournamentId))
    if (!tournament) throw new ApiError('NOT_FOUND', '赛事不存在')
    if (!['registration', 'signup', 'teaming'].includes(tournament.stage)) {
      throw new ApiError('INVALID_STATE', '只有报名并组队阶段可以调整报名')
    }
    if (registration.status !== 'active') throw new ApiError('INVALID_STATE', '已撤回报名不能调整')
    const members = await transaction.collection('esports_team_members')
      .where({ tournamentId, playerId: registration.playerId, status: 'active' }).limit(1).get()
    if (members.data.length) throw new ApiError('INVALID_STATE', '选手已入队，请先调整或解除阵容后再修改报名')
    beforeAudit = { position: registration.position, willingSubstitute: registration.willingSubstitute }
    if (registration.position === position && registration.willingSubstitute === willingSubstitute) {
      await rollbackTransaction(transaction, 'duplicate-registration-update')
      const players = await currentPlayers(context.db, [registration])
      return mapAdminRegistration(registration, players.get(registration.playerId))
    }
    if (registration.position !== position) {
      const counterRef = transaction.collection('esports_registration_counters').doc(tournamentId)
      const counter = await optionalTransactionGet(counterRef)
      if (!counter) throw new ApiError('INVALID_STATE', '报名计数不存在，请先核对数据')
      const slots = tournament.slots || {}
      const used = counter.positionCounts?.[position] || 0
      const capacity = Number.isInteger(slots[position]) ? slots[position] : 0
      if (used >= capacity) throw new ApiError('POSITION_FULL', '目标位置名额已满')
      positionCounts = { ...emptyCounts(), ...counter.positionCounts }
      positionCounts[registration.position] = Math.max(0, positionCounts[registration.position] - 1)
      positionCounts[position] += 1
      await counterRef.update({ $set: { positionCounts, version: (counter.version || 0) + 1, updatedAt: now } })
    }
    afterAudit = { position, willingSubstitute }
    await transaction.collection('esports_registrations').doc(registrationId).update({
      $set: { position, willingSubstitute, updatedAt: now }
    })
    await transaction.commit()
  } catch (error) {
    await rollbackTransaction(transaction, error.message)
    throw error
  }
  await audit(context.db, context, 'updateRegistration', 'registration', registrationId, ['position', 'willingSubstitute', 'positionCounts'], {
    reason,
    before: beforeAudit,
    after: afterAudit,
    positionCounts
  })
  const updated = await findById(context.db, 'esports_registrations', registrationId)
  const players = await currentPlayers(context.db, [updated])
  return mapAdminRegistration(updated, players.get(updated.playerId))
}

const MAX_EXPORT_ROWS = 1000
const POSITION_LABELS = { top: '上路', jungle: '打野', mid: '中路', bot: '下路', support: '辅助' }

function csvCell(value) {
  let text = value === undefined || value === null ? '' : String(value)
  if (/^\s*[=+\-@]/.test(text) || /^[\t\r]/.test(text)) text = `'${text}`
  return `"${text.replace(/"/g, '""')}"`
}

function buildRegistrationsCsv(documents, includeWithdrawReason, players = new Map()) {
  const headers = ['回执编号', '游戏 ID', '昵称', '主位置', '副位置', '当前段位', '报名位置', '愿意替补', '状态', '提交时间', '撤回时间']
  if (includeWithdrawReason) headers.push('撤回原因（仅管理）')
  const rows = documents.map((document) => {
    const profile = displayProfile(document, players.get(document.playerId))
    const row = [
      document.receiptNo,
      profile.displayGameId,
      profile.nickname,
      POSITION_LABELS[profile.primaryPosition] || '',
      POSITION_LABELS[profile.secondaryPosition] || '',
      profile.currentRankLabel,
      POSITION_LABELS[document.position] || document.position,
      document.willingSubstitute ? '是' : '否',
      document.status === 'active' ? '有效' : '已撤回',
      toIso(document.submittedAt),
      toIso(document.withdrawnAt)
    ]
    if (includeWithdrawReason) row.push(document.withdrawReason)
    return row
  })
  return `\uFEFF${[headers, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n')}\r\n`
}

async function exportRegistrations(data, context) {
  const { filter, status, tournamentId, gameIdKey } = await registrationFilter(data, context)
  const tournament = await findById(context.db, 'esports_tournaments', tournamentId)
  if (!tournament) throw new ApiError('NOT_FOUND', '赛事不存在')
  const documents = []
  let offset = 0
  for (;;) {
    const result = await context.db.collection('esports_registrations')
      .where(filter).orderBy('submittedAt', 'asc').skip(offset).limit(100).get()
    documents.push(...result.data)
    if (documents.length > MAX_EXPORT_ROWS) {
      throw new ApiError('EXPORT_LIMIT_EXCEEDED', `单次最多导出 ${MAX_EXPORT_ROWS} 条，请缩小筛选范围`)
    }
    if (result.data.length < 100) break
    offset += result.data.length
  }
  const safeName = tournament.name.replace(/[\\/:*?"<>|]/g, '_').slice(0, 60) || '赛事'
  const dateText = new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString().slice(0, 19).replace('T', '-').replace(/:/g, '')
  const players = await currentPlayers(context.db, documents)
  await audit(context.db, context, 'exportRegistrations', 'tournament', tournamentId, ['csv'], {
    status,
    position: filter.position || null,
    gameIdKey: gameIdKey || null,
    rowCount: documents.length
  })
  return {
    fileName: `${safeName}-报名名单-${status}-${dateText}.csv`,
    content: buildRegistrationsCsv(documents, status === 'withdrawn', players),
    rowCount: documents.length,
    createdAt: toIso(Date.now())
  }
}

module.exports = {
  buildRegistrationsCsv,
  createRegistration,
  csvCell,
  exportRegistrations,
  getRegistrationCandidate,
  listRegistrationCandidates,
  listRegistrations,
  updateRegistration,
  withdrawRegistration
}
