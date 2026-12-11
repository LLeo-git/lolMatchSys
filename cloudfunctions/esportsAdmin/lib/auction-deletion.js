const { ApiError, audit, findById, requiredString, rollbackTransaction } = require('./shared')

const COLLECTION = 'auction_sessions'
const DELETABLE_STATUSES = ['draft', 'ready', 'cancelled', 'completed']
const RELATED_COLLECTIONS = [
  ['auction_teams', 'teams'],
  ['auction_players', 'players'],
  ['auction_lots', 'lots'],
  ['auction_bids', 'bids'],
  ['auction_point_ledger', 'pointLedger'],
  ['auction_roster', 'roster'],
  ['auction_events', 'events'],
  ['auction_live_public', 'livePublic']
]

async function queryAll(db, collection, sessionId) {
  const documents = []
  let offset = 0
  for (;;) {
    const result = await db.collection(collection).where({ sessionId }).skip(offset).limit(100).get()
    documents.push(...result.data)
    if (result.data.length < 100) return documents
    offset += result.data.length
  }
}

function requireDeletable(session) {
  if (!session) throw new ApiError('NOT_FOUND', '拍卖场次不存在')
  if (!DELETABLE_STATUSES.includes(session.status)) {
    throw new ApiError('INVALID_STATE', '明标、暗标或反选仍在进行，完成或取消后才能删除')
  }
}

async function buildDeletionSummary(db, sessionId) {
  const session = await findById(db, COLLECTION, sessionId)
  if (!session) throw new ApiError('NOT_FOUND', '拍卖场次不存在')
  const counts = {}
  let deletable = true
  let blockingReason = ''
  try {
    requireDeletable(session)
  } catch (error) {
    if (!(error instanceof ApiError)) throw error
    deletable = false
    blockingReason = error.message
  }
  for (const [collection, key] of RELATED_COLLECTIONS) {
    const documents = await queryAll(db, collection, sessionId)
    counts[key] = documents.length
  }
  const relatedDocuments = Object.values(counts).reduce((total, count) => total + count, 0)
  return {
    session: { id: session._id, name: session.name, status: session.status },
    counts,
    relatedDocuments,
    totalDocuments: relatedDocuments + 1,
    deletable,
    blockingReason
  }
}

async function getAuctionSessionDeletionSummary(data, context) {
  const sessionId = requiredString(data.sessionId, '拍卖场次', 128)
  return buildDeletionSummary(context.db, sessionId)
}

async function deleteAuctionSession(data, context) {
  const sessionId = requiredString(data.sessionId, '拍卖场次', 128)
  const confirmName = requiredString(data.confirmName, '场次名称', 80)
  const summary = await buildDeletionSummary(context.db, sessionId)
  if (summary.session.name !== confirmName) throw new ApiError('VALIDATION_ERROR', '输入的场次名称不一致')
  if (!summary.deletable) throw new ApiError('INVALID_STATE', summary.blockingReason)
  const transaction = await context.db.startTransaction()
  try {
    const session = await findById(transaction, COLLECTION, sessionId)
    requireDeletable(session)
    for (const [collection] of RELATED_COLLECTIONS) {
      const documents = await queryAll(transaction, collection, sessionId)
      for (const document of documents) await transaction.collection(collection).doc(document._id).remove()
    }
    await transaction.collection(COLLECTION).doc(sessionId).remove()
    await transaction.commit()
    await audit(context.db, context, 'deleteAuctionSession', 'auctionSession', sessionId, ['deletedAt', 'relatedDocuments'], {
      name: summary.session.name,
      counts: summary.counts,
      relatedDocuments: summary.relatedDocuments
    })
    return { deleted: true, sessionId, relatedDocuments: summary.relatedDocuments }
  } catch (error) {
    await rollbackTransaction(transaction, error.message)
    throw error
  }
}

module.exports = { deleteAuctionSession, getAuctionSessionDeletionSummary }
