const {
  ApiError,
  audit,
  booleanValue,
  deterministicId,
  findById,
  integerValue,
  optionalId,
  optionalString,
  pagination,
  requireObject,
  requiredString,
  timestampValue,
  toIso
} = require('./shared')
const { getStageAutomation, safeAdvanceStage } = require('./stage-progression')

const COLLECTION = 'esports_tournaments'
const STAGES = ['draft', 'registration', 'running', 'finished']
const LEGACY_REGISTRATION_STAGES = ['signup', 'teaming']
const TYPES = ['cup', 'internal']
const CATEGORIES = ['fun', 'daily', 'formal']
const POSITIONS = ['top', 'jungle', 'mid', 'bot', 'support']

// 赛事类别缺省时按类型推导：内战 = 每日内战，杯赛 = 正赛
function defaultCategory(type) {
  return type === 'internal' ? 'daily' : 'formal'
}

// 报名与组队已合并为「报名并组队」；旧值只做兼容归一，不再单独存在
function normalizeStageValue(value) {
  return LEGACY_REGISTRATION_STAGES.includes(value) ? 'registration' : value
}

function enumValue(value, allowed, name, fallback) {
  if (value === undefined) return fallback
  if (!allowed.includes(value)) {
    throw new ApiError('VALIDATION_ERROR', `${name} 取值无效`)
  }
  return value
}

function normalizeSlots(value, fallback = {}) {
  const input = value === undefined ? fallback : requireObject(value, 'slots')
  return Object.fromEntries(POSITIONS.map((position) => [
    position,
    integerValue(input[position], `slots.${position}`, 0, 999, 0)
  ]))
}

function normalizeRules(value) {
  if (!Array.isArray(value) || value.length > 50) {
    throw new ApiError('VALIDATION_ERROR', '规则必须是最多 50 段的数组')
  }
  return value.map((section, index) => {
    requireObject(section, `rules[${index}]`)
    return {
      title: requiredString(section.title, `rules[${index}].title`, 100),
      content: requiredString(section.content, `rules[${index}].content`, 10000),
      sortOrder: integerValue(section.sortOrder, `rules[${index}].sortOrder`, 0, 9999, index)
    }
  })
}

function mapTournament(document) {
  if (!document) return null
  return {
    id: document._id,
    name: document.name,
    type: document.type,
    category: document.category || defaultCategory(document.type),
    edition: Number.isInteger(document.edition) ? document.edition : null,
    seasonLabel: document.seasonLabel || '',
    description: document.description || '',
    matchDays: document.matchDays || '',
    stage: normalizeStageValue(document.stage),
    visibility: document.visibility,
    registrationEnabled: document.registrationEnabled,
    registrationStartAt: toIso(document.registrationStartAt),
    registrationEndAt: toIso(document.registrationEndAt),
    slots: document.slots,
    allowSecondaryPosition: document.allowSecondaryPosition,
    autoStageEnabled: Boolean(document.autoStageEnabled),
    autoAdvanceRegistration: document.autoAdvanceRegistration !== false,
    autoAdvanceTeams: document.autoAdvanceTeams !== false,
    groupCount: document.groupCount,
    internalGroupSize: document.internalGroupSize,
    rulesDraftSections: document.rulesDraftSections || [],
    publishedRulesSections: document.publishedRulesSections || [],
    rulesPublishedAt: toIso(document.rulesPublishedAt),
    scoringConfig: document.scoringConfig || {},
    finishedAt: toIso(document.finishedAt),
    createdAt: toIso(document.createdAt),
    updatedAt: toIso(document.updatedAt)
  }
}

