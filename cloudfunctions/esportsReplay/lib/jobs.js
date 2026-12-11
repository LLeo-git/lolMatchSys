const crypto = require('node:crypto')
const {
  ApiError,
  audit,
  findById,
  hashId,
  integerValue,
  isDuplicateKey,
  optionalString,
  pagination,
  requiredString,
  rollbackTransaction,
  toIso
} = require('./shared')
const { MAX_FILE_SIZE, PARSER_VERSION } = require('./parser')
const { parseWithLimits } = require('./parser-runner')

const COLLECTION = 'esports_replay_jobs'
const STATUSES = ['uploaded', 'queued', 'parsing', 'needs_review', 'failed']

function cloudPathFor(job) {
  return `esports-replays/${job.tournamentId}/${job.matchId}/${job.gameNumber}/${job._id}.rofl`
}

async function matchForJob(db, tournamentId, matchId, gameNumber) {
  const match = await findById(db, 'esports_matches', matchId)
  if (!match || match.tournamentId !== tournamentId || match.publishStatus !== 'published' || match.status === 'void') {
    throw new ApiError('INVALID_STATE', '只能向已发布且未作废的对阵上传回放')
  }
  integerValue(gameNumber, '局号', 1, match.bestOf)
  const gameId = hashId('game', [matchId, String(gameNumber)])
  const existing = await findById(db, 'esports_games', gameId)
  if (match.status === 'completed' && (!existing || existing.publishStatus !== 'published')) {
    throw new ApiError('INVALID_STATE', '系列赛已分出胜负，不能发布额外局；已有局可走替换流程')
  }
  return match
}

async function activeMembers(db, teamId) {
  const result = await db.collection('esports_team_members')
    .where({ teamId, status: 'active' })
    .orderBy('joinedAt', 'asc')
    .limit(6)
    .get()
  return result.data
}

async function matchMembers(db, match) {
  const homeTeam = await findById(db, 'esports_teams', match.homeTeamId)
  const awayTeam = await findById(db, 'esports_teams', match.awayTeamId)
  if (!homeTeam || !awayTeam) throw new ApiError('INVALID_STATE', '对阵战队不存在')
  const [homeMembers, awayMembers] = await Promise.all([
    activeMembers(db, homeTeam._id),
    activeMembers(db, awayTeam._id)
  ])
  return [...homeMembers, ...awayMembers].map((member) => ({
    playerId: member.playerId,
    position: member.position,
    teamId: member.teamId,
    teamName: member.teamId === homeTeam._id ? homeTeam.name : awayTeam.name,
    profile: {
      nickname: member.profileSnapshot?.nickname || '未命名选手',
      gameId: member.profileSnapshot?.displayGameId || '未绑定游戏 ID',
      gameIdKey: member.profileSnapshot?.gameIdKey || null
    },
    profileSnapshot: member.profileSnapshot
  }))
}

function autoMappings(participants, members) {
  const mappings = {}
  for (const participant of participants) {
    if (!participant.gameIdKey) continue
    const matched = members.filter((member) => member.profile.gameIdKey === participant.gameIdKey)
    if (matched.length === 1) {
      mappings[String(participant.rawIndex)] = { action: 'matched', playerId: matched[0].playerId, note: '' }
    }
  }
  return mappings
}

function mapJob(job, includePreview = false) {
  const result = {
    id: job._id,
    tournamentId: job.tournamentId,
    matchId: job.matchId,
    gameNumber: job.gameNumber,
    fileName: job.fileName,
    declaredSize: job.declaredSize,
    size: job.size,
    status: job.status,
    parserVersion: job.parserVersion || '',
    homeSide: job.homeSide,
    attempts: job.attempts,
    errorCode: job.errorCode || '',
    errorMessage: job.errorMessage || '',
    rawResultAvailable: Boolean(job.rawResultFileId),
    duplicateOfJobId: job.duplicateOfJobId || null,
    createdAt: toIso(job.createdAt),
    updatedAt: toIso(job.updatedAt)
  }
  if (includePreview && job.preview) {
    result.preview = {
      ...job.preview,
      participants: job.preview.participants.map((participant) => {
        const mapping = job.mappings?.[String(participant.rawIndex)]
        return {
          ...participant,
          mappingStatus: mapping?.action || 'unmatched',
          playerId: mapping?.action === 'matched' ? mapping.playerId : null,
          mappingNote: mapping?.note || ''
        }
      })
    }
  }
  return result
}

