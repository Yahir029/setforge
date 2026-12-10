import { createReadStream, createWriteStream, existsSync, mkdirSync, statSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { pipeline } from 'node:stream/promises'
import { app } from 'electron'
import { getDb } from './db'

const DRIVE_API = 'https://www.googleapis.com/drive/v3'
const DRIVE_UPLOAD = 'https://www.googleapis.com/upload/drive/v3/files'

interface DriveFile {
  id: string
  name: string
  size?: string
  md5Checksum?: string
}

function authHeaders(token: string): Record<string, string> {
  return { Authorization: `Bearer ${token}` }
}

export class DriveAuthError extends Error {
  constructor(message = 'Drive token expired or unauthorized') {
    super(message)
    this.name = 'DriveAuthError'
  }
}

async function driveFetch(token: string, url: string, init?: RequestInit): Promise<Response> {
  const res = await fetch(url, {
    ...init,
    headers: { ...authHeaders(token), ...(init?.headers as Record<string, string> | undefined) }
  })
  if (res.status === 401 || res.status === 403) {
    const text = await res.text().catch(() => '')
    throw new DriveAuthError(`Drive API ${res.status}: ${text.slice(0, 200)}`)
  }
  if (!res.ok) {
    const text = await res.text().catch(() => '')
    throw new Error(`Drive API ${res.status}: ${text.slice(0, 200)}`)
  }
  return res
}

const SETFORGE_FOLDER = 'SETFORGE'
const driveFolderCache = new Map<string, string>()

function escapeQuery(value: string): string {
  return value.replace(/\\/g, '\\\\').replace(/'/g, "\\'")
}

export function clearDriveFolderCache(): void {
  driveFolderCache.clear()
}

export async function findDriveFolderId(
  token: string,
  name: string,
  parentId: string
): Promise<string | null> {
  const q = encodeURIComponent(
    `name='${escapeQuery(name)}' and mimeType='application/vnd.google-apps.folder' and '${escapeQuery(parentId)}' in parents and trashed=false`
  )
  const res = await driveFetch(
    token,
    `${DRIVE_API}/files?q=${q}&spaces=drive&fields=files(id,name)&pageSize=10`
  )
  const data = (await res.json()) as { files?: DriveFile[] }
  return data.files?.[0]?.id ?? null
}

/** Creates (or reuses) a folder and returns its Drive file ID. */
export async function ensureDriveFolder(
  token: string,
  name: string,
  parentId = 'root'
): Promise<string> {
  const cacheKey = `${parentId}/${name}`
  const cached = driveFolderCache.get(cacheKey)
  if (cached) return cached

  const existing = await findDriveFolderId(token, name, parentId)
  if (existing) {
    driveFolderCache.set(cacheKey, existing)
    return existing
  }

  const res = await driveFetch(token, `${DRIVE_API}/files?fields=id,name`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=UTF-8' },
    body: JSON.stringify({
      name,
      mimeType: 'application/vnd.google-apps.folder',
      parents: [parentId]
    })
  })
  const created = (await res.json()) as DriveFile
  driveFolderCache.set(cacheKey, created.id)
  return created.id
}

/**
 * Returns the ID of the visible `SETFORGE` folder (or one of its subfolders).
 * These folders live in the user's regular Drive, not in the hidden appDataFolder.
 */
export async function getSetforgeFolderId(token: string, subfolder?: string): Promise<string> {
  const base = await ensureDriveFolder(token, SETFORGE_FOLDER, 'root')
  if (!subfolder) return base
  return ensureDriveFolder(token, subfolder, base)
}

export async function findDriveFileByName(
  token: string,
  name: string,
  parentId = 'appDataFolder'
): Promise<DriveFile | null> {
  const space = parentId === 'appDataFolder' ? 'appDataFolder' : 'drive'
  const q = encodeURIComponent(
    `name='${escapeQuery(name)}' and '${escapeQuery(parentId)}' in parents and trashed=false`
  )
  const res = await driveFetch(
    token,
    `${DRIVE_API}/files?q=${q}&spaces=${space}&fields=files(id,name,size,md5Checksum)`
  )
  const data = (await res.json()) as { files?: DriveFile[] }
  return data.files?.[0] ?? null
}

export async function uploadToDrive(
  token: string,
  filePath: string,
  name: string,
  parentId = 'appDataFolder'
): Promise<DriveFile> {
  const existing = await findDriveFileByName(token, name, parentId)
  if (existing) return existing

  const size = statSync(filePath).size
  const metadata = { name, parents: [parentId] }

  // Simple multipart upload for <=5MB, resumable for larger files.
  if (size <= 5 * 1024 * 1024) {
    const body = new FormData()
    body.append('metadata', new Blob([JSON.stringify(metadata)], { type: 'application/json' }))
    const fileData = await import('node:fs/promises').then((fs) => fs.readFile(filePath))
    body.append('file', new Blob([fileData]))
    const res = await driveFetch(token, `${DRIVE_UPLOAD}?uploadType=multipart&fields=id,name,size`, {
      method: 'POST',
      body
    })
    return (await res.json()) as DriveFile
  }

  // Resumable upload
  const startRes = await driveFetch(token, `${DRIVE_UPLOAD}?uploadType=resumable&fields=id,name,size`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json; charset=UTF-8', 'X-Upload-Content-Length': String(size) },
    body: JSON.stringify(metadata)
  })
  const uploadUrl = startRes.headers.get('location')
  if (!uploadUrl) throw new Error('Drive no devolvió URL de subida resumable.')

  const stream = createReadStream(filePath)
  const uploadRes = await fetch(uploadUrl, {
    method: 'PUT',
    headers: { 'Content-Length': String(size) },
    body: stream as unknown as BodyInit,
    duplex: 'half'
  } as RequestInit)
  if (!uploadRes.ok) {
    const text = await uploadRes.text().catch(() => '')
    throw new Error(`Drive upload ${uploadRes.status}: ${text.slice(0, 200)}`)
  }
  return (await uploadRes.json()) as DriveFile
}

