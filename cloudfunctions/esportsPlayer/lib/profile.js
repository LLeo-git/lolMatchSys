const {
  ApiError,
  audit,
  findById,
  gameIdentityId,
  requiredString,
  toIso
} = require('./shared')
const contentSecurity = require('./content-security')

function isDuplicateKey(error) {
  return Boolean(error) && (error.code === 'DUPLICATE_KEY' || error.code === 'ALREADY_EXISTS'
    || /E11000|duplicate key/i.test(String(error.message || '')))
}

function isNotFoundError(error) {
  return Boolean(error) && (error.code === 'DOCUMENT_NOT_FOUND'
    || /not found|does not exist/i.test(String(error.message || '')))
}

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
  const tier = value.tier
  if (LOWER_TIERS.includes(tier)) {
    if (!['IV', 'III', 'II', 'I'].includes(value.division)) {
      throw new ApiError('VALIDATION_ERROR', `${name} 需要选择小段位`)
    }
    return { tier, division: value.division, lp: null }
  }
  if (HIGH_TIERS.includes(tier)) {
    if (!Number.isInteger(value.lp) || value.lp < 0 || value.lp > 1000000) {
      throw new ApiError('VALIDATION_ERROR', `${name} 需要有效 LP`)
    }
    return { tier, division: null, lp: value.lp }
  }
  throw new ApiError('VALIDATION_ERROR', `${name} 大段位无效`)
}

function rankLabel(rank) {
  if (!rank) return '暂未设置'
  const tier = TIER_LABELS[rank.tier] || rank.tier
  if (rank.division) return `${tier} ${DIVISION_LABELS[rank.division] || rank.division}`
  return `${tier} ${rank.lp} LP`
}

function normalizeProfile(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) {
    throw new ApiError('VALIDATION_ERROR', '资料格式无效')
  }
  const game = normalizeGameId(input.gameId)
  const primaryPosition = input.primaryPosition || null
  const secondaryPosition = input.secondaryPosition || null
  if (primaryPosition && !POSITIONS.includes(primaryPosition)) {
    throw new ApiError('VALIDATION_ERROR', '主位置无效')
  }
  if (secondaryPosition && !POSITIONS.includes(secondaryPosition)) {
    throw new ApiError('VALIDATION_ERROR', '副位置无效')
  }
  if (primaryPosition && primaryPosition === secondaryPosition) {
    throw new ApiError('VALIDATION_ERROR', '主位置和副位置不能相同')
  }
  const currentRank = normalizeRank(input.currentRank, '当前段位')
  const highestRank = normalizeRank(input.highestRank, '历史最高段位')
  return {
    nickname: requiredString(input.nickname, '昵称', 40),
    ...game,
    primaryPosition,
    secondaryPosition,
    currentRank,
    highestRank,
    currentRankLabel: rankLabel(currentRank),
    highestRankLabel: rankLabel(highestRank)
  }
}

function mapPlayer(document) {
  if (!document) return null
  return {
    id: document._id,
    nickname: document.nickname,
    gameId: document.displayGameId,
    gameName: document.gameName,
    gameTag: document.gameTag,
    gameIdKey: document.gameIdKey,
    avatarFileId: document.avatarFileId || '',
    avatarPending: Boolean(document.avatarPendingFileId),
    primaryPosition: document.primaryPosition,
    secondaryPosition: document.secondaryPosition,
    currentRank: document.currentRank,
    highestRank: document.highestRank,
    currentRankLabel: document.currentRankLabel,
    highestRankLabel: document.highestRankLabel,
    createdAt: toIso(document.createdAt),
    updatedAt: toIso(document.updatedAt)
  }
}

async function getMe(data, context) {
  const player = await findById(context.db, 'esports_players', context.playerId)
  return {
    loggedIn: Boolean(player && !player.loggedOutAt),
    profile: mapPlayer(player)
  }
}