function clientFileHash(value) {
  if (value === undefined || value === null || value === '') return null
  if (typeof value !== 'string' || !/^[a-f0-9]{64}$/.test(value)) {
    throw new ApiError('VALIDATION_ERROR', '文件 SHA-256 格式无效')
  }
  return value
}

async function createUpload(data, context) {
  const tournamentId = requiredString(data.tournamentId, 'tournamentId')
  const matchId = requiredString(data.matchId, 'matchId')
  const gameNumber = integerValue(data.gameNumber, '局号', 1, 5)
  const fileName = requiredString(data.fileName, '文件名', 128)
  const declaredSize = integerValue(data.size, '文件大小', 1, MAX_FILE_SIZE)
  const fileHash = clientFileHash(data.fileHash)
  if (!fileName.toLowerCase().endsWith('.rofl')) throw new ApiError('VALIDATION_ERROR', '请选择 .rofl 文件')
  if (!['100', '200'].includes(data.homeSide)) throw new ApiError('VALIDATION_ERROR', '请指定本局蓝方对应主队还是客队')
  const clientActionId = requiredString(data.clientActionId, 'clientActionId')
  const requestedJobId = optionalString(data.jobId, 'jobId')
  const jobId = requestedJobId || hashId('job', [context.uid, clientActionId])
  let job = await findById(context.db, COLLECTION, jobId)
  if (!job && requestedJobId) throw new ApiError('NOT_FOUND', '原上传任务不存在')
  if (job && job.uploaderUid !== context.uid) throw new ApiError('FORBIDDEN', '不能操作其他管理员的上传任务')
  if (job && job.fileHash && fileHash && job.fileHash !== fileHash) {
    throw new ApiError('CONFLICT', '该上传任务已关联其他文件，请重新选择文件')
  }
  if (fileHash && !job?.fileId) {
    const result = await context.db.collection(COLLECTION).where({ fileHash }).limit(100).get()
    const candidates = result.data.filter((item) => item._id !== jobId && item.fileId)
    const same = candidates.find((item) => item.tournamentId === tournamentId && item.matchId === matchId
      && item.gameNumber === gameNumber && item.homeSide === data.homeSide)
    if (same) {
      return {
        job: mapJob(same),
        cloudPath: cloudPathFor(same),
        fileId: same.fileId,
        uploadRequired: false,
        duplicate: true,
        duplicateOfJobId: same._id
      }
    }
    if (candidates.length) {
      throw new ApiError('DUPLICATE_REPLAY', '相同文件已用于其他对阵、局号或蓝方映射，不能重复上传')
    }
  }
  if (job && (job.tournamentId !== tournamentId || job.matchId !== matchId
    || job.gameNumber !== gameNumber || job.fileName !== fileName || job.declaredSize !== declaredSize)) {
    throw new ApiError('CONFLICT', '该上传标识已用于其他内容，请重新选择文件')
  }
  if (!job) {
    await matchForJob(context.db, tournamentId, matchId, gameNumber)
    const now = Date.now()
    const document = {
      _id: jobId,
      tournamentId,
      matchId,
      gameNumber,
      homeSide: data.homeSide,
      fileName,
      declaredSize,
      size: 0,
      fileId: null,
      fileHash: null,
      clientFileHash: fileHash,
      parserVersion: '',
      status: 'uploaded',
      rawResultFileId: null,
      preview: null,
      mappings: {},
      errorCode: '',
      errorMessage: '',
      attempts: 0,
      uploaderUid: context.uid,
      uploadedAt: null,
      parseStartedAt: null,
      parsedAt: null,
      schemaVersion: 1,
      createdAt: now,
      updatedAt: now
    }
    try {
      await context.db.collection(COLLECTION).doc(jobId).create(document)
      job = document
      await audit(context.db, context, 'createUpload', 'replayJob', jobId, ['matchId', 'gameNumber', 'fileName', 'declaredSize'])
    } catch (error) {
      if (!isDuplicateKey(error)) throw error
      job = await findById(context.db, COLLECTION, jobId)
      if (!job) throw error
    }
  }
  if (job.fileId) return { job: mapJob(job), cloudPath: cloudPathFor(job), fileId: job.fileId, uploadRequired: false }
  return { job: mapJob(job), cloudPath: cloudPathFor(job), uploadRequired: true }
}