export async function deleteFromDrive(token: string, fileId: string): Promise<void> {
  try {
    await driveFetch(token, `${DRIVE_API}/files/${encodeURIComponent(fileId)}`, {
      method: 'DELETE'
    })
  } catch (error) {
    // Already gone is fine (e.g. two tracks sharing the same original file).
    if (error instanceof Error && /Drive API 404/.test(error.message)) return
    throw error
  }
}

/**
 * Opens a Drive file for playback. The response is a live stream; a `Range`
 * header is forwarded so the media element can seek without downloading the
 * whole file first.
 */
export async function streamFromDrive(
  token: string,
  fileId: string,
  range?: string | null
): Promise<Response> {
  const headers: Record<string, string> = {}
  if (range) headers.Range = range
  return await driveFetch(token, `${DRIVE_API}/files/${encodeURIComponent(fileId)}?alt=media`, {
    headers
  })
}

export async function getDriveStorageQuota(token: string): Promise<{ limitBytes: number | null; usageBytes: number; freeBytes: number | null }> {  const res = await driveFetch(token, `${DRIVE_API}/about?fields=storageQuota`)
  const data = (await res.json()) as { storageQuota?: { limit?: string; usage?: string; usageInDrive?: string } }
  const q = data.storageQuota ?? {}
  const limit = q.limit != null ? Number(q.limit) : null
  const usage = Number(q.usageInDrive ?? q.usage ?? 0)
  return {
    limitBytes: Number.isFinite(limit as number) && (limit as number) > 0 ? (limit as number) : null,
    usageBytes: Number.isFinite(usage) ? usage : 0,
    freeBytes: Number.isFinite(limit as number) && (limit as number) > 0 ? Math.max(0, (limit as number) - usage) : null
  }
}

export async function downloadFromDrive(token: string, fileId: string, destPath: string): Promise<void> {
  mkdirSync(dirname(destPath), { recursive: true })
  if (existsSync(destPath)) return
  const res = await driveFetch(token, `${DRIVE_API}/files/${encodeURIComponent(fileId)}?alt=media`)
  if (!res.body) throw new Error('Drive no devolvió contenido.')
  const tmp = `${destPath}.${process.pid}.${Date.now()}.part`
  await pipeline(res.body as unknown as NodeJS.ReadableStream, createWriteStream(tmp))
  try {
    await import('node:fs/promises').then((fs) => fs.rename(tmp, destPath))
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT' && existsSync(destPath)) return
    if (code === 'EEXIST' || existsSync(destPath)) {
      try { await import('node:fs/promises').then((fs) => fs.rm(tmp, { force: true })) } catch {}
      return
    }
    throw error
  }
}

export function getSetforgeBaseDir(): string {
  const dir = join(app.getPath('music'), 'SETFORGE')
  mkdirSync(dir, { recursive: true })
  return dir
}

export function ensureSetforgeStructure(): void {
  const base = getSetforgeBaseDir()
  for (const name of ['Waveforms', 'Music', 'Logs', 'Backups', 'Artwork']) {
    mkdirSync(join(base, name), { recursive: true })
  }
}

export function getCloudCacheDir(): string {
  const dir = join(getSetforgeBaseDir(), 'Music')
  mkdirSync(dir, { recursive: true })
  return dir
}

function safeFileName(name: string): string {
  return name.replace(/[<>:"/\\|?*\x00-\x1f]/g, '_').replace(/\s+/g, ' ').trim().slice(0, 180)
}

export function getCachedAudioPath(hash: string, ext: string, relativeDir = '', name = ''): string {
  const base = getCloudCacheDir()
  const dir = relativeDir ? join(base, relativeDir) : base
  mkdirSync(dir, { recursive: true })
  const fileName = name ? `${safeFileName(name)}${ext}` : `${hash}${ext}`
  return join(dir, fileName)
}

export function isCached(hash: string, ext: string): boolean {
  return existsSync(getCachedAudioPath(hash, ext))
}

export function markTrackDriveFileId(trackId: string, driveFileId: string): void {
  getDb().prepare('UPDATE tracks SET drive_file_id = ?, updated_at = ? WHERE id = ?').run(
    driveFileId,
    new Date().toISOString(),
    trackId
  )
}
