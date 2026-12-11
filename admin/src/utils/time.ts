import dayjs from 'dayjs'
import type { Dayjs } from 'dayjs'
import utc from 'dayjs/plugin/utc'
import timezone from 'dayjs/plugin/timezone'

dayjs.extend(utc)
dayjs.extend(timezone)

const BEIJING = 'Asia/Shanghai'

export function formatDateTime(value: string | null) {
  return value ? dayjs(value).tz(BEIJING).format('YYYY-MM-DD HH:mm') : '—'
}

export function toBeijingInput(value: string | null) {
  return value ? dayjs(value).tz(BEIJING).format('YYYY-MM-DD HH:mm') : ''
}

export function toBeijingDateTime(value: string | null) {
  return value ? dayjs(dayjs(value).tz(BEIJING).format('YYYY-MM-DD HH:mm')) : null
}

export function beijingDateTimeToIso(value: Dayjs | null) {
  return value ? beijingInputToIso(value.format('YYYY-MM-DD HH:mm')) : null
}

export function beijingInputToIso(value: string) {
  if (!value.trim()) return null
  const parsed = dayjs.tz(value, 'YYYY-MM-DD HH:mm', BEIJING)
  if (!parsed.isValid()) throw new Error('时间格式应为 YYYY-MM-DD HH:mm')
  return parsed.toISOString()
}
