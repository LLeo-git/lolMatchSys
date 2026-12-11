import { cloudbaseApp } from './cloudbase'

export class AdminApiError extends Error {
  code: string

  constructor(code: string, message: string) {
    super(message)
    this.code = code
  }
}

async function callWithFunction<T>(functionName: string, action: string, data: Record<string, unknown> = {}): Promise<T> {
  const response = await cloudbaseApp.callFunction({
    name: functionName,
    data: { action, data },
    parse: true,
  })
  const raw: unknown = response.result
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw new AdminApiError(response.code || 'INVALID_RESPONSE', response.message || '云函数返回格式无效')
  }
  const envelope = raw as Record<string, unknown>
  if (envelope.ok === true && 'data' in envelope) return envelope.data as T
  if (envelope.ok === false) {
    throw new AdminApiError(
      typeof envelope.code === 'string' ? envelope.code : 'UNKNOWN_ERROR',
      typeof envelope.message === 'string' ? envelope.message : '操作失败',
    )
  }
  throw new AdminApiError('INVALID_RESPONSE', '云函数返回格式无效')
}

export function callAdmin<T>(action: string, data: Record<string, unknown> = {}): Promise<T> {
  return callWithFunction<T>('esportsAdmin', action, data)
}

export function callReplay<T>(action: string, data: Record<string, unknown> = {}): Promise<T> {
  return callWithFunction<T>('esportsReplay', action, data)
}