async function finalizeUpload(data, context) {
  const jobId = requiredString(data.jobId, 'jobId')
  const fileId = requiredString(data.fileId, 'fileId', 512)
  const job = await findById(context.db, COLLECTION, jobId)
  if (!job) throw new ApiError('NOT_FOUND', '上传任务不存在')
  if (job.fileId && job.fileId !== fileId) throw new ApiError('CONFLICT', '同一上传任务不能更换文件，请重新创建上传')
  if (!fileId.endsWith(`/${cloudPathFor(job)}`)) throw new ApiError('VALIDATION_ERROR', '文件与上传任务路径不一致')
  if (job.fileId && ['queued', 'parsing', 'needs_review', 'failed'].includes(job.status)) {
    return { job: mapJob(job) }
  }
  const downloaded = await context.app.downloadFile({ fileID: fileId })
  const bytes = downloaded && downloaded.fileContent
  if (!bytes || typeof bytes.length !== 'number') throw new ApiError('VALIDATION_ERROR', '无法读取已上传文件')
  if (bytes.length < 1 || bytes.length > MAX_FILE_SIZE) throw new ApiError('FILE_TOO_LARGE', '文件为空或超过 100 MiB')
  const fileHash = crypto.createHash('sha256').update(bytes).digest('hex')
  if (job.clientFileHash && job.clientFileHash !== fileHash) {
    throw new ApiError('HASH_MISMATCH', '浏览器与服务端计算的文件 SHA-256 不一致')
  }
  const now = Date.now()
  const duplicates = await context.db.collection(COLLECTION)
    .where({ matchId: job.matchId, gameNumber: job.gameNumber, fileHash })
    .orderBy('createdAt', 'desc')
    .limit(10)
    .get()
  const previous = duplicates.data.find((item) => item._id !== jobId)
  const reusable = duplicates.data.find((item) => item._id !== jobId
    && item.rawResultFileId && item.preview && item.parserVersion === PARSER_VERSION)
  const fields = {
    fileId,
    fileHash,
    size: bytes.length,
    uploadedAt: job.uploadedAt || now,
    status: 'queued',
    errorCode: '',
    errorMessage: '',
    updatedAt: now
  }
  if (reusable) {
    fields.status = 'needs_review'
    fields.preview = reusable.preview
    fields.mappings = Object.keys(reusable.mappings || {}).length
      ? reusable.mappings
      : autoMappings(reusable.preview.participants, await matchMembers(context.db, await matchForJob(context.db, job.tournamentId, job.matchId, job.gameNumber)))
    fields.rawResultFileId = reusable.rawResultFileId
    fields.parserVersion = reusable.parserVersion
    fields.duplicateOfJobId = reusable._id
    fields.parsedAt = now
  } else if (previous && Object.keys(previous.mappings || {}).length) {
    fields.mappings = previous.mappings
  }
  await context.db.collection(COLLECTION).doc(jobId).update({ $set: fields })
  await audit(context.db, context, 'finalizeUpload', 'replayJob', jobId, ['fileId', 'fileHash', 'size', 'status'])
  return { job: mapJob(await findById(context.db, COLLECTION, jobId)) }
}

