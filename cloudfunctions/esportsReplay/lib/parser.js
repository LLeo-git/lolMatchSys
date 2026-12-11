const crypto = require('node:crypto')
const { decompress } = require('fzstd')

const MAX_FILE_SIZE = 100 * 1024 * 1024
const MAX_FRAME_OUTPUT = 64 * 1024 * 1024
const MAX_TOTAL_OUTPUT = 256 * 1024 * 1024
const MAX_METADATA_SIZE = 16 * 1024 * 1024
const MAX_PLAYERS = 20
const MAX_FRAMES = 30000
const ZSTD_MAGIC = 0xfd2fb528
const PARSER_VERSION = 'rofl2-fzstd-0.1.1-adapter3'
const textDecoder = new TextDecoder('utf-8', { fatal: true })

class ReplayParseError extends Error {
  constructor(code, message) {
    super(message)
    this.code = code
  }
}

function fail(code, message) {
  throw new ReplayParseError(code, message)
}

function isRecord(value) {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function toView(bytes) {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
}

function readAscii(bytes, start, length) {
  return String.fromCharCode(...bytes.subarray(start, start + length))
}

function toHex(bytes) {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('')
}

function decodeUtf8(bytes, label) {
  try {
    return textDecoder.decode(bytes)
  } catch {
    fail('INVALID_METADATA', `${label}不是有效的 UTF-8 文本`)
  }
}

function parseJson(text, label) {
  try {
    return JSON.parse(text)
  } catch (error) {
    fail('INVALID_METADATA', `${label} JSON 解析失败：${error.message}`)
  }
}

function parseHeader(bytes) {
  if (bytes.length < 34 || readAscii(bytes, 0, 4) !== 'RIOT') {
    fail('INVALID_FILE', '文件头缺少 RIOT 签名，不是有效的 ROFL 文件')
  }
  const view = toView(bytes)
  const formatVersion = view.getUint16(4, true)
  if (formatVersion !== 2) {
    fail('UNSUPPORTED_VERSION', `当前仅支持 ROFL2，检测到容器版本 ${formatVersion}`)
  }
  const versionLength = bytes[14]
  if (!versionLength || 15 + versionLength > bytes.length - 4) {
    fail('INVALID_FILE', '游戏版本字段长度无效')
  }
  const gameVersion = decodeUtf8(bytes.subarray(15, 15 + versionLength), '游戏版本')
  if (!/^\d+\.\d+\.\d+\.\d+$/.test(gameVersion)) {
    fail('UNSUPPORTED_VERSION', `无法识别游戏版本字段：${gameVersion}`)
  }
  return {
    formatVersion,
    replayId: toHex(bytes.subarray(6, 14)),
    gameVersion,
    headerSize: 15 + versionLength
  }
}

function parseMetadata(bytes, headerSize) {
  if (bytes.length < headerSize + 5) fail('CORRUPT_FILE', '文件不完整，缺少末尾统计')
  const view = toView(bytes)
  const metadataBytes = view.getUint32(bytes.length - 4, true)
  const metadataStart = bytes.length - 4 - metadataBytes
  if (!metadataBytes || metadataStart < headerSize) {
    fail('CORRUPT_FILE', '末尾元数据长度超出文件范围')
  }
  if (metadataBytes > MAX_METADATA_SIZE) {
    fail('DECOMPRESSION_LIMIT', '末尾元数据超过 16 MiB 限制')
  }
  const root = parseJson(decodeUtf8(bytes.subarray(metadataStart, bytes.length - 4), '对局元数据'), '对局元数据')
  if (!isRecord(root)) fail('INVALID_METADATA', '对局元数据不是 JSON 对象')
  if (typeof root.statsJson !== 'string') fail('INVALID_METADATA', '元数据缺少 statsJson')
  const players = parseJson(root.statsJson, '玩家统计')
  if (!Array.isArray(players) || players.length < 1 || players.length > MAX_PLAYERS) {
    fail('INVALID_METADATA', `玩家统计必须为 1 到 ${MAX_PLAYERS} 条`)
  }
  for (const player of players) {
    if (!isRecord(player)) fail('INVALID_METADATA', '玩家统计包含非对象记录')
  }
  for (const field of ['gameLength', 'lastGameChunkId', 'lastKeyFrameId']) {
    if (typeof root[field] !== 'number' || !Number.isFinite(root[field]) || root[field] < 0) {
      fail('INVALID_METADATA', `元数据字段 ${field} 不是有效非负数字`)
    }
  }
  return { root, players, metadataStart, metadataBytes }
}

function ensureRange(offset, limit, message) {
  if (offset > limit) fail('CORRUPT_FILE', message)
}

function readLittleEndian(view, offset, size) {
  let value = 0
  for (let index = 0; index < size; index += 1) value += view.getUint8(offset + index) * 2 ** (8 * index)
  return value
}

function readUint24(view, offset) {
  return view.getUint8(offset) | (view.getUint8(offset + 1) << 8) | (view.getUint8(offset + 2) << 16)
}

function readFrameContentSize(view, offset, size) {
  const raw = size === 8 ? view.getBigUint64(offset, true) : BigInt(readLittleEndian(view, offset, size))
  const value = raw + (size === 2 ? 256n : 0n)
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) fail('DECOMPRESSION_LIMIT', '压缩帧声明大小超出安全范围')
  return Number(value)
}