async function login(data, context) {
  const now = Date.now()
  const player = await findById(context.db, 'esports_players', context.playerId)
  if (!player) {
    await context.db.collection('esports_players').add({
      _id: context.playerId,
      _openid: context.openid,
      nickname: '',
      gameName: '', gameTag: '', displayGameId: '', gameIdKey: null,
      avatarFileId: '',
      primaryPosition: null, secondaryPosition: null,
      currentRank: null, highestRank: null,
      currentRankLabel: '暂未设置', highestRankLabel: '暂未设置',
      loggedOutAt: null,
      schemaVersion: 1, createdAt: now, updatedAt: now
    })
  } else if (player.deactivatedAt) {
    // 注销过的账号重新登录：给一份空白资料，等同新用户；
    // 历史对局记录仍按同一 playerId 保留（已匿名化），playerId 由 openid 派生，无法与同一微信解绑
    await context.db.collection('esports_players').doc(context.playerId).update({
      $set: {
        nickname: '',
        gameName: '', gameTag: '', displayGameId: '', gameIdKey: null,
        avatarFileId: '',
        avatarPendingFileId: null, avatarPendingTraceId: null, avatarPendingAt: null, avatarReview: null,
        primaryPosition: null, secondaryPosition: null,
        currentRank: null, highestRank: null,
        currentRankLabel: '暂未设置', highestRankLabel: '暂未设置',
        loggedOutAt: null, deactivatedAt: null, updatedAt: now
      }
    })
    try {
      await context.db.collection('esports_players').doc(context.playerId).update({ _openid: context.openid })
    } catch (error) {
      console.warn(`[esportsPlayer] 重新登录补写 _openid 失败: ${String(error.message || error).slice(0, 200)}`)
    }
  } else if (player.loggedOutAt) {
    await context.db.collection('esports_players').doc(context.playerId).update({ loggedOutAt: null, updatedAt: now })
  }
  await audit(context.db, context, 'login', 'player', context.playerId, ['loggedOutAt'])
  return getMe(data, context)
}

async function logout(data, context) {
  const player = await findById(context.db, 'esports_players', context.playerId)
  if (player) {
    await context.db.collection('esports_players').doc(context.playerId).update({ loggedOutAt: Date.now(), updatedAt: Date.now() })
    await audit(context.db, context, 'logout', 'player', context.playerId, ['loggedOutAt'])
  }
  return { loggedIn: false }
}

async function updateMyAvatar(data, context) {
  const avatarFileId = requiredString(data.avatarFileId, '头像文件', 500)
  const match = /^cloud:\/\/[^/]+\/(.+)$/.exec(avatarFileId)
  const prefix = `player-avatars/${context.playerId}/`
  if (!match || !match[1].startsWith(prefix) || !/\.(jpe?g|png|webp)$/i.test(match[1])) {
    throw new ApiError('VALIDATION_ERROR', '头像文件无效')
  }
  const players = context.db.collection('esports_players')
  const player = await findById(context.db, 'esports_players', context.playerId)
  if (!player || player.loggedOutAt) throw new ApiError('UNAUTHENTICATED', '请先登录')
  const now = Date.now()
  const previousPending = player.avatarPendingFileId || ''
  const check = await contentSecurity.requestAvatarCheck(avatarFileId, context)
  if (check.checked) {
    // 新头像进入待审状态，审核通过前对外仍展示原头像（回调里转正并清理旧头像）
    await players.doc(context.playerId).update({
      avatarPendingFileId: avatarFileId,
      avatarPendingTraceId: check.traceId,
      avatarPendingAt: now,
      updatedAt: now
    })
    await audit(context.db, context, 'updateMyAvatar', 'player', context.playerId, ['avatarPendingFileId'])
  } else {
    // 审核服务不可用（未授权/未配置/异常）：按原逻辑直接生效，避免头像永远不展示
    await players.doc(context.playerId).update({
      avatarFileId,
      avatarPendingFileId: null,
      avatarPendingTraceId: null,
      avatarPendingAt: null,
      updatedAt: now
    })
    await audit(context.db, context, 'updateMyAvatar', 'player', context.playerId, ['avatarFileId'])
  }
  if (previousPending && previousPending !== avatarFileId) {
    await contentSecurity.deleteFileQuietly(previousPending)
  }
  return mapPlayer(await findById(context.db, 'esports_players', context.playerId))
}