async function parseReplay(data, context) {
  const jobId = requiredString(data.jobId, 'jobId')
  const initial = await findById(context.db, COLLECTION, jobId)
  if (!initial) throw new ApiError('NOT_FOUND', '解析任务不存在')
  if (initial.status === 'needs_review' || initial.status === 'parsing') return { job: mapJob(initial) }
  if (initial.status !== 'queued' && initial.status !== 'failed') throw new ApiError('REPLAY_NOT_READY', '请先完成文件上传校验')
  const transaction = await context.db.startTransaction()
  let attempt
  try {
    const job = await findById(transaction, COLLECTION, jobId)
    if (!job || !['queued', 'failed'].includes(job.status)) {
      await rollbackTransaction(transaction, 'duplicate-parse')
      return { job: mapJob(initial) }
    }
    attempt = job.attempts + 1
    await transaction.collection(COLLECTION).doc(jobId).update({
      status: 'parsing', attempts: attempt, parseStartedAt: Date.now(), errorCode: '', errorMessage: '', updatedAt: Date.now()
    })
    await transaction.commit()
  } catch (error) {
    await rollbackTransaction(transaction, error.message)
    throw error
  }
  try {
    const downloaded = await context.app.downloadFile({ fileID: initial.fileId })
    if (!downloaded.fileContent) throw new ApiError('FILE_NOT_FOUND', '原文件读取失败')
    const result = await parseWithLimits(downloaded.fileContent)
    if (result.fileHash !== initial.fileHash || result.fileSize !== initial.size) {
      throw new ApiError('HASH_MISMATCH', '文件哈希与上传校验不一致')
    }
    const rawContent = Buffer.from(JSON.stringify(result))
    if (rawContent.length > 20 * 1024 * 1024) throw new ApiError('RESULT_TOO_LARGE', '解析结果超过 20 MiB 限制')
    const rawPath = `esports-replays/${initial.tournamentId}/${initial.matchId}/${initial.gameNumber}/${jobId}.attempt${attempt}.json`
    const uploaded = await context.app.uploadFile({ cloudPath: rawPath, fileContent: rawContent })
    const rawResultFileId = uploaded.fileID || uploaded.fileId || uploaded.data?.id
    if (!rawResultFileId) throw new ApiError('STORAGE_ERROR', '原始解析结果保存失败')
    const match = await matchForJob(context.db, initial.tournamentId, initial.matchId, initial.gameNumber)
    const members = await matchMembers(context.db, match)
    const now = Date.now()
    await context.db.collection(COLLECTION).doc(jobId).update({
      $set: {
        status: 'needs_review',
        parserVersion: result.parserVersion,
        rawResultFileId,
        preview: result.preview,
        mappings: Object.keys(initial.mappings || {}).length
          ? initial.mappings
          : autoMappings(result.preview.participants, members),
        parsedAt: now,
        errorCode: '',
        errorMessage: '',
        updatedAt: now
      }
    })
    await audit(context.db, context, 'parseReplay', 'replayJob', jobId, ['status', 'parserVersion', 'attempts'])
  } catch (error) {
    const errorCode = typeof error.code === 'string' ? error.code : 'PARSE_FAILED'
    const errorMessage = String(error.message || '解析失败').slice(0, 500)
    await context.db.collection(COLLECTION).doc(jobId).update({
      status: 'failed', errorCode, errorMessage, updatedAt: Date.now()
    })
    await audit(context.db, context, 'parseReplayFailed', 'replayJob', jobId, ['status', 'errorCode', 'attempts'])
  }
  return { job: mapJob(await findById(context.db, COLLECTION, jobId)) }
}

async function getParseStatus(data, context) {
  const jobId = requiredString(data.jobId, 'jobId')
  const job = await findById(context.db, COLLECTION, jobId)
  if (!job) throw new ApiError('NOT_FOUND', '解析任务不存在')
  return { job: mapJob(job) }
}

