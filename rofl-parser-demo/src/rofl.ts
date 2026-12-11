import { decompress } from 'fzstd';

const MAX_FILE_SIZE = 128 * 1024 * 1024;
const MAX_FRAME_OUTPUT = 128 * 1024 * 1024;
const MAX_TOTAL_OUTPUT = 1024 * 1024 * 1024;
const ZSTD_MAGIC = 0xfd2fb528;
const textDecoder = new TextDecoder('utf-8', { fatal: true });

export interface RoflHeader {
  formatVersion: number;
  replayId: string;
  gameVersion: string;
  headerSize: number;
}

export interface PlayerStats {
  [key: string]: string | number;
}

export interface RoflMetadata {
  gameLength: number;
  lastGameChunkId: number;
  lastKeyFrameId: number;
  players: PlayerStats[];
}

export interface PayloadInfo {
  frameCount: number;
  compressedBytes: number;
  decompressedBytes: number;
  recordBytes: number;
  trailingBytes: number;
  largestFrameBytes: number;
}

export interface RoflParseResult {
  fileName: string;
  fileSize: number;
  sha256: string;
  metadataBytes: number;
  header: RoflHeader;
  metadata: RoflMetadata;
  payload: PayloadInfo;
}

interface FrameBoundary {
  end: number;
  declaredSize: number | null;
}

type ProgressCallback = (message: string) => void;

export async function parseRofl(file: File, onProgress: ProgressCallback): Promise<RoflParseResult> {
  validateFile(file);
  onProgress('正在将文件读入浏览器内存…');
  const bytes = new Uint8Array(await file.arrayBuffer());
  const header = parseHeader(bytes);
  onProgress(`已识别 ROFL2 · 游戏版本 ${header.gameVersion}`);
  const { metadata, metadataStart, metadataBytes } = parseMetadata(bytes, header.headerSize);
  onProgress(`已读取 ${metadata.players.length} 名玩家，正在校验压缩帧…`);
  const payload = await validatePayload(bytes, header.headerSize, metadataStart, onProgress);
  onProgress('正在计算文件指纹…');
  const digest = await crypto.subtle.digest('SHA-256', bytes);

  return {
    fileName: file.name,
    fileSize: bytes.length,
    sha256: toHex(new Uint8Array(digest)),
    metadataBytes,
    header,
    metadata,
    payload: {
      ...payload,
      compressedBytes: metadataStart - header.headerSize - payload.recordBytes - payload.trailingBytes,
    },
  };
}

function validateFile(file: File): void {
  if (!file.name.toLowerCase().endsWith('.rofl')) {
    throw new Error('请选择扩展名为 .rofl 的录像文件。');
  }
  if (file.size === 0) throw new Error('文件为空，请选择有效的录像文件。');
  if (file.size > MAX_FILE_SIZE) throw new Error('文件超过 128 MB，为避免浏览器内存不足，Demo 不予解析。');
}

function parseHeader(bytes: Uint8Array): RoflHeader {
  if (bytes.length < 34 || readAscii(bytes, 0, 4) !== 'RIOT') {
    throw new Error('文件头缺少 RIOT 签名，不是有效的 ROFL 文件。');
  }
  const view = toView(bytes);
  const formatVersion = view.getUint16(4, true);
  if (formatVersion !== 2) {
    throw new Error(`当前 Demo 支持 ROFL2，检测到容器版本 ${formatVersion}。`);
  }
  const versionLength = bytes[14];
  if (versionLength === 0 || 15 + versionLength > bytes.length - 4) {
    throw new Error('游戏版本字段长度无效。');
  }
  const gameVersion = decodeUtf8(bytes.subarray(15, 15 + versionLength), '游戏版本');
  if (!/^\d+\.\d+\.\d+\.\d+$/.test(gameVersion)) {
    throw new Error(`无法识别游戏版本字段：${gameVersion}`);
  }
  return {
    formatVersion,
    replayId: toHex(bytes.subarray(6, 14)),
    gameVersion,
    headerSize: 15 + versionLength,
  };
}