function parseFrameBoundary(bytes, start, limit) {
  const view = toView(bytes)
  if (start + 7 > limit || view.getUint32(start, true) !== ZSTD_MAGIC) {
    fail('CORRUPT_FILE', 'Zstandard 帧签名无效')
  }
  let offset = start + 4
  const descriptor = bytes[offset++]
  if ((descriptor & 0x08) !== 0) fail('CORRUPT_FILE', 'Zstandard 帧头包含保留位')
  const singleSegment = (descriptor & 0x20) !== 0
  const hasChecksum = (descriptor & 0x04) !== 0
  const dictionarySize = [0, 1, 2, 4][descriptor & 0x03]
  const contentSizeLength = [singleSegment ? 1 : 0, 2, 4, 8][descriptor >> 6]
  if (!singleSegment) offset += 1
  offset += dictionarySize
  ensureRange(offset + contentSizeLength, limit, '帧头不完整')
  const declaredSize = contentSizeLength > 0 ? readFrameContentSize(view, offset, contentSizeLength) : null
  offset += contentSizeLength
  for (;;) {
    ensureRange(offset + 3, limit, '块头不完整')
    const blockHeader = readUint24(view, offset)
    offset += 3
    const isLast = (blockHeader & 1) === 1
    const blockType = (blockHeader >> 1) & 0x03
    const blockSize = blockHeader >> 3
    if (blockType === 3) fail('CORRUPT_FILE', 'Zstandard 帧包含保留块类型')
    offset += blockType === 1 ? 1 : blockSize
    ensureRange(offset, limit, '压缩块超出主体范围')
    if (isLast) break
  }
  if (hasChecksum) offset += 4
  ensureRange(offset, limit, '帧校验和不完整')
  return { end: offset, declaredSize }
}

function findZstdMagic(bytes, start, limit) {
  for (let offset = start; offset + 4 <= limit; offset += 1) {
    if (bytes[offset] === 0x28 && bytes[offset + 1] === 0xb5 && bytes[offset + 2] === 0x2f && bytes[offset + 3] === 0xfd) {
      return offset
    }
  }
  return -1
}

function validatePayload(bytes, headerSize, metadataStart) {
  let scanOffset = headerSize
  let frameCount = 0
  let decompressedBytes = 0
  let recordBytes = 0
  let largestFrameBytes = 0
  while (scanOffset < metadataStart) {
    const frameStart = findZstdMagic(bytes, scanOffset, metadataStart)
    if (frameStart === -1) break
    recordBytes += frameStart - scanOffset
    const boundary = parseFrameBoundary(bytes, frameStart, metadataStart)
    if (boundary.declaredSize !== null && boundary.declaredSize > MAX_FRAME_OUTPUT) {
      fail('DECOMPRESSION_LIMIT', `第 ${frameCount + 1} 帧声明解压大小超过 64 MiB`)
    }
    let output
    try {
      output = decompress(bytes.subarray(frameStart, boundary.end))
    } catch (error) {
      fail('CORRUPT_FILE', `第 ${frameCount + 1} 个 Zstandard 帧解压失败：${error.message}`)
    }
    if (boundary.declaredSize !== null && output.length !== boundary.declaredSize) {
      fail('CORRUPT_FILE', `第 ${frameCount + 1} 帧大小校验失败`)
    }
    frameCount += 1
    decompressedBytes += output.length
    largestFrameBytes = Math.max(largestFrameBytes, output.length)
    if (decompressedBytes > MAX_TOTAL_OUTPUT) fail('DECOMPRESSION_LIMIT', '累计解压数据超过 256 MiB')
    if (frameCount > MAX_FRAMES) fail('DECOMPRESSION_LIMIT', `压缩帧数量超过 ${MAX_FRAMES}`)
    scanOffset = boundary.end
  }
  if (!frameCount) fail('CORRUPT_FILE', '主体中未找到 Zstandard 压缩帧')
  return {
    frameCount,
    decompressedBytes,
    recordBytes,
    trailingBytes: metadataStart - scanOffset,
    largestFrameBytes,
    compressedBytes: metadataStart - headerSize - recordBytes - (metadataStart - scanOffset)
  }
}

function textValue(value) {
  return typeof value === 'string' && value.trim() ? value.trim() : null
}

function numberValue(raw, field, warnings) {
  const value = raw[field]
  if (value === undefined || value === null || value === '') {
    warnings.push(`缺少字段 ${field}`)
    return null
  }
  const result = typeof value === 'number' ? value : Number(value)
  if (!Number.isFinite(result) || result < 0) {
    warnings.push(`字段 ${field} 不是有效非负数字`)
    return null
  }
  return result
}

function normalizePosition(value) {
  return { TOP: 'top', JUNGLE: 'jungle', MIDDLE: 'mid', BOTTOM: 'bot', UTILITY: 'support' }[value] || null
}