async function getReplayJob(data, context) {
  const jobId = requiredString(data.jobId, 'jobId')
  const job = await findById(context.db, COLLECTION, jobId)
  if (!job) throw new ApiError('NOT_FOUND', '解析任务不存在')
  const match = await findById(context.db, 'esports_matches', job.matchId)
  if (!match) throw new ApiError('NOT_FOUND', '关联对阵不存在')
  const members = await matchMembers(context.db, match)
  return {
    job: mapJob(job, true),
    members: members.map(({ profileSnapshot, ...member }) => member)
  }
}

async function listReplayJobs(data, context) {
  const tournamentId = requiredString(data.tournamentId, 'tournamentId')
  const status = optionalString(data.status, 'status', 30)
  if (status && !STATUSES.includes(status)) throw new ApiError('VALIDATION_ERROR', '任务状态无效')
  const filter = { tournamentId }
  if (status) filter.status = status
  const { offset, limit } = pagination(data)
  const result = await context.db.collection(COLLECTION)
    .where(filter).orderBy('updatedAt', 'desc').skip(offset).limit(limit).get()
  return {
    items: result.data.map((job) => mapJob(job)),
    nextOffset: result.data.length === limit ? offset + limit : null
  }
}

async function saveParticipantMappings(data, context) {
  const jobId = requiredString(data.jobId, 'jobId')
  if (!Array.isArray(data.mappings) || data.mappings.length > 20) throw new ApiError('VALIDATION_ERROR', '映射列表无效')
  const job = await findById(context.db, COLLECTION, jobId)
  if (!job || job.status !== 'needs_review') throw new ApiError('INVALID_STATE', '只有待审核任务可以修改映射')
  const participants = new Map(job.preview.participants.map((participant) => [participant.rawIndex, participant]))
  const match = await matchForJob(context.db, job.tournamentId, job.matchId, job.gameNumber)
  const members = await matchMembers(context.db, match)
  const memberIds = new Set(members.map((member) => member.playerId))
  const mappings = { ...(job.mappings || {}) }
  const seen = new Set()
  for (const item of data.mappings) {
    const rawIndex = integerValue(item?.rawIndex, '参与者序号', 0, 19)
    if (!participants.has(rawIndex) || seen.has(rawIndex)) throw new ApiError('VALIDATION_ERROR', '参与者序号无效或重复')
    seen.add(rawIndex)
    if (item.action === 'matched') {
      const playerId = requiredString(item.playerId, 'playerId')
      if (!memberIds.has(playerId)) throw new ApiError('VALIDATION_ERROR', '只能映射到当前对阵双方的有效成员')
      mappings[String(rawIndex)] = { action: 'matched', playerId, note: '' }
    } else if (item.action === 'unlinked') {
      const note = requiredString(item.note, '无法关联备注', 200)
      mappings[String(rawIndex)] = { action: 'unlinked', playerId: null, note }
    } else {
      throw new ApiError('VALIDATION_ERROR', '映射处理方式无效')
    }
  }
  await context.db.collection(COLLECTION).doc(jobId).update({ mappings, updatedAt: Date.now() })
  await audit(context.db, context, 'saveParticipantMappings', 'replayJob', jobId, ['mappings'])
  return getReplayJob({ jobId }, context)
}

function jobStorageFileIds(job) {
  const fileIds = new Set()
  const prefix = `esports-replays/${job.tournamentId}/`
  const root = [job.fileId, job.rawResultFileId]
    .map((value) => typeof value === 'string' && /^cloud:\/\/[^/]+\//.exec(value)?.[0])
    .find(Boolean) || ''
  for (const value of [job.fileId, job.rawResultFileId]) {
    if (typeof value === 'string' && value.includes(`/${prefix}`)) fileIds.add(value)
  }
  if (root) {
    const attempts = Number.isInteger(job.attempts) ? Math.min(Math.max(job.attempts, 0), 1000) : 0
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      fileIds.add(`${root}${prefix}${job.matchId}/${job.gameNumber}/${job._id}.attempt${attempt}.json`)
    }
  }
  return [...fileIds]
}

function successStorageResult(item) {
  const code = item.code ?? item.statusCode
  const status = String(item.status ?? '')
  return code === 0 || code === '0' || code === 'SUCCESS'
    || /^(ok|success)$/i.test(status)
}

