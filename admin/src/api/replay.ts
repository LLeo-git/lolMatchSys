import { callReplay } from './admin'
import { cloudbaseApp } from './cloudbase'
import type { ReplayUploadResult } from './types'

export { callReplay }

export async function hashReplayFile(file: File): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', await file.arrayBuffer())
  return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('')
}

export async function uploadReplayFile(file: File, created: ReplayUploadResult): Promise<string> {
  if (!created.uploadRequired) return created.fileId || ''
  const result = await cloudbaseApp.uploadFile({ cloudPath: created.cloudPath, filePath: file })
  if (!result.fileID) throw new Error('上传成功响应缺少文件 ID')
  return result.fileID
}
