const {
  ApiError,
  audit,
  deterministicId,
  findById,
  integerValue,
  optionalId,
  requiredString,
  toIso
} = require('./shared')

const COLLECTION = 'esports_announcements'

function mapAnnouncement(document) {
  return {
    id: document._id,
    tournamentId: document.tournamentId,
    content: document.content,
    publishStatus: document.publishStatus,
    publishedAt: toIso(document.publishedAt),
    sortOrder: document.sortOrder,
    createdAt: toIso(document.createdAt),
    updatedAt: toIso(document.updatedAt)
  }
}

async function requireAnnouncement(db, id) {
  const document = await findById(db, COLLECTION, id)
  if (!document) throw new ApiError('NOT_FOUND', '公告不存在')
  return document
}

async function listAnnouncements(data, context) {
  const tournamentId = optionalId(data.tournamentId, 'tournamentId')
  const result = await context.db.collection(COLLECTION)
    .where({ tournamentId })
    .orderBy('sortOrder', 'asc')
    .limit(100)
    .get()
  return { items: result.data.map(mapAnnouncement), nextOffset: null }
}

async function saveAnnouncement(data, context) {
  const tournamentId = optionalId(data.tournamentId, 'tournamentId')
  const tournament = await findById(context.db, 'esports_tournaments', tournamentId)
  if (!tournament) throw new ApiError('NOT_FOUND', '赛事不存在')
  const announcementId = optionalId(data.announcementId, 'announcementId')
  const content = requiredString(data.content, 'content', 500)
  const sortOrder = integerValue(data.sortOrder, 'sortOrder', 0, 9999, 0)
  const now = Date.now()

  if (announcementId) {
    const existing = await requireAnnouncement(context.db, announcementId)
    if (existing.tournamentId !== tournamentId) {
      throw new ApiError('CONFLICT', '公告不属于当前赛事')
    }
    await context.db.collection(COLLECTION).doc(announcementId).update({ content, sortOrder, updatedAt: now })
    await audit(context.db, context, 'saveAnnouncement', 'announcement', announcementId, ['content', 'sortOrder'])
    return mapAnnouncement(await requireAnnouncement(context.db, announcementId))
  }

  const generatedId = deterministicId('ann', context.uid, data.clientActionId)
  if (generatedId) {
    const duplicate = await findById(context.db, COLLECTION, generatedId)
    if (duplicate) return mapAnnouncement(duplicate)
  }
  const document = {
    tournamentId,
    content,
    sortOrder,
    publishStatus: 'draft',
    publishedAt: null,
    schemaVersion: 1,
    createdAt: now,
    updatedAt: now
  }
  let id = generatedId
  if (id) {
    await context.db.collection(COLLECTION).add({ _id: id, ...document })
  } else {
    const result = await context.db.collection(COLLECTION).add(document)
    id = result.id || result._id
  }
  await audit(context.db, context, 'saveAnnouncement', 'announcement', id, Object.keys(document))
  return mapAnnouncement(await requireAnnouncement(context.db, id))
}

async function setAnnouncementPublishStatus(data, context) {
  const id = optionalId(data.announcementId, 'announcementId')
  const existing = await requireAnnouncement(context.db, id)
  if (!['draft', 'published', 'withdrawn'].includes(data.publishStatus)) {
    throw new ApiError('VALIDATION_ERROR', '公告发布状态无效')
  }
  const now = Date.now()
  const publishedAt = data.publishStatus === 'published'
    ? existing.publishedAt || now
    : null
  await context.db.collection(COLLECTION).doc(id).update({ publishStatus: data.publishStatus, publishedAt, updatedAt: now })
  await audit(context.db, context, 'setAnnouncementPublishStatus', 'announcement', id, ['publishStatus'])
  return mapAnnouncement(await requireAnnouncement(context.db, id))
}

module.exports = { listAnnouncements, saveAnnouncement, setAnnouncementPublishStatus }
