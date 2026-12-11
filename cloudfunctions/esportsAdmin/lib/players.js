const crypto = require('node:crypto')
const {
  ApiError,
  audit,
  findById,
  first,
  optionalString,
  pagination,
  requireObject,
  requiredString,
  rollbackTransaction,
  toIso
} = require('./shared')

const POSITIONS = ['top', 'jungle', 'mid', 'bot', 'support']
const LOWER_TIERS = ['iron', 'bronze', 'silver', 'gold', 'platinum', 'emerald', 'diamond']
const HIGH_TIERS = ['master', 'grandmaster', 'challenger']
const TIER_LABELS = {
  iron: '坚韧黑铁', bronze: '英勇黄铜', silver: '不屈白银', gold: '荣耀黄金',
  platinum: '华贵铂金', emerald: '流光翡翠', diamond: '璀璨钻石',
  master: '超凡大师', grandmaster: '傲世宗师', challenger: '最强王者'
}
const DIVISION_LABELS = { IV: 'Ⅳ', III: 'Ⅲ', II: 'Ⅱ', I: 'Ⅰ' }
const GAME_ID_PATTERN = /^[\u4e00-\u9fa5a-zA-Z0-9+]{3,16}#[a-zA-Z0-9]{3,5}$/
const INPUT_FIELDS = ['gameId', 'primaryPosition', 'secondaryPosition', 'currentRank', 'highestRank']

function gameIdentityId(gameIdKey) {
  return `gid_${crypto.createHash('sha256').update(gameIdKey).digest('hex').slice(0, 32)}`
}

async function optionalGet(reference) {
  try {
    return first(await reference.get())
  } catch (error) {
    if (error.code === 'DOCUMENT_NOT_FOUND' || error.message === 'Document not found') return null
    throw error
  }
}

function normalizeGameId(value) {
  if (value === undefined || value === null || value === '') {
    return { gameName: '', gameTag: '', displayGameId: '', gameIdKey: null }
  }
  const displayGameId = requiredString(value, '游戏 ID', 22)
  if (!GAME_ID_PATTERN.test(displayGameId)) {
    throw new ApiError('VALIDATION_ERROR', '游戏 ID 格式应为：3-16 位游戏名（中文、字母、数字或 +）#3-5 位编号')
  }
  const [gameName, gameTag] = displayGameId.split('#')
  const gameIdKey = `${gameName.normalize('NFKC').trim()}#${gameTag.normalize('NFKC').trim()}`.toLowerCase()
  return { gameName, gameTag, displayGameId, gameIdKey }
}

function normalizeRank(value, name) {
  if (value === undefined || value === null || value === '') return null
  if (typeof value !== 'object' || Array.isArray(value)) {
    throw new ApiError('VALIDATION_ERROR', `${name} 格式无效`)
  }
  if (LOWER_TIERS.includes(value.tier)) {
    if (!['IV', 'III', 'II', 'I'].includes(value.division)) {
      throw new ApiError('VALIDATION_ERROR', `${name} 需要选择小段位`)
    }
    return { tier: value.tier, division: value.division, lp: null }
  }
  if (HIGH_TIERS.includes(value.tier)) {
    if (!Number.isInteger(value.lp) || value.lp < 0 || value.lp > 1000000) {
      throw new ApiError('VALIDATION_ERROR', `${name} 需要有效 LP`)
    }
    return { tier: value.tier, division: null, lp: value.lp }
  }
  throw new ApiError('VALIDATION_ERROR', `${name} 大段位无效`)
}

function rankLabel(rank) {
  if (!rank) return '暂未设置'
  const tier = TIER_LABELS[rank.tier] || rank.tier
  if (rank.division) return `${tier} ${DIVISION_LABELS[rank.division] || rank.division}`
  return `${tier} ${rank.lp} LP`
}

function normalizeProfileInput(input) {
  requireObject(input, 'input')
  for (const field of INPUT_FIELDS) {
    if (!Object.prototype.hasOwnProperty.call(input, field)) {
      throw new ApiError('VALIDATION_ERROR', `缺少资料字段 ${field}`)
    }
  }
  const primaryPosition = input.primaryPosition || null
  const secondaryPosition = input.secondaryPosition || null
  if (primaryPosition && !POSITIONS.includes(primaryPosition)) throw new ApiError('VALIDATION_ERROR', '主位置无效')
  if (secondaryPosition && !POSITIONS.includes(secondaryPosition)) throw new ApiError('VALIDATION_ERROR', '副位置无效')
  if (primaryPosition && primaryPosition === secondaryPosition) {
    throw new ApiError('VALIDATION_ERROR', '主位置和副位置不能相同')
  }
  const currentRank = normalizeRank(input.currentRank, '当前段位')
  const highestRank = normalizeRank(input.highestRank, '历史最高段位')
  return {
    ...normalizeGameId(input.gameId),
    primaryPosition,
    secondaryPosition,
    currentRank,
    highestRank,
    currentRankLabel: rankLabel(currentRank),
    highestRankLabel: rankLabel(highestRank)
  }
}