function normalizeParticipant(raw, rawIndex, warnings) {
  const rawGameName = textValue(raw.RIOT_ID_GAME_NAME) || textValue(raw.NAME)
  const rawGameTag = textValue(raw.RIOT_ID_TAG_LINE)
  const gameIdKey = rawGameName && rawGameTag
    ? `${rawGameName.normalize('NFKC')}#${rawGameTag.normalize('NFKC')}`.toLowerCase()
    : null
  const winValue = textValue(raw.WIN)?.toLowerCase()
  const side = ['100', '200'].includes(String(raw.TEAM)) ? String(raw.TEAM) : null
  return {
    rawIndex,
    rawGameName,
    rawGameTag,
    gameIdKey,
    rawGameId: rawGameName && rawGameTag ? `${rawGameName}#${rawGameTag}` : null,
    side,
    position: normalizePosition(raw.INDIVIDUAL_POSITION),
    champion: textValue(raw.SKIN),
    items: Array.from({ length: 7 }, (_, index) => textValue(String(raw[`ITEM${index}`] ?? ''))),
    kills: numberValue(raw, 'CHAMPIONS_KILLED', warnings),
    deaths: numberValue(raw, 'NUM_DEATHS', warnings),
    assists: numberValue(raw, 'ASSISTS', warnings),
    cs: numberValue(raw, 'MINIONS_KILLED', warnings),
    damage: numberValue(raw, 'TOTAL_DAMAGE_DEALT_TO_CHAMPIONS', warnings),
    gold: numberValue(raw, 'GOLD_EARNED', warnings),
    level: numberValue(raw, 'LEVEL', warnings),
    visionScore: numberValue(raw, 'VISION_SCORE', warnings),
    won: winValue === 'win' ? true : winValue === 'fail' ? false : null
  }
}

function sumMetric(participants, selector) {
  const values = participants.map(selector).filter((value) => typeof value === 'number' && Number.isFinite(value))
  return values.length ? values.reduce((sum, value) => sum + value, 0) : null
}

function buildTeamStats(participants) {
  return ['100', '200'].map((side) => {
    const members = participants.filter((participant) => participant.side === side)
    return {
      side,
      participantCount: members.length,
      kills: sumMetric(members, (item) => item.kills),
      gold: sumMetric(members, (item) => item.gold),
      damage: sumMetric(members, (item) => item.damage),
      baronKills: sumMetric(members, (item) => numberValue(item.raw, 'BARON_KILLS', [])),
      dragonKills: sumMetric(members, (item) => numberValue(item.raw, 'DRAGON_KILLS', [])),
      riftHeraldKills: sumMetric(members, (item) => numberValue(item.raw, 'RIFT_HERALD_KILLS', [])),
      hordeKills: sumMetric(members, (item) => numberValue(item.raw, 'HORDE_KILLS', [])),
      turretKills: sumMetric(members, (item) => numberValue(item.raw, 'TURRET_KILLS', [])
        ?? numberValue(item.raw, 'TURRET_TAKEDOWNS', []))
    }
  })
}

function immutablePlayers(players) {
  return players.map((player) => Object.fromEntries(Object.entries(player).filter(([, value]) => (
    value === null || typeof value === 'string' || typeof value === 'boolean' || (typeof value === 'number' && Number.isFinite(value))
  ))))
}

function parseRoflBuffer(input) {
  const bytes = input instanceof Uint8Array ? input : new Uint8Array(input)
  if (!bytes.length) fail('EMPTY_FILE', '文件为空')
  if (bytes.length > MAX_FILE_SIZE) fail('FILE_TOO_LARGE', '文件超过 100 MiB')
  const fileHash = crypto.createHash('sha256').update(bytes).digest('hex')
  const header = parseHeader(bytes)
  const { root, players, metadataStart, metadataBytes } = parseMetadata(bytes, header.headerSize)
  const payload = validatePayload(bytes, header.headerSize, metadataStart)
  const warnings = []
  const participants = players.map((player, index) => normalizeParticipant(player, index, warnings))
  const winnerSides = [...new Set(participants.filter((participant) => participant.won === true).map((participant) => participant.side))]
  if (winnerSides.length !== 1 || !winnerSides[0]) fail('WINNER_AMBIGUOUS', '无法从玩家统计中确定唯一获胜方')
  return {
    parserVersion: PARSER_VERSION,
    fileSize: bytes.length,
    fileHash,
    header,
    metadataBytes,
    payload,
    preview: {
      gameVersion: header.gameVersion,
      durationMs: root.gameLength,
      winningSide: winnerSides[0],
      participants,
      teamStats: buildTeamStats(players.map((raw, index) => ({ ...participants[index], raw }))),
      warnings: [...new Set(warnings)]
    },
    rawMetadata: {
      gameLength: root.gameLength,
      lastGameChunkId: root.lastGameChunkId,
      lastKeyFrameId: root.lastKeyFrameId,
      players: immutablePlayers(players)
    }
  }
}

module.exports = {
  MAX_FILE_SIZE,
  PARSER_VERSION,
  ReplayParseError,
  parseRoflBuffer
}