function normalizeInput(input, existing = null) {
  requireObject(input, 'input')
  const stage = enumValue(
    input.stage === undefined ? undefined : normalizeStageValue(input.stage),
    STAGES,
    'stage',
    existing ? normalizeStageValue(existing.stage) : 'draft'
  )
  const startAt = timestampValue(input.registrationStartAt, 'registrationStartAt')
  const endAt = timestampValue(input.registrationEndAt, 'registrationEndAt')
  const effectiveStart = input.registrationStartAt === undefined && existing
    ? existing.registrationStartAt
    : startAt
  const effectiveEnd = input.registrationEndAt === undefined && existing
    ? existing.registrationEndAt
    : endAt
  if (effectiveStart && effectiveEnd && effectiveStart >= effectiveEnd) {
    throw new ApiError('VALIDATION_ERROR', '报名开始时间必须早于截止时间')
  }
  const type = enumValue(input.type, TYPES, 'type', existing ? existing.type : 'cup')
  return {
    name: requiredString(input.name, 'name', 80),
    type,
    category: enumValue(
      input.category,
      CATEGORIES,
      'category',
      existing && existing.category ? existing.category : defaultCategory(type)
    ),
    edition: integerValue(input.edition, 'edition', 1, 999, existing ? existing.edition ?? null : null),
    seasonLabel: input.seasonLabel === undefined
      ? (existing ? existing.seasonLabel || '' : '')
      : optionalString(input.seasonLabel, 'seasonLabel', 20),
    description: input.description === undefined
      ? (existing ? existing.description || '' : '')
      : optionalString(input.description, 'description', 200),
    matchDays: input.matchDays === undefined
      ? (existing ? existing.matchDays || '' : '')
      : optionalString(input.matchDays, 'matchDays', 60),
    stage,
    registrationEnabled: booleanValue(
      input.registrationEnabled,
      'registrationEnabled',
      existing ? existing.registrationEnabled : false
    ),
    registrationStartAt: effectiveStart,
    registrationEndAt: effectiveEnd,
    slots: normalizeSlots(input.slots, existing ? existing.slots : {}),
    allowSecondaryPosition: booleanValue(
      input.allowSecondaryPosition,
      'allowSecondaryPosition',
      existing ? existing.allowSecondaryPosition : false
    ),
    autoStageEnabled: booleanValue(
      input.autoStageEnabled,
      'autoStageEnabled',
      existing ? Boolean(existing.autoStageEnabled) : false
    ),
    autoAdvanceRegistration: booleanValue(
      input.autoAdvanceRegistration,
      'autoAdvanceRegistration',
      existing ? existing.autoAdvanceRegistration !== false : true
    ),
    autoAdvanceTeams: booleanValue(
      input.autoAdvanceTeams,
      'autoAdvanceTeams',
      existing ? existing.autoAdvanceTeams !== false : true
    ),
    groupCount: integerValue(input.groupCount, 'groupCount', 0, 100, existing ? existing.groupCount : 0),
    internalGroupSize: integerValue(
      input.internalGroupSize,
      'internalGroupSize',
      0,
      100,
      existing ? existing.internalGroupSize : 0
    )
  }
}

async function requireTournament(db, id) {
  const document = await findById(db, COLLECTION, id)
  if (!document) throw new ApiError('NOT_FOUND', '赛事不存在')
  return document
}

async function getSessionInfo(data, context) {
  return {
    displayName: context.admin.displayName,
    username: context.admin.username,
    role: context.admin.role
  }
}

async function getDashboard(data, context) {
  const [total, visible, settings, pendingReplayMatches, failedReplayJobs] = await Promise.all([
    context.db.collection(COLLECTION).count(),
    context.db.collection(COLLECTION).where({ visibility: 'visible' }).count(),
    findById(context.db, 'esports_settings', 'global'),
    context.db.collection('esports_matches').where({ publishStatus: 'published', status: 'scheduled' }).count(),
    context.db.collection('esports_replay_jobs').where({ status: 'failed' }).count()
  ])
  return {
    tournamentCount: total.total,
    visibleTournamentCount: visible.total,
    pinnedTournamentId: settings && settings.pinnedTournamentId || null,
    pendingReplayMatches: pendingReplayMatches.total,
    failedReplayJobs: failedReplayJobs.total
  }
}

