const crypto = require('node:crypto')
const {
  ApiError,
  audit,
  deterministicId,
  findById,
  integerValue,
  optionalString,
  pagination,
  requireObject,
  requiredString,
  rollbackTransaction,
  toIso
} = require('./shared')
const {
  auctionId,
  profileSnapshot,
  recordEvent,
  requireSession
} = require('./auction-common')
const { recalculateAccounts } = require('./auction-accounts')

const VALUE_DELTAS = { champion: 5, runner_up: 3, eliminated: -4 }

function auctionPlayerIdFor(sessionId, playerId) {
  return auctionId('aplayer', [sessionId, playerId])
}

function valueLedgerIdFor(eventKey) {
  return auctionId('avalue', [eventKey])
}

function mapAuctionPlayer(document) {
  return {
    id: document._id,
    sessionId: document.sessionId,
    playerId: document.playerId,
    profile: document.profileSnapshot,
    valueSnapshot: document.valueSnapshot,
    orderLocked: Boolean(document.orderLocked),
    importedAt: toIso(document.importedAt),
    updatedAt: toIso(document.updatedAt)
  }
}

function mapValueLedger(document) {
  if (!document) return null
  return {
    id: document._id,
    eventKey: document.eventKey,
    playerId: document.playerId,
    tournamentId: document.tournamentId,
    type: document.type,
    deltaValue: document.deltaValue,
    beforeValue: document.beforeValue,
    afterValue: document.afterValue,
    reason: document.reason || '',
    createdAt: toIso(document.createdAt)
  }
}

function shuffle(documents) {
  const result = [...documents]
  for (let index = result.length - 1; index > 0; index -= 1) {
    const random = crypto.randomInt(0, index + 1)
    ;[result[index], result[random]] = [result[random], result[index]]
  }
  return result
}

async function updateUnlockedSnapshots(transaction, playerId, value, now) {
  const unlocked = await transaction.collection('auction_players')
    .where({ playerId, orderLocked: false }).limit(1000).get()
  for (const document of unlocked.data) {
    await transaction.collection('auction_players').doc(document._id).update({ valueSnapshot: value, updatedAt: now })
  }
  return unlocked.data.length
}

async function listAuctionPlayers(data, context) {
  const sessionId = requiredString(data.sessionId, '拍卖场次', 128)
  const session = await requireSession(context.db, sessionId)
  if (session.status !== 'draft') throw new ApiError('INVALID_STATE', '拍卖开始后不返回完整选手池，请使用当前拍品和结算结果')
  const { offset, limit } = pagination(data)
  const result = await context.db.collection('auction_players')
    .where({ sessionId }).orderBy('createdAt', 'asc').skip(offset).limit(limit).get()
  return {
    items: result.data.map(mapAuctionPlayer),
    nextOffset: result.data.length === limit ? offset + limit : null
  }
}