async function updateMyProfile(data, context) {
  const values = normalizeProfile(data.input)
  await contentSecurity.assertTextSafe(values.nickname, context, '昵称')
  const now = Date.now()
  const players = context.db.collection('esports_players')
  const identities = context.db.collection('esports_game_identities')
  const player = await findById(context.db, 'esports_players', context.playerId)
  if (!player || player.loggedOutAt) throw new ApiError('UNAUTHENTICATED', '请先登录')

  const newIdentityId = values.gameIdKey ? gameIdentityId(values.gameIdKey) : null
  let ownIdentity = null
  if (newIdentityId) {
    const existingIdentity = await findById(context.db, 'esports_game_identities', newIdentityId)
    if (existingIdentity && existingIdentity.playerId !== context.playerId) {
      const managed = await findById(context.db, 'esports_players', existingIdentity.playerId)
      if (managed?.profileSource === 'admin_created') {
        throw new ApiError('IDENTITY_CLAIM_REQUIRED', '该召唤师 ID 已有代建资料，请先提交认领申请并由管理员审核')
      }
      throw new ApiError('DUPLICATE_GAME_ID', '该游戏 ID 已绑定其他微信账号')
    }
    ownIdentity = existingIdentity || null
  }

  const oldKey = player.gameIdKey || null
  const keyChanged = oldKey !== values.gameIdKey
  // 先占位新身份：失败（如并发被他人占用）时玩家资料尚未改动，可直接报错。
  // 已经是自己的身份记录（例如上次保存中断留下的半成品）则直接复用，不再新建。
  if (newIdentityId && !ownIdentity) {
    try {
      await identities.doc(newIdentityId).create({
        playerId: context.playerId,
        gameIdKey: values.gameIdKey,
        displayGameId: values.displayGameId,
        schemaVersion: 1, createdAt: now, updatedAt: now
      })
    } catch (error) {
      if (isDuplicateKey(error)) throw new ApiError('DUPLICATE_GAME_ID', '该游戏 ID 已绑定其他微信账号')
      throw error
    }
  }

  // 文档数据库会把普通嵌套对象展开成「字段.子字段」路径，父字段为 null 时会直接报错；
  // 用 $set 显式包裹，让段位等嵌套字段整体替换（与管理端 updatePlayer 保持一致）。
  await players.doc(context.playerId).update({ $set: { ...values, updatedAt: now } })

  if (newIdentityId && ownIdentity) {
    try {
      await identities.doc(newIdentityId).update({
        playerId: context.playerId,
        gameIdKey: values.gameIdKey,
        displayGameId: values.displayGameId,
        updatedAt: now
      })
    } catch (error) {
      console.warn(`[esportsPlayer] 游戏身份校正失败: ${String(error.message || error).slice(0, 200)}`)
    }
  }

  if (oldKey && keyChanged) {
    try {
      await identities.doc(gameIdentityId(oldKey)).remove()
    } catch (error) {
      console.warn(`[esportsPlayer] 旧游戏身份清理失败: ${String(error.message || error).slice(0, 200)}`)
    }
  }

  await audit(context.db, context, 'updateMyProfile', 'player', context.playerId, ['profile'])
  return mapPlayer(await findById(context.db, 'esports_players', context.playerId))
}

module.exports = {
  GAME_ID_PATTERN,
  POSITIONS,
  getMe,
  login,
  logout,
  mapPlayer,
  normalizeGameId,
  rankLabel,
  updateMyAvatar,
  updateMyProfile
}
