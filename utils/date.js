/**
 * 时间工具：统一按 UTC+8 计算，不依赖设备时区
 */
const HOUR_MS = 60 * 60 * 1000
const DAY_MS = 24 * HOUR_MS
const TZ_OFFSET = 8 * HOUR_MS

// UTC+8 当日 dateKey，例如 2026-10-29
function dateKeyOf(ms) {
  const t = typeof ms === 'number' ? ms : Date.now()
  return new Date(t + TZ_OFFSET).toISOString().slice(0, 10)
}

function todayKey() {
  return dateKeyOf(Date.now())
}

// dateKey 加减天数
function shiftKey(key, days) {
  const parts = String(key).split('-')
  const base = Date.UTC(Number(parts[0]), Number(parts[1]) - 1, Number(parts[2]))
  return new Date(base + days * DAY_MS).toISOString().slice(0, 10)
}

const SHICHEN = ['子', '丑', '寅', '卯', '辰', '巳', '午', '未', '申', '酉', '戌', '亥']

/**
 * 时辰：每 2 小时一段，23:00-00:59 为子时
 * @param {number} hour 0-23
 * @returns {{index:number, name:string, crossedDay:boolean}} index 1-12，crossedDay 表示已过 23 点需按次日
 */
function shichenOf(hour) {
  const h = ((hour % 24) + 24) % 24
  const index = Math.floor(((h + 1) % 24) / 2) + 1
  return {
    index,
    name: `${SHICHEN[index - 1]}时`,
    crossedDay: h === 23
  }
}

// 秒数或毫秒量级的耗时，输出一位小数秒，例如 21.4
function durationSeconds(ms) {
  return (Math.max(0, ms) / 1000).toFixed(1)
}

// 2026-10-29 -> 10 月 29 日
function dateText(key) {
  if (!key) {
    return ''
  }
  const parts = String(key).split('-')
  return `${Number(parts[1])} 月 ${Number(parts[2])} 日`
}

// 当前小时（UTC+8）
function hourNow() {
  return new Date(Date.now() + TZ_OFFSET).getUTCHours()
}

// 距离下一个 0 点（UTC+8）的毫秒数
function msToNextDay() {
  const shifted = Date.now() + TZ_OFFSET
  return DAY_MS - (shifted % DAY_MS)
}

module.exports = {
  TZ_OFFSET,
  DAY_MS,
  SHICHEN,
  dateKeyOf,
  todayKey,
  shiftKey,
  shichenOf,
  durationSeconds,
  dateText,
  hourNow,
  msToNextDay
}