async function importAuctionPlayers(data, context) {
  const sessionId = requiredString(data.sessionId, '拍卖场次', 128)
  if (!Array.isArray(data.players) || data.players.length < 1 || data.players.length > 100) {
    throw new ApiError('VALIDATION_ERROR', '每次导入需要 1 到 100 名选手')
  }
  const importToken = deterministicId('auction-import', context.uid, data.clientActionId)
  const ids = new Set()
  const inputs = data.players.map((item) => {
    requireObject(item, '导入选手')
    const playerId = requiredString(item.playerId, '选手', 128)
    if (ids.has(playerId)) throw new ApiError('VALIDATION_ERROR', '导入选手不能重复')
    ids.add(playerId)
    return { playerId }
  })
  const now = Date.now()
  const transaction = await context.db.startTransaction()
  try {
    const session = await requireSession(transaction, sessionId, ['draft'])
    if (importToken && session.playerImportToken === importToken) {
      await rollbackTransaction(transaction, 'duplicate-import-auction-players')
      return listAuctionPlayers({ sessionId, limit: 100 }, context)
    }
    const accounts = await transaction.collection('auction_teams').where({ sessionId }).limit(100).get()
    const captainIds = new Set(accounts.data.map((account) => account.captainPlayerId))
    const players = []
    for (const input of inputs) {
      if (captainIds.has(input.playerId)) throw new ApiError('VALIDATION_ERROR', '参战队长不能同时成为被拍卖选手')
      const player = await findById(transaction, 'esports_players', input.playerId)
      if (!player) throw new ApiError('NOT_FOUND', `选手 ${input.playerId} 不存在`)
      const registration = await findById(transaction, 'esports_registrations', auctionId('reg', [session.tournamentId, input.playerId]))
      if (!registration || registration.status !== 'active') {
        throw new ApiError('VALIDATION_ERROR', `${player.nickname || player.displayGameId || input.playerId} 未报名本届赛事或报名已撤回，不能导入`)
      }
      const valueSnapshot = player.auctionValue || 0
      players.push({ player, valueSnapshot })
    }
    const existing = await transaction.collection('auction_players').where({ sessionId }).limit(100).get()
    for (const document of existing.data) {
      await transaction.collection('auction_players').doc(document._id).remove()
    }
    const documents = shuffle(players).map(({ player, valueSnapshot }, index) => ({
      _id: auctionPlayerIdFor(sessionId, player._id),
      sessionId,
      tournamentId: session.tournamentId,
      playerId: player._id,
      profileSnapshot: profileSnapshot(player),
      valueSnapshot,
      auctionOrder: index + 1,
      orderLocked: false,
      schemaVersion: 1,
      importedAt: now,
      createdAt: now,
      updatedAt: now
    }))
    for (const document of documents) {
      await transaction.collection('auction_players').doc(document._id).create(document)
    }
    const pointsRecalculated = await recalculateAccounts(transaction, sessionId, context)
    await transaction.collection('auction_sessions').doc(sessionId).update({
      ...(importToken ? { playerImportToken: importToken } : {}),
      updatedAt: now
    })
    await transaction.commit()
    await audit(context.db, context, 'importAuctionPlayers', 'auctionSession', sessionId, ['auctionPlayers'], { count: documents.length, pointsRecalculated })
    await recordEvent(context.db, context, sessionId, 'players_imported', null, { count: documents.length, orderLocked: false, pointsRecalculated })
    return listAuctionPlayers({ sessionId, limit: 100 }, context)
  } catch (error) {
    await rollbackTransaction(transaction, error.message)
    throw error
  }
}

async function applyAuctionPlayerValueEvent(data, context) {
  const playerId = requiredString(data.playerId, '选手', 128)
  const tournamentId = requiredString(data.tournamentId, '赛事', 128)
  const type = requiredString(data.type, '名次事件', 32)
  if (!Object.prototype.hasOwnProperty.call(VALUE_DELTAS, type)) {
    throw new ApiError('VALIDATION_ERROR', '名次事件必须是 champion、runner_up 或 eliminated')
  }
  const reason = optionalString(data.reason, '调整原因', 200)
  const eventKey = `tournament_result:${tournamentId}:${playerId}`
  const ledgerId = valueLedgerIdFor(eventKey)
  const now = Date.now()
  const transaction = await context.db.startTransaction()
  try {
    const tournament = await findById(transaction, 'esports_tournaments', tournamentId)
    if (!tournament) throw new ApiError('NOT_FOUND', '赛事不存在')
    const player = await findById(transaction, 'esports_players', playerId)
    if (!player) throw new ApiError('NOT_FOUND', '选手不存在')
    const duplicate = await findById(transaction, 'auction_value_ledger', ledgerId)
    if (duplicate) {
      if (duplicate.type !== type) throw new ApiError('CONFLICT', '该选手在此赛事已记录其他最终名次')
      await rollbackTransaction(transaction, 'duplicate-player-value-event')
      return { playerId, value: player.auctionValue || 0, ledger: mapValueLedger(duplicate), duplicate: true }
    }
    const beforeValue = player.auctionValue || 0
    const deltaValue = VALUE_DELTAS[type]
    const afterValue = Math.max(0, beforeValue + deltaValue)
    await transaction.collection('esports_players').doc(playerId).update({
      auctionValue: afterValue,
      auctionValueVersion: (player.auctionValueVersion || 0) + 1,
      updatedAt: now
    })
    const ledger = {
      eventKey,
      playerId,
      tournamentId,
      type,
      deltaValue,
      beforeValue,
      afterValue,
      reason,
      createdByUid: context.uid,
      requestId: context.requestId,
      schemaVersion: 1,
      createdAt: now,
      updatedAt: now
    }
    await transaction.collection('auction_value_ledger').doc(ledgerId).create(ledger)
    const affectedDraftCount = await updateUnlockedSnapshots(transaction, playerId, afterValue, now)
    await transaction.commit()
    await audit(context.db, context, 'applyAuctionPlayerValueEvent', 'player', playerId, ['auctionValue', 'auctionValueVersion'], {
      tournamentId, type, beforeValue, afterValue, reason
    })
    await recordEvent(context.db, context, null, 'player_value_changed', { playerId, beforeValue }, {
      playerId, tournamentId, type, afterValue, affectedDraftCount
    })
    return { playerId, value: afterValue, ledger: mapValueLedger(ledger), duplicate: false }
  } catch (error) {
    await rollbackTransaction(transaction, error.message)
    throw error
  }
}

