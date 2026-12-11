import { createIcons, Braces, ChevronDown, CircleAlert, Download, FileUp, FolderOpen, LockKeyhole, RotateCcw, ShieldCheck } from 'lucide';
import { formatBytes, parseRofl, type PlayerStats, type RoflParseResult } from './rofl';
import { championName } from './champion-names';
import './style.css';

const icons = { Braces, ChevronDown, CircleAlert, Download, FileUp, FolderOpen, LockKeyhole, RotateCcw, ShieldCheck };
createIcons({ icons, attrs: { 'stroke-width': 1.8 } });

const fileInput = getElement<HTMLInputElement>('file-input');
const dropZone = getElement('drop-zone');
const selectButton = getElement<HTMLButtonElement>('select-button');
const workspace = document.querySelector<HTMLElement>('.workspace')!;
const loadingPanel = getElement('loading-panel');
const loadingTitle = getElement('loading-title');
const loadingDetail = getElement('loading-detail');
const errorPanel = getElement('error-panel');
const errorMessage = getElement('error-message');
const errorRetry = getElement<HTMLButtonElement>('error-retry');
const results = getElement('results');
const resetButton = getElement<HTMLButtonElement>('reset-button');
const downloadButton = getElement<HTMLButtonElement>('download-button');
let currentResult: RoflParseResult | null = null;
let parseSequence = 0;
let dragDepth = 0;

selectButton.addEventListener('click', () => fileInput.click());
errorRetry.addEventListener('click', () => fileInput.click());
resetButton.addEventListener('click', reset);
downloadButton.addEventListener('click', downloadResult);
fileInput.addEventListener('change', () => {
  const file = fileInput.files?.[0];
  if (file) void handleFile(file);
});

dropZone.addEventListener('click', (event) => {
  if (!(event.target as HTMLElement).closest('button')) fileInput.click();
});
dropZone.addEventListener('dragenter', (event) => {
  event.preventDefault();
  dragDepth += 1;
  dropZone.classList.add('is-dragging');
});
dropZone.addEventListener('dragover', (event) => {
  event.preventDefault();
  if (event.dataTransfer) event.dataTransfer.dropEffect = 'copy';
});
dropZone.addEventListener('dragleave', () => {
  dragDepth = Math.max(0, dragDepth - 1);
  if (dragDepth === 0) dropZone.classList.remove('is-dragging');
});
dropZone.addEventListener('drop', (event) => {
  event.preventDefault();
  dragDepth = 0;
  dropZone.classList.remove('is-dragging');
  const file = event.dataTransfer?.files[0];
  if (file) void handleFile(file);
});

async function handleFile(file: File): Promise<void> {
  const sequence = ++parseSequence;
  currentResult = null;
  results.hidden = true;
  errorPanel.hidden = true;
  loadingPanel.hidden = false;
  loadingTitle.textContent = file.name;
  loadingDetail.textContent = '准备解析…';
  selectButton.disabled = true;

  try {
    const result = await parseRofl(file, (message) => {
      if (sequence === parseSequence) loadingDetail.textContent = message;
    });
    if (sequence !== parseSequence) return;
    currentResult = result;
    renderResult(result);
    loadingPanel.hidden = true;
    workspace.hidden = true;
    results.hidden = false;
    results.scrollIntoView({ behavior: 'smooth', block: 'start' });
  } catch (error) {
    if (sequence !== parseSequence) return;
    loadingPanel.hidden = true;
    workspace.hidden = false;
    errorPanel.hidden = false;
    errorMessage.textContent = error instanceof Error ? error.message : String(error);
  } finally {
    if (sequence === parseSequence) selectButton.disabled = false;
  }
}

function renderResult(result: RoflParseResult): void {
  getElement('file-name').textContent = `${result.fileName} · ${formatBytes(result.fileSize)}`;
  getElement('summary-grid').innerHTML = [
    summaryCard('对局时长', formatDuration(result.metadata.gameLength), `${result.metadata.gameLength.toLocaleString('zh-CN')} ms`),
    summaryCard('玩家统计', `${result.metadata.players.length}`, '名玩家'),
    summaryCard('压缩帧', `${result.payload.frameCount}`, '全部解压通过'),
    summaryCard('解压数据', formatBytes(result.payload.decompressedBytes), `压缩主体 ${formatBytes(result.payload.compressedBytes)}`),
  ].join('');

  const details: Array<[string, string]> = [
    ['容器', `ROFL2 / 版本 ${result.header.formatVersion}`],
    ['游戏版本', result.header.gameVersion],
    ['文件标识', result.header.replayId],
    ['头部大小', `${result.header.headerSize} bytes`],
    ['元数据大小', `${result.metadataBytes.toLocaleString('zh-CN')} bytes`],
    ['最后分块 / 关键帧', `${result.metadata.lastGameChunkId} / ${result.metadata.lastKeyFrameId}`],
    ['SHA-256', result.sha256],
  ];
  getElement('container-details').innerHTML = details.map(([label, value]) =>
    `<div><dt>${escapeHtml(label)}</dt><dd title="${escapeHtml(value)}">${escapeHtml(value)}</dd></div>`,
  ).join('');

  getElement('validation-list').innerHTML = [
    ['RIOT 签名与 ROFL2 文件头', '通过'],
    [`元数据与 ${result.metadata.players.length} 条玩家记录`, '通过'],
    [`${result.payload.frameCount} 个 Zstandard 帧完整解压`, '通过'],
    [`帧声明大小一致，最大帧 ${formatBytes(result.payload.largestFrameBytes)}`, '通过'],
  ].map(([label, status]) =>
    `<li><span class="check-mark" aria-hidden="true"></span><span>${escapeHtml(label)}</span><strong>${escapeHtml(status)}</strong></li>`,
  ).join('');

  getElement('player-rows').innerHTML = result.metadata.players.map(playerRow).join('');
  getElement('raw-json').textContent = JSON.stringify(createExportData(result), null, 2);
}