function mapPlayer(document) {
  return {
    id: document._id,
    nickname: document.nickname || '未命名选手',
    gameId: document.displayGameId || '',
    gameIdKey: document.gameIdKey || null,
    primaryPosition: document.primaryPosition || null,
    secondaryPosition: document.secondaryPosition || null,
    currentRank: document.currentRank || null,
    highestRank: document.highestRank || null,
    currentRankLabel: document.currentRankLabel || '暂未设置',
    highestRankLabel: document.highestRankLabel || '暂未设置',
    auctionValue: document.auctionValue || 0,
    createdAt: toIso(document.createdAt),
    updatedAt: toIso(document.updatedAt)
  }
}

function profileAudit(document) {
  return {
    displayGameId: document.displayGameId || '',
    gameIdKey: document.gameIdKey || null,
    primaryPosition: document.primaryPosition || null,
    secondaryPosition: document.secondaryPosition || null,
    currentRank: document.currentRank || null,
    highestRank: document.highestRank || null
  }
}

async function listPlayers(data, context) {
  const filter = {}
  const search = optionalString(data.search, 'search', 22)
  if (search) filter.gameIdKey = normalizeGameId(search).gameIdKey
  const { offset, limit } = pagination(data)
  const result = await context.db.collection('esports_players')
    .where(filter).orderBy('_id', 'asc').skip(offset).limit(limit).get()
  return {
    items: result.data.map(mapPlayer),
    nextOffset: result.data.length === limit ? offset + limit : null
  }
}

async function getPlayer(data, context) {
  const playerId = requiredString(data.playerId, 'playerId', 128)
  const player = await findById(context.db, 'esports_players', playerId)
  if (!player) throw new ApiError('NOT_FOUND', '选手不存在')
  return mapPlayer(player)
}

async function updatePlayer(data, context) {
  const playerId = requiredString(data.playerId, 'playerId', 128)
  const values = normalizeProfileInput(data.input)
  const reason = optionalString(data.reason, '修正原因', 200)
  const now = Date.now()
  const transaction = await context.db.startTransaction()
  let beforeAudit = null
  try {
    const playerRef = transaction.collection('esports_players').doc(playerId)
    const player = await optionalGet(playerRef)
    if (!player) throw new ApiError('NOT_FOUND', '选手不存在')
    beforeAudit = profileAudit(player)
    const newIdentityRef = values.gameIdKey
      ? transaction.collection('esports_game_identities').doc(gameIdentityId(values.gameIdKey))
      : null
    const ownedIdentity = newIdentityRef ? await optionalGet(newIdentityRef) : null
    if (ownedIdentity && ownedIdentity.playerId !== playerId) {
      throw new ApiError('DUPLICATE_GAME_ID', '该游戏 ID 已绑定其他微信账号')
    }
    const oldKey = player.gameIdKey
    if (oldKey && oldKey !== values.gameIdKey) {
      const oldIdentityRef = transaction.collection('esports_game_identities').doc(gameIdentityId(oldKey))
      const oldIdentity = await optionalGet(oldIdentityRef)
      if (oldIdentity && oldIdentity.playerId !== playerId) {
        throw new ApiError('DUPLICATE_GAME_ID', '原游戏 ID 的所有权存在冲突，请先核对数据')
      }
      if (oldIdentity) await oldIdentityRef.remove()
    }
    if (newIdentityRef && !ownedIdentity) {
      await newIdentityRef.create({
        playerId,
        gameIdKey: values.gameIdKey,
        displayGameId: values.displayGameId,
        schemaVersion: 1,
        createdAt: now,
        updatedAt: now
      })
    } else if (newIdentityRef) {
      await newIdentityRef.update({ displayGameId: values.displayGameId, updatedAt: now })
    }
    await playerRef.update({ $set: { ...values, updatedAt: now } })
    await transaction.commit()
  } catch (error) {
    await rollbackTransaction(transaction, error.message)
    const duplicateKey = error.code === 'DUPLICATE_KEY' || error.code === 'ALREADY_EXISTS'
      || /E11000|duplicate key/i.test(String(error.message || ''))
    if (duplicateKey) throw new ApiError('DUPLICATE_GAME_ID', '该游戏 ID 已绑定其他微信账号')
    throw error
  }
  await audit(context.db, context, 'updatePlayer', 'player', playerId, [
    'displayGameId', 'gameIdKey', 'primaryPosition', 'secondaryPosition', 'currentRank', 'highestRank'
  ], { reason, before: beforeAudit, after: profileAudit(values) })
  return mapPlayer(await findById(context.db, 'esports_players', playerId))
}

module.exports = { gameIdentityId, getPlayer, listPlayers, mapPlayer, normalizeProfileInput, updatePlayer }
