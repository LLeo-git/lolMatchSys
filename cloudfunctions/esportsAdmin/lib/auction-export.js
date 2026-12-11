const { ApiError, audit, findById, requiredString, toIso } = require('./shared')
const { recordEvent } = require('./auction-common')
const { csvCell } = require('./registrations')

const POSITION_LABELS = { top: '上路', jungle: '打野', mid: '中路', bot: '下路', support: '辅助' }

function buildSettlementCsv(accounts, roster) {
  const headers = ['战队', '队长', '选手', '位置', '成交价(w)', '队伍总花费(w)', '队伍剩余积分(w)']
  const rows = []
  for (const account of accounts) {
    const players = roster.filter((item) => item.teamId === account.teamId)
    const totalSpent = players.reduce((sum, item) => sum + (item.price || 0), 0)
    const captainName = account.captainProfileSnapshot?.nickname || account.captainPlayerId
    if (!players.length) {
      rows.push([account.teamNameSnapshot, captainName, '（未拍得选手）', '', '', 0, account.totalPoints || 0])
      continue
    }
    for (const player of players) {
      rows.push([
        account.teamNameSnapshot,
        captainName,
        player.profileSnapshot.nickname,
        POSITION_LABELS[player.profileSnapshot.primaryPosition] || player.profileSnapshot.primaryPosition || '',
        player.price || 0,
        totalSpent,
        account.totalPoints || 0
      ])
    }
  }
  return `\uFEFF${[headers, ...rows].map((row) => row.map(csvCell).join(',')).join('\r\n')}\r\n`
}

async function exportAuctionSettlement(data, context) {
  const sessionId = requiredString(data.sessionId, '拍卖场次', 128)
  const session = await findById(context.db, 'auction_sessions', sessionId)
  if (!session) throw new ApiError('NOT_FOUND', '拍卖场次不存在')
  if (session.status !== 'completed') throw new ApiError('INVALID_STATE', '拍卖完成后才能导出结算表')
  const [accounts, roster] = await Promise.all([
    context.db.collection('auction_teams').where({ sessionId }).orderBy('createdAt', 'asc').limit(100).get(),
    context.db.collection('auction_roster').where({ sessionId }).limit(1000).get()
  ])
  const content = buildSettlementCsv(accounts.data, roster.data)
  const rowCount = accounts.data.reduce((sum, account) => {
    const count = roster.data.filter((item) => item.teamId === account.teamId).length
    return sum + Math.max(1, count)
  }, 0)
  const safeName = session.name.replace(/[\\/:*?"<>|]/g, '_').slice(0, 60) || '拍卖'
  const dateText = new Date(Date.now() + 8 * 60 * 60 * 1000).toISOString().slice(0, 19).replace('T', '-').replace(/:/g, '')
  await audit(context.db, context, 'exportAuctionSettlement', 'auctionSession', sessionId, ['csv'], { rowCount })
  await recordEvent(context.db, context, sessionId, 'settlement_exported', null, { rowCount })
  return {
    fileName: `${safeName}-结算表-${dateText}.csv`,
    content,
    rowCount,
    createdAt: toIso(Date.now())
  }
}

module.exports = { buildSettlementCsv, exportAuctionSettlement }
