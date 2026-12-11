const {
  ApiError,
  audit,
  findById,
  optionalGet,
  rollbackTransaction
} = require('./shared')
const contentSecurity = require('./content-security')

const DEACTIVATED_NICKNAME = '已注销用户'
const ACTIVE_AUCTION_STATUSES = ['open_auction', 'dark_auction']
// 比赛/报名/拍卖记录里的资料快照：集合名 → 快照字段
const SNAPSHOT_COLLECTIONS = [
  ['esports_game_participants', 'profileSnapshot'],
  ['esports_registrations', 'profileSnapshot'],
  ['esports_team_members', 'profileSnapshot'],
  ['auction_lots', 'playerSnapshot'],
  ['auction_roster', 'profileSnapshot']
]
const SNAPSHOT_PAGE = 100
const SNAPSHOT_MAX = 500

// 注销后的资料：昵称、头像、游戏 ID、位置、段位全部清空
function anonymizedProfile(now) {
  return {
    nickname: DEACTIVATED_NICKNAME,
    gameName: '',
    gameTag: '',
    displayGameId: '',
    gameIdKey: null,
    avatarFileId: '',
    avatarPendingFileId: null,
    avatarPendingTraceId: null,
    avatarPendingAt: null,
    avatarReview: null,
    primaryPosition: null,
    secondaryPosition: null,
    currentRank: null,
    highestRank: null,
    currentRankLabel: '暂未设置',
    highestRankLabel: '暂未设置',
    loggedOutAt: now,
    deactivatedAt: now,
    updatedAt: now
  }
}

// 快照里与个人相关的字段一律覆盖成匿名值，其余字段原样保留
function anonymizedSnapshot(snapshot) {
  const source = snapshot && typeof snapshot === 'object' ? snapshot : {}
  return {
    ...source,
    nickname: DEACTIVATED_NICKNAME,
    gameName: '',
    gameTag: '',
    displayGameId: '',
    gameIdKey: null,
    avatarFileId: '',
    primaryPosition: null,
    secondaryPosition: null,
    currentRank: null,
    highestRank: null,
    currentRankLabel: '暂未设置',
    highestRankLabel: '暂未设置'
  }
}

// 注销前必须先了结的事：让用户自己处理，比替他自动改数据安全
async function assertDeactivatable(db, playerId) {
  const memberships = await db.collection('esports_team_members')
    .where({ playerId, status: 'active' }).limit(50).get()
  for (const member of memberships.data) {
    const team = await findById(db, 'esports_teams', member.teamId)
    if (!team || team.status === 'disbanded' || team.captainPlayerId !== playerId) continue
    const others = await db.collection('esports_team_members')
      .where({ teamId: team._id, status: 'active' }).limit(6).get()
    if (others.data.some((item) => item.playerId !== playerId)) {
      throw new ApiError('TEAM_BLOCKS_DEACTIVATION', '你仍是战队队长且队内还有其他成员，请先解散战队或由管理员更换队长后再注销')
    }
  }

  const sessions = await db.collection('auction_sessions')
    .where({ status: db.command.in(ACTIVE_AUCTION_STATUSES) }).limit(100).get()
  const sessionIds = sessions.data.map((item) => item._id)
  if (sessionIds.length) {
    const [lots, roster, teams] = await Promise.all([
      db.collection('auction_lots').where({ playerId, sessionId: db.command.in(sessionIds) }).limit(1).get(),
      db.collection('auction_roster').where({ playerId, sessionId: db.command.in(sessionIds) }).limit(1).get(),
      db.collection('auction_teams').where({ captainPlayerId: playerId, sessionId: db.command.in(sessionIds) }).limit(1).get()
    ])
    if (lots.data.length || roster.data.length || teams.data.length) {
      throw new ApiError('AUCTION_BLOCKS_DEACTIVATION', '你有进行中的拍卖场次（拍品、阵容或参战队长），请等场次结束后再注销')
    }
  }

  const registrations = await db.collection('esports_registrations')
    .where({ playerId, status: 'active' }).limit(50).get()
  for (const registration of registrations.data) {
    const tournament = await findById(db, 'esports_tournaments', registration.tournamentId)
    if (tournament && tournament.stage !== 'finished') {
      throw new ApiError('REGISTRATION_BLOCKS_DEACTIVATION', '你还有未结束赛事的有效报名，请先撤回报名后再注销')
    }
  }
}