async function listTournaments(data, context) {
  const { offset, limit } = pagination(data)
  const documents = []
  let queryOffset = 0
  for (;;) {
    const result = await context.db.collection(COLLECTION).skip(queryOffset).limit(100).get()
    documents.push(...result.data)
    if (result.data.length < 100) break
    queryOffset += result.data.length
  }
  documents.sort((left, right) => (
    Number(left.visibility === 'hidden') - Number(right.visibility === 'hidden')
    || Number(right.updatedAt || 0) - Number(left.updatedAt || 0)
    || String(left._id).localeCompare(String(right._id))
  ))
  return {
    items: documents.slice(offset, offset + limit).map(mapTournament),
    nextOffset: offset + limit < documents.length ? offset + limit : null
  }
}

async function getTournament(data, context) {
  return mapTournament(await requireTournament(context.db, optionalId(data.tournamentId, 'tournamentId')))
}

async function saveTournament(data, context) {
  const input = requireObject(data.input, 'input')
  const tournamentId = optionalId(data.tournamentId, 'tournamentId')
  const now = Date.now()
  if (tournamentId) {
    const existing = await requireTournament(context.db, tournamentId)
    const update = normalizeInput(input, existing)
    update.updatedAt = now
    update.finishedAt = update.stage === 'finished' ? existing.finishedAt || now : null
    await context.db.collection(COLLECTION).doc(tournamentId).update(update)
    await audit(context.db, context, 'saveTournament', 'tournament', tournamentId, Object.keys(update))
    await safeAdvanceStage(context, tournamentId)
    return mapTournament(await requireTournament(context.db, tournamentId))
  }

  const generatedId = deterministicId('tour', context.uid, data.clientActionId)
  if (generatedId) {
    const duplicate = await findById(context.db, COLLECTION, generatedId)
    if (duplicate) return mapTournament(duplicate)
  }
  const values = normalizeInput(input)
  const document = {
    ...values,
    visibility: 'hidden',
    rulesDraftSections: [],
    publishedRulesSections: [],
    rulesPublishedAt: null,
    scoringConfig: {},
    finishedAt: values.stage === 'finished' ? now : null,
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
  await audit(context.db, context, 'saveTournament', 'tournament', id, Object.keys(document))
  await safeAdvanceStage(context, id)
  return mapTournament(await requireTournament(context.db, id))
}

async function setTournamentVisibility(data, context) {
  const id = optionalId(data.tournamentId, 'tournamentId')
  await requireTournament(context.db, id)
  const visibility = enumValue(data.visibility, ['hidden', 'visible'], 'visibility')
  await context.db.collection(COLLECTION).doc(id).update({ visibility, updatedAt: Date.now() })
  await audit(context.db, context, 'setTournamentVisibility', 'tournament', id, ['visibility'])
  return mapTournament(await requireTournament(context.db, id))
}

async function setPinnedTournament(data, context) {
  const id = optionalId(data.tournamentId, 'tournamentId')
  await requireTournament(context.db, id)
  await context.db.collection('esports_settings').doc('global').update({ pinnedTournamentId: id, updatedAt: Date.now() })
  await audit(context.db, context, 'setPinnedTournament', 'tournament', id, ['pinnedTournamentId'])
  return { pinnedTournamentId: id }
}

async function saveRules(data, context) {
  const id = optionalId(data.tournamentId, 'tournamentId')
  await requireTournament(context.db, id)
  const sections = normalizeRules(data.sections)
  await context.db.collection(COLLECTION).doc(id).update({ rulesDraftSections: sections, updatedAt: Date.now() })
  await audit(context.db, context, 'saveRules', 'tournament', id, ['rulesDraftSections'])
  return { sections }
}

async function publishRules(data, context) {
  const id = optionalId(data.tournamentId, 'tournamentId')
  const tournament = await requireTournament(context.db, id)
  const now = Date.now()
  const sections = tournament.rulesDraftSections || []
  await context.db.collection(COLLECTION).doc(id).update({
    publishedRulesSections: sections,
    rulesPublishedAt: now,
    updatedAt: now
  })
  await audit(context.db, context, 'publishRules', 'tournament', id, ['publishedRulesSections'])
  return { sections, publishedAt: toIso(now) }
}

module.exports = {
  getDashboard,
  getSessionInfo,
  getStageAutomation,
  getTournament,
  listTournaments,
  publishRules,
  saveRules,
  saveTournament,
  setPinnedTournament,
  setTournamentVisibility
}