async function setAuctionPlayerValue(data, context) {
  const playerId = requiredString(data.playerId, '选手', 128)
  if (data.value === undefined || data.value === null || data.value === '') {
    throw new ApiError('VALIDATION_ERROR', '选手身价不能为空')
  }
  const value = integerValue(data.value, '选手身价', 0, 1000000000)
  const reason = requiredString(data.reason, '设置原因', 200)
  const actionToken = deterministicId('auction-value', context.uid, data.clientActionId)
  const eventKey = `manual_set:${playerId}:${actionToken || context.requestId}`
  const ledgerId = valueLedgerIdFor(eventKey)
  const now = Date.now()
  const transaction = await context.db.startTransaction()
  try {
    const player = await findById(transaction, 'esports_players', playerId)
    if (!player) throw new ApiError('NOT_FOUND', '选手不存在')
    const duplicate = await findById(transaction, 'auction_value_ledger', ledgerId)
    if (duplicate) {
      await rollbackTransaction(transaction, 'duplicate-set-player-value')
      return { playerId, value: player.auctionValue || 0, ledger: mapValueLedger(duplicate), duplicate: true }
    }
    const beforeValue = player.auctionValue || 0
    await transaction.collection('esports_players').doc(playerId).update({
      auctionValue: value,
      auctionValueVersion: (player.auctionValueVersion || 0) + 1,
      updatedAt: now
    })
    const ledger = {
      eventKey,
      playerId,
      tournamentId: null,
      type: 'manual_set',
      deltaValue: value - beforeValue,
      beforeValue,
      afterValue: value,
      reason,
      createdByUid: context.uid,
      requestId: context.requestId,
      schemaVersion: 1,
      createdAt: now,
      updatedAt: now
    }
    await transaction.collection('auction_value_ledger').doc(ledgerId).create(ledger)
    const affectedDraftCount = await updateUnlockedSnapshots(transaction, playerId, value, now)
    await transaction.commit()
    await audit(context.db, context, 'setAuctionPlayerValue', 'player', playerId, ['auctionValue', 'auctionValueVersion'], {
      beforeValue, afterValue: value, reason
    })
    await recordEvent(context.db, context, null, 'player_value_set', { playerId, beforeValue }, {
      playerId, afterValue: value, affectedDraftCount, reason
    })
    return { playerId, value, ledger: mapValueLedger(ledger), duplicate: false }
  } catch (error) {
    await rollbackTransaction(transaction, error.message)
    throw error
  }
}

async function listAuctionValueLedger(data, context) {
  const playerId = requiredString(data.playerId, '选手', 128)
  const { offset, limit } = pagination(data)
  const result = await context.db.collection('auction_value_ledger')
    .where({ playerId }).orderBy('createdAt', 'desc').skip(offset).limit(limit).get()
  return {
    items: result.data.map(mapValueLedger),
    nextOffset: result.data.length === limit ? offset + limit : null
  }
}

module.exports = {
  applyAuctionPlayerValueEvent,
  importAuctionPlayers,
  listAuctionPlayers,
  listAuctionValueLedger,
  mapAuctionPlayer,
  mapValueLedger,
  setAuctionPlayerValue
}