function summaryCard(label: string, value: string, note: string): string {
  return `<article class="summary-card"><span>${escapeHtml(label)}</span><strong>${escapeHtml(value)}</strong><small>${escapeHtml(note)}</small></article>`;
}

function playerRow(player: PlayerStats): string {
  const team = stringValue(player.TEAM) === '200' ? '200' : '100';
  const champion = championName(stringValue(player.SKIN)) || '未知英雄';
  const riotName = stringValue(player.RIOT_ID_GAME_NAME);
  const tag = stringValue(player.RIOT_ID_TAG_LINE);
  const playerName = riotName || stringValue(player.NAME) || '未记录名称';
  const kills = stringValue(player.CHAMPIONS_KILLED) || '0';
  const deaths = stringValue(player.NUM_DEATHS) || '0';
  const assists = stringValue(player.ASSISTS) || '0';
  const won = stringValue(player.WIN).toLowerCase() === 'win';
  return `<tr>
    <td><span class="team-tag team-${team}">${team === '100' ? '蓝方' : '红方'}</span></td>
    <td><div class="champion-cell"><strong>${escapeHtml(champion)}</strong><span>${escapeHtml(playerName)}${tag ? ` #${escapeHtml(tag)}` : ''}</span></div></td>
    <td class="mono kda"><strong>${escapeHtml(kills)}</strong> / ${escapeHtml(deaths)} / ${escapeHtml(assists)}</td>
    <td class="mono">${escapeHtml(stringValue(player.LEVEL) || '—')}</td>
    <td class="mono">${formatStat(player.GOLD_EARNED)}</td>
    <td class="mono">${formatStat(player.TOTAL_DAMAGE_DEALT_TO_CHAMPIONS)}</td>
    <td class="mono">${formatStat(player.VISION_SCORE)}</td>
    <td><span class="result-tag ${won ? 'is-win' : 'is-loss'}">${won ? '胜利' : '失败'}</span></td>
  </tr>`;
}

function createExportData(result: RoflParseResult): unknown {
  return {
    file: { name: result.fileName, size: result.fileSize, sha256: result.sha256 },
    header: result.header,
    metadata: {
      gameLength: result.metadata.gameLength,
      lastGameChunkId: result.metadata.lastGameChunkId,
      lastKeyFrameId: result.metadata.lastKeyFrameId,
      statsJson: result.metadata.players,
    },
    payload: result.payload,
  };
}

function downloadResult(): void {
  if (!currentResult) return;
  const blob = new Blob([JSON.stringify(createExportData(currentResult), null, 2)], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${currentResult.fileName.replace(/\.rofl$/i, '')}.parsed.json`;
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 0);
}

function reset(): void {
  parseSequence += 1;
  currentResult = null;
  fileInput.value = '';
  results.hidden = true;
  errorPanel.hidden = true;
  loadingPanel.hidden = true;
  workspace.hidden = false;
  selectButton.disabled = false;
  workspace.scrollIntoView({ behavior: 'smooth', block: 'center' });
}

function formatDuration(milliseconds: number): string {
  const totalSeconds = Math.round(milliseconds / 1000);
  const minutes = Math.floor(totalSeconds / 60);
  const seconds = totalSeconds % 60;
  return `${minutes}:${seconds.toString().padStart(2, '0')}`;
}

function formatStat(value: string | number | undefined): string {
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed.toLocaleString('zh-CN') : '—';
}

function stringValue(value: string | number | undefined): string {
  return value === undefined ? '' : String(value);
}

function escapeHtml(value: string | number): string {
  return String(value).replace(/[&<>'"]/g, (character) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', "'": '&#39;', '"': '&quot;',
  })[character]!);
}

function getElement<T extends HTMLElement = HTMLElement>(id: string): T {
  const element = document.getElementById(id);
  if (!element) throw new Error(`Missing element #${id}`);
  return element as T;
}