// 释放游戏 ID 绑定、退队/解散、取消邀请、资料匿名化：放在一个事务里，要么全做要么全不做
async function releaseAndAnonymize(db, playerId, now) {
  const transaction = await db.startTransaction()
  try {
    const player = await optionalGet(transaction.collection('esports_players').doc(playerId))
    if (!player || player.loggedOutAt) throw new ApiError('UNAUTHENTICATED', '请先登录')
    if (player.deactivatedAt) throw new ApiError('INVALID_STATE', '账号已注销')
    const avatarFileIds = [player.avatarFileId, player.avatarPendingFileId].filter(Boolean)

    // 释放游戏 ID 绑定：别人才能重新绑定这个召唤师 ID
    const identities = await transaction.collection('esports_game_identities')
      .where({ playerId }).limit(20).get()
    for (const identity of identities.data) {
      await transaction.collection('esports_game_identities').doc(identity._id).remove()
    }

    // 退队；只有自己一个人的战队直接解散（队长且队里还有人的情况已在阻塞校验里拦掉）
    const memberships = await transaction.collection('esports_team_members')
      .where({ playerId, status: 'active' }).limit(50).get()
    for (const member of memberships.data) {
      const team = await optionalGet(transaction.collection('esports_teams').doc(member.teamId))
      const alive = team && team.status !== 'disbanded'
      if (alive && team.captainPlayerId === playerId) {
        await transaction.collection('esports_teams').doc(team._id).update({
          status: 'disbanded',
          nameKey: `${team.nameKey}:disbanded:${team._id}`,
          disbandedAt: now,
          version: (team.version || 0) + 1,
          updatedAt: now
        })
        await transaction.collection('esports_team_invitations')
          .where({ teamId: team._id, status: 'pending' })
          .update({ status: 'cancelled', respondedAt: now, updatedAt: now })
      } else if (alive) {
        await transaction.collection('esports_teams').doc(team._id).update({
          version: (team.version || 0) + 1,
          updatedAt: now
        })
      }
      await transaction.collection('esports_team_members').doc(member._id).update({
        status: 'removed',
        removedAt: now,
        updatedAt: now
      })
    }

    // 我发出或收到的待处理邀请
    await transaction.collection('esports_team_invitations')
      .where({ inviterPlayerId: playerId, status: 'pending' })
      .update({ status: 'cancelled', respondedAt: now, updatedAt: now })
    await transaction.collection('esports_team_invitations')
      .where({ inviteePlayerId: playerId, status: 'pending' })
      .update({ status: 'cancelled', respondedAt: now, updatedAt: now })

    // 段位是嵌套对象，父字段置 null 必须用 $set 整体替换
    await transaction.collection('esports_players').doc(playerId).update({
      $set: anonymizedProfile(now)
    })
    await transaction.commit()
    return avatarFileIds
  } catch (error) {
    await rollbackTransaction(transaction, error.message)
    throw error
  }
}

async function allByField(db, collection, field, value) {
  const seen = new Map()
  let offset = 0
  for (;;) {
    const result = await db.collection(collection).where({ [field]: value })
      .skip(offset).limit(SNAPSHOT_PAGE).get()
    for (const doc of result.data) seen.set(doc._id, doc)
    if (result.data.length < SNAPSHOT_PAGE || seen.size >= SNAPSHOT_MAX) return [...seen.values()]
    offset += result.data.length
  }
}

// 记录本身保留（战绩、成交价这些统计不能丢），只把里面的个人资料换成匿名值
async function anonymizeSnapshots(db, playerId) {
  const failures = []
  for (const [collection, field] of SNAPSHOT_COLLECTIONS) {
    try {
      const documents = await allByField(db, collection, 'playerId', playerId)
      for (const document of documents) {
        const patch = { [field]: anonymizedSnapshot(document[field]) }
        // 报名记录按游戏 ID 被检索，匿名后不能再被这个 ID 找到
        if (collection === 'esports_registrations') patch.gameIdKey = null
        await db.collection(collection).doc(document._id).update(patch)
      }
    } catch (error) {
      failures.push(`${collection}: ${String(error.message || error).slice(0, 120)}`)
    }
  }
  for (const [field, key] of [['inviterSnapshot', 'inviterPlayerId'], ['inviteeSnapshot', 'inviteePlayerId']]) {
    try {
      const documents = await allByField(db, 'esports_team_invitations', key, playerId)
      for (const document of documents) {
        await db.collection('esports_team_invitations').doc(document._id).update({
          [field]: anonymizedSnapshot(document[field])
        })
      }
    } catch (error) {
      failures.push(`esports_team_invitations.${field}: ${String(error.message || error).slice(0, 120)}`)
    }
  }
  return failures
}

async function deactivateMyAccount(data, context) {
  const db = context.db
  const playerId = context.playerId
  const player = await findById(db, 'esports_players', playerId)
  if (!player || player.loggedOutAt) throw new ApiError('UNAUTHENTICATED', '请先登录')
  if (player.deactivatedAt) throw new ApiError('INVALID_STATE', '账号已注销')
  await assertDeactivatable(db, playerId)

  const now = Date.now()
  const avatarFileIds = await releaseAndAnonymize(db, playerId, now)

  // 快照匿名化在事务外做：记录多、耗时长，失败不影响注销本身，但要留下日志
  const failures = await anonymizeSnapshots(db, playerId)
  if (failures.length) {
    console.warn(`[esportsPlayer] 注销 ${playerId} 快照匿名化未完全成功: ${failures.join('; ')}`)
  }

  for (const fileId of avatarFileIds) await contentSecurity.deleteFileQuietly(fileId)

  // 摘掉 _openid：文档 id 本身就是 openid 的哈希，这一步只是不留明文；失败不影响注销
  try {
    await db.collection('esports_players').doc(playerId).update({ _openid: null })
  } catch (error) {
    console.warn(`[esportsPlayer] 注销 ${playerId} 清理 _openid 失败: ${String(error.message || error).slice(0, 200)}`)
  }

  try {
    await audit(db, context, 'deactivateMyAccount', 'player', playerId, ['nickname', 'avatarFileId', 'gameIdKey', 'profileSnapshot'])
  } catch (error) {
    console.warn(`[esportsPlayer] 注销 ${playerId} 审计日志写入失败: ${String(error.message || error).slice(0, 200)}`)
  }
  return { deactivated: true }
}

module.exports = { anonymizedSnapshot, deactivateMyAccount }