function parseMetadata(bytes: Uint8Array, headerSize: number): {
  metadata: RoflMetadata;
  metadataStart: number;
  metadataBytes: number;
} {
  const view = toView(bytes);
  const metadataBytes = view.getUint32(bytes.length - 4, true);
  const metadataStart = bytes.length - 4 - metadataBytes;
  if (metadataBytes === 0 || metadataStart < headerSize) {
    throw new Error('末尾元数据长度超出文件范围。');
  }
  const metadataText = decodeUtf8(bytes.subarray(metadataStart, bytes.length - 4), '对局元数据');
  const root = parseJson(metadataText, '对局元数据');
  if (!isRecord(root)) throw new Error('对局元数据不是 JSON 对象。');
  const statsJson = requireString(root.statsJson, 'statsJson');
  const statsRoot = parseJson(statsJson, '玩家统计');
  if (!Array.isArray(statsRoot)) throw new Error('statsJson 不是玩家数组。');
  const players = statsRoot.map((player, index) => {
    if (!isRecord(player)) throw new Error(`第 ${index + 1} 条玩家统计不是对象。`);
    const normalized: PlayerStats = {};
    for (const [key, value] of Object.entries(player)) {
      if (typeof value === 'string' || typeof value === 'number') normalized[key] = value;
    }
    return normalized;
  });

  return {
    metadata: {
      gameLength: requireNumber(root.gameLength, 'gameLength'),
      lastGameChunkId: requireNumber(root.lastGameChunkId, 'lastGameChunkId'),
      lastKeyFrameId: requireNumber(root.lastKeyFrameId, 'lastKeyFrameId'),
      players,
    },
    metadataStart,
    metadataBytes,
  };
}

async function validatePayload(
  bytes: Uint8Array,
  headerSize: number,
  metadataStart: number,
  onProgress: ProgressCallback,
): Promise<Omit<PayloadInfo, 'compressedBytes'>> {
  let scanOffset = headerSize;
  let frameCount = 0;
  let decompressedBytes = 0;
  let recordBytes = 0;
  let largestFrameBytes = 0;

  while (scanOffset < metadataStart) {
    const frameStart = findZstdMagic(bytes, scanOffset, metadataStart);
    if (frameStart === -1) break;
    recordBytes += frameStart - scanOffset;
    const boundary = parseFrameBoundary(bytes, frameStart, metadataStart);
    if (boundary.declaredSize !== null && boundary.declaredSize > MAX_FRAME_OUTPUT) {
      throw new Error(`第 ${frameCount + 1} 帧声明的解压大小超过 128 MB。`);
    }
    let output: Uint8Array;
    try {
      output = decompress(bytes.subarray(frameStart, boundary.end));
    } catch (error) {
      throw new Error(`第 ${frameCount + 1} 个 Zstandard 帧解压失败：${errorMessage(error)}`);
    }
    if (boundary.declaredSize !== null && output.length !== boundary.declaredSize) {
      throw new Error(`第 ${frameCount + 1} 帧大小校验失败：声明 ${boundary.declaredSize} 字节，实际 ${output.length} 字节。`);
    }
    frameCount += 1;
    decompressedBytes += output.length;
    largestFrameBytes = Math.max(largestFrameBytes, output.length);
    if (decompressedBytes > MAX_TOTAL_OUTPUT) throw new Error('累计解压数据超过 1 GB，已停止解析。');
    scanOffset = boundary.end;
    if (frameCount % 8 === 0) {
      onProgress(`已通过 ${frameCount} 个压缩帧，累计解压 ${formatBytes(decompressedBytes)}…`);
      await yieldToBrowser();
    }
  }

  if (frameCount === 0) throw new Error('主体中未找到 Zstandard 压缩帧。');
  onProgress(`全部 ${frameCount} 个压缩帧校验通过`);
  return {
    frameCount,
    decompressedBytes,
    recordBytes,
    trailingBytes: metadataStart - scanOffset,
    largestFrameBytes,
  };
}