function missingStorageFile(item) {
  const code = item.code ?? item.statusCode
  return [404, '404', -1701, '-1701'].includes(code)
    || /not.?found|no.?such|不存在/i.test(String(item.status || item.message || item.errMsg || ''))
}

async function storageFileExists(app, fileId) {
  try {
    const result = await app.getFileInfo({ fileList: [fileId] })
    const item = (result.fileList || [])[0]
    if (!item) return false
    return successStorageResult(item) || Boolean(item.tempFileURL)
  } catch (error) {
    return !/not.?found|no.?such|不存在/i.test(String(error && error.message || ''))
  }
}

async function deleteReplayStorage(app, fileIds) {
  let deleted = 0
  for (let offset = 0; offset < fileIds.length; offset += 50) {
    const result = await app.deleteFile({ fileList: fileIds.slice(offset, offset + 50) })
    if (!Array.isArray(result.fileList)) throw new ApiError('STORAGE_ERROR', '回放文件删除结果无效')
    for (const item of result.fileList) {
      if (successStorageResult(item)) {
        deleted += 1
        continue
      }
      const fileId = item.fileID || item.fileId || ''
      if (missingStorageFile(item)) {
        console.warn(`[esportsReplay] replay file already absent: ${fileId}`)
        continue
      }
      if (fileId && !(await storageFileExists(app, fileId))) {
        console.warn(`[esportsReplay] replay file already absent: ${fileId}`)
        continue
      }
      const code = item.code ?? item.statusCode ?? 'UNKNOWN'
      throw new ApiError('STORAGE_ERROR', `回放文件删除失败（${String(code)}｜${fileId}）`)
    }
  }
  return deleted
}

async function deleteReplayJob(data, context) {
  const jobId = requiredString(data.jobId, 'jobId')
  const reason = optionalString(data.reason, '删除原因', 200)
  const job = await findById(context.db, COLLECTION, jobId)
  if (!job) throw new ApiError('NOT_FOUND', '回放任务不存在')
  const allowed = job.status === 'failed' || job.status === 'uploaded'
    || (job.status === 'needs_review' && job.duplicateOfJobId)
  if (!allowed) throw new ApiError('INVALID_STATE', '只有解析失败、未完成上传或明确标记为重复的任务可以删除')
  const [games, jobs] = await Promise.all([
    context.db.collection('esports_games').where({ replayJobId: jobId }).limit(1).get(),
    context.db.collection(COLLECTION).limit(1000).get()
  ])
  if (games.data.length) throw new ApiError('INVALID_STATE', '该任务已关联对局，不能删除')
  const others = jobs.data.filter((item) => item._id !== jobId)
  if (others.some((item) => item.duplicateOfJobId === jobId)) {
    throw new ApiError('INVALID_STATE', '仍有其他任务复用该任务的解析结果，不能删除')
  }
  const referenced = new Set(others.flatMap((item) => [item.fileId, item.rawResultFileId]).filter(Boolean))
  const fileIds = jobStorageFileIds(job).filter((fileId) => !referenced.has(fileId))
  const storageFilesDeleted = await deleteReplayStorage(context.app, fileIds)
  const removed = await context.db.collection(COLLECTION).doc(jobId).remove()
  if (removed.deleted === 0) throw new ApiError('STORAGE_ERROR', '回放任务删除失败，请重试')
  await audit(context.db, context, 'deleteReplayJob', 'replayJob', jobId, ['deleted', 'storageFilesDeleted'], {
    fileName: job.fileName,
    fileHash: job.fileHash,
    status: job.status,
    duplicateOfJobId: job.duplicateOfJobId || null,
    reason,
    storageFileCount: fileIds.length,
    storageFilesDeleted
  })
  return { deleted: true, storageFileCount: fileIds.length, storageFilesDeleted }
}

module.exports = {
  createUpload,
  deleteReplayJob,
  finalizeUpload,
  getParseStatus,
  getReplayJob,
  listReplayJobs,
  parseReplay,
  saveParticipantMappings
}
