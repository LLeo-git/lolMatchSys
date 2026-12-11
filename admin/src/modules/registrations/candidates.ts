import type { AdminPlayerProfile, RegistrationCandidateItem } from '../../api/types'

export const positionLabels = { top: '上路', jungle: '打野', mid: '中路', bot: '下路', support: '辅助' }
export const positions = Object.keys(positionLabels) as Array<keyof typeof positionLabels>
export type Position = keyof typeof positionLabels

function validPosition(value: string | null): Position | null {
  return value && positions.includes(value as Position) ? (value as Position) : null
}

/** 五个位置都能报名；顺序按 主位置 → 副位置 → 其他，方便默认落在选手偏好上。 */
export function positionPreference(player: AdminPlayerProfile): Position[] {
  const primary = validPosition(player.primaryPosition)
  const secondary = validPosition(player.secondaryPosition)
  const rest = positions.filter((value) => value !== primary && value !== secondary)
  return [...(primary ? [primary] : []), ...(secondary ? [secondary] : []), ...rest]
}

export function positionTag(player: AdminPlayerProfile, position: Position): string {
  if (player.primaryPosition === position) return '主'
  if (player.secondaryPosition === position) return '副'
  return ''
}

export function positionSummary(player: AdminPlayerProfile): string {
  const primary = validPosition(player.primaryPosition)
  const secondary = validPosition(player.secondaryPosition)
  if (!primary && !secondary) return '未设置主副位置'
  return [
    primary ? `主 ${positionLabels[primary]}` : '',
    secondary ? `副 ${positionLabels[secondary]}` : ''
  ].filter(Boolean).join(' / ')
}

export function candidateState(item: RegistrationCandidateItem): 'active' | 'withdrawn' | 'blocked' | 'ready' {
  if (item.registration?.status === 'active') return 'active'
  if (!item.selectable) return 'blocked'
  if (item.registration?.status === 'withdrawn') return 'withdrawn'
  return 'ready'
}

export function candidateStateLabel(item: RegistrationCandidateItem): string {
  const state = candidateState(item)
  if (state === 'active') return `已报名 ${positionLabels[item.registration?.position as Position] || ''}`.trim()
  if (state === 'withdrawn') return '已撤回，可恢复'
  if (state === 'blocked') return item.blockedReason
  return '可报名'
}

export function candidateOptionLabel(item: RegistrationCandidateItem): string {
  const { player } = item
  const gameId = player.gameId || '未绑定游戏 ID'
  const rank = player.currentRankLabel && player.currentRankLabel !== '暂未设置' ? player.currentRankLabel : ''
  const primary = validPosition(player.primaryPosition)
  const secondary = validPosition(player.secondaryPosition)
  const positionsText = [primary, secondary].filter(Boolean).map((value) => positionLabels[value as Position]).join('/')
  const detail = [positionsText, rank].filter(Boolean).join(' · ')
  return `${gameId} · ${player.nickname}${detail ? `（${detail}）` : ''} — ${candidateStateLabel(item)}`
}

export function candidateDisabled(item: RegistrationCandidateItem): boolean {
  const state = candidateState(item)
  return state === 'active' || state === 'blocked'
}

export function firstAvailablePosition(
  preference: Position[],
  used: (position: Position) => number,
  capacity: (position: Position) => number
): Position | '' {
  return preference.find((position) => used(position) < capacity(position)) || ''
}