function parseFrameBoundary(bytes: Uint8Array, start: number, limit: number): FrameBoundary {
  const view = toView(bytes);
  if (start + 7 > limit || view.getUint32(start, true) !== ZSTD_MAGIC) {
    throw new Error(`压缩帧 ${start} 的 Zstandard 签名无效。`);
  }
  let offset = start + 4;
  const descriptor = bytes[offset++];
  if ((descriptor & 0x08) !== 0) throw new Error('Zstandard 帧头包含保留位。');
  const singleSegment = (descriptor & 0x20) !== 0;
  const hasChecksum = (descriptor & 0x04) !== 0;
  const dictionarySize = [0, 1, 2, 4][descriptor & 0x03];
  const contentSizeLength = [singleSegment ? 1 : 0, 2, 4, 8][descriptor >> 6];
  if (!singleSegment) offset += 1;
  offset += dictionarySize;
  ensureRange(offset + contentSizeLength, limit, '帧头不完整');
  const declaredSize = contentSizeLength > 0 ? readFrameContentSize(view, offset, contentSizeLength) : null;
  offset += contentSizeLength;

  for (;;) {
    ensureRange(offset + 3, limit, '块头不完整');
    const blockHeader = readUint24(view, offset);
    offset += 3;
    const isLast = (blockHeader & 1) === 1;
    const blockType = (blockHeader >> 1) & 0x03;
    const blockSize = blockHeader >> 3;
    if (blockType === 3) throw new Error('Zstandard 帧包含保留块类型。');
    offset += blockType === 1 ? 1 : blockSize;
    ensureRange(offset, limit, '压缩块超出主体范围');
    if (isLast) break;
  }
  if (hasChecksum) offset += 4;
  ensureRange(offset, limit, '帧校验和不完整');
  return { end: offset, declaredSize };
}

function readFrameContentSize(view: DataView, offset: number, size: number): number {
  const raw = size === 8 ? view.getBigUint64(offset, true) : BigInt(readLittleEndian(view, offset, size));
  const value = raw + (size === 2 ? 256n : 0n);
  if (value > BigInt(Number.MAX_SAFE_INTEGER)) throw new Error('压缩帧声明大小超出安全数值范围。');
  return Number(value);
}

function readLittleEndian(view: DataView, offset: number, size: number): number {
  let value = 0;
  for (let index = 0; index < size; index += 1) value += view.getUint8(offset + index) * 2 ** (8 * index);
  return value;
}

function readUint24(view: DataView, offset: number): number {
  return view.getUint8(offset) | (view.getUint8(offset + 1) << 8) | (view.getUint8(offset + 2) << 16);
}

function findZstdMagic(bytes: Uint8Array, start: number, limit: number): number {
  for (let offset = start; offset + 4 <= limit; offset += 1) {
    if (bytes[offset] === 0x28 && bytes[offset + 1] === 0xb5 && bytes[offset + 2] === 0x2f && bytes[offset + 3] === 0xfd) {
      return offset;
    }
  }
  return -1;
}

function parseJson(text: string, label: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch (error) {
    throw new Error(`${label} JSON 解析失败：${errorMessage(error)}`);
  }
}

function decodeUtf8(bytes: Uint8Array, label: string): string {
  try {
    return textDecoder.decode(bytes);
  } catch {
    throw new Error(`${label}不是有效的 UTF-8 文本。`);
  }
}

function requireNumber(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) throw new Error(`元数据字段 ${field} 不是有效数字。`);
  return value;
}

function requireString(value: unknown, field: string): string {
  if (typeof value !== 'string') throw new Error(`元数据字段 ${field} 不是字符串。`);
  return value;
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function ensureRange(offset: number, limit: number, message: string): void {
  if (offset > limit) throw new Error(message);
}

function readAscii(bytes: Uint8Array, start: number, length: number): string {
  return String.fromCharCode(...bytes.subarray(start, start + length));
}

function toHex(bytes: Uint8Array): string {
  return Array.from(bytes, (byte) => byte.toString(16).padStart(2, '0')).join('');
}

function toView(bytes: Uint8Array): DataView {
  return new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function yieldToBrowser(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

export function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const units = ['KB', 'MB', 'GB'];
  let value = bytes / 1024;
  let unit = units[0];
  for (let index = 1; index < units.length && value >= 1024; index += 1) {
    value /= 1024;
    unit = units[index];
  }
  return `${value.toFixed(value >= 100 ? 0 : 2)} ${unit}`;
}
