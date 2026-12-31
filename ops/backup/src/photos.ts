import { BackupError, PermanentError } from './backup-errors.ts'
import { bucketUrl, controlText, discardBody, PERMANENT_STATUSES, request, storeCopy } from './backup.ts'
import type { BucketAddress, SignedFetch } from './backup.ts'
import { cambodiaDate } from './backup-keys.ts'

/**
 * The menu photos' backup (D330): the photo bucket's files copied to `photos/<YYYY-MM>/<key>` in the
 * backup bucket. A new month's folder fills itself on its first night, then only new files are copied.
 * A photo's key is random and never reused, so a key that is there needs no second copy. Nothing here
 * deletes: the bucket's lifecycle rule does, 62 days after a copy.
 *
 * Cloudflare's limits, and what this uses of them:
 * - Memory, 128 MB (workers/platform/limits): `PARALLEL` files of at most `MAX_PHOTO_BYTES`, 80 MB.
 * - Open connections, 6 per run (workers/platform/limits): `PARALLEL`.
 * - Steps, 10,000 per run (workflows/reference/limits): one per `BATCH_FILES` copied or
 *   `LIST_LIMIT` files looked at.
 * - A step's result, 1 MiB (workflows/reference/limits): one key and three numbers.
 * - Requests, 10,000 per run unless raised (workflows/reference/limits): `limits` in wrangler.jsonc.
 * - One list answer, 1,000 files (r2/api/workers/workers-api-reference): `LIST_LIMIT`.
 */

/** All the backup uses of the live photo bucket: no way to write, replace or delete. */
export interface LivePhotos {
  list: (options: { limit: number, startAfter?: string }) => Promise<{ objects: StoredFile[], truncated: boolean }>
  get: (key: string) => Promise<{ size: number, arrayBuffer: () => Promise<ArrayBuffer> } | null>
}

export interface StoredFile {
  key: string
  size: number
}

/** A month's folder after a run. */
export interface PhotoFolder {
  folder: string
  files: number
  bytes: number
}

/** Files copied by one step. */
export const BATCH_FILES = 50
export const LIST_LIMIT = 1000
export const PARALLEL = 4
/** The app takes uploads up to 5 MB (`IMAGE_MAX_BYTES`). */
export const MAX_PHOTO_BYTES = 20 * 1024 * 1024
/** 1,000 entries are about 0.4 MB. */
const MAX_LIST_BYTES = 4 * 1024 * 1024

export const photoFolder = (startedAt: number) => `photos/${cambodiaDate(startedAt).month}`

const TYPES: Record<string, string> = { jpg: 'image/jpeg', png: 'image/png', webp: 'image/webp' }
/** From the key, whose ending the app chose after reading the file's first bytes. */
export const photoType = (key: string) => TYPES[key.slice(key.lastIndexOf('.') + 1)] ?? 'application/octet-stream'

const ENTITIES: Record<string, string> = { amp: '&', lt: '<', gt: '>', quot: '"', apos: '\'' }
const unescapeXml = (text: string) => text.replace(/&(?:#(\d+)|#x([\da-f]+)|(amp|lt|gt|quot|apos));/gi, (_, decimal?: string, hex?: string, name?: string) =>
  name ? ENTITIES[name.toLowerCase()]! : String.fromCodePoint(decimal ? Number(decimal) : Number.parseInt(hex!, 16)))

/**
 * The files under `prefix`, in key order, through the bucket's S3 address: those after `after` and up
 * to `upTo`, both without the prefix, like the keys it returns.
 */
export async function listFolder(signedFetch: SignedFetch, bucket: BucketAddress, prefix: string, range: { after?: string, upTo?: string } = {}): Promise<StoredFile[]> {
  const files: StoredFile[] = []
  let after = range.after
  for (;;) {
    const query = new URLSearchParams({ 'list-type': '2', 'max-keys': String(LIST_LIMIT), prefix })
    if (after !== undefined) query.set('start-after', prefix + after)
    const response = await request(signedFetch, `${bucketUrl(bucket)}?${query}`, { method: 'GET' }, 'PHOTO_FOLDER_LIST_FAILED')
    if (!response.ok) {
      discardBody(response)
      if (PERMANENT_STATUSES.has(response.status)) throw new PermanentError('PHOTO_FOLDER_LIST_REFUSED', response.status)
      throw new BackupError('PHOTO_FOLDER_LIST_FAILED', response.status)
    }
    const xml = await controlText(response, 'PHOTO_FOLDER_LIST_FAILED', MAX_LIST_BYTES)
    const truncated = /<IsTruncated>\s*(true|false)\s*<\/IsTruncated>/.exec(xml)?.[1]
    const page = [...xml.matchAll(/<Contents>([\s\S]*?)<\/Contents>/g)].map(([, entry]) => {
      const key = /<Key>([\s\S]*?)<\/Key>/.exec(entry!)?.[1]
      const size = /<Size>(\d+)<\/Size>/.exec(entry!)?.[1]
      return { key: key === undefined ? '' : unescapeXml(key), size: Number(size) }
    })
    // An answer that isn't a list must never read as an empty folder.
    if (!truncated || page.some(file => !file.key.startsWith(prefix) || !Number.isSafeInteger(file.size)) || (truncated === 'true' && page.length === 0)) {
      throw new BackupError('PHOTO_FOLDER_LIST_FAILED')
    }
    for (const file of page) {
      const key = file.key.slice(prefix.length)
      if (range.upTo !== undefined && key > range.upTo) return files
      files.push({ key, size: file.size })
    }
    if (truncated === 'false') return files
    after = files.at(-1)!.key
  }
}

/** Runs `work` for every item, `PARALLEL` at a time. After a failure no new item starts. */
export async function inParallel<T>(items: readonly T[], work: (item: T) => Promise<void>): Promise<void> {
  const queue = [...items]
  async function worker() {
    for (let item = queue.shift(); item !== undefined; item = queue.shift()) {
      try {
        await work(item)
      }
      catch (error) {
        queue.length = 0
        throw error
      }
    }
  }
  const results = await Promise.allSettled(Array.from({ length: PARALLEL }, worker))
  const failed = results.find(result => result.status === 'rejected')
  if (failed) throw failed.reason
}

async function readLive<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work()
  }
  catch {
    // The original error may name the file.
    throw new BackupError('PHOTO_LIVE_READ_FAILED')
  }
}

export interface PhotoBatch {
  /** The last key this batch settled; the next one starts after it. `null`: nothing is left. */
  next: string | null
  /** What the folder holds in this batch's range of keys, whether copied now or before. */
  files: number
  bytes: number
  /** A file no retry can put right. The rest is still copied, then the run fails with it. */
  problem: 'PHOTO_SIZE_MISMATCH' | 'PHOTO_TOO_LARGE' | null
}

/**
 * One Workflow step: the next stretch of the live bucket after `after`, compared with the folder, and at
 * most `BATCH_FILES` copied. It decides from what the buckets hold now, so a retry copies only what
 * the try before it didn't, and its numbers don't count anything twice.
 */
export async function copyPhotoBatch(live: LivePhotos, signedFetch: SignedFetch, bucket: BucketAddress, folder: string, after: string | null): Promise<PhotoBatch> {
  const prefix = `${folder}/`
  const from = after ?? undefined
  const page = await readLive(() => live.list({ limit: LIST_LIMIT, ...(from !== undefined && { startAfter: from }) }))
  const lastListed = page.objects.at(-1)?.key
  if (page.truncated && lastListed === undefined) throw new BackupError('PHOTO_LIVE_READ_FAILED')

  let upTo = page.truncated ? lastListed : undefined
  let held = await listFolder(signedFetch, bucket, prefix, { after: from, upTo })
  const heldKeys = new Set(held.map(file => file.key))
  const missing = page.objects.filter(file => !heldKeys.has(file.key))
  const tooLarge = new Set(missing.filter(file => file.size > MAX_PHOTO_BYTES).map(file => file.key))
  const toCopy = missing.filter(file => !tooLarge.has(file.key))
  const batch = toCopy.slice(0, BATCH_FILES)
  if (toCopy.length > batch.length) upTo = batch.at(-1)!.key

  // Deleted since the list: an upload nobody used, or a replaced photo.
  const gone = new Set<string>()
  await inParallel(batch, async (file) => {
    const body = await readLive(async () => {
      const object = await live.get(file.key)
      return object && new Uint8Array(await object.arrayBuffer())
    })
    if (!body) {
      gone.add(file.key)
      return
    }
    // Checked before writing: a locked copy can't be put right for two months.
    if (body.byteLength !== file.size) throw new BackupError('PHOTO_LIVE_READ_FAILED')
    await storeCopy(signedFetch, bucket, prefix + file.key, body, photoType(file.key))
  })

  // The sizes as the backup bucket has them, of tonight's copies and the earlier ones.
  if (batch.length > 0) held = await listFolder(signedFetch, bucket, prefix, { after: from, upTo })
  const sizes = new Map(held.map(file => [file.key, file.size]))
  const settled = page.objects.filter(file => upTo === undefined || file.key <= upTo)
  let problem: PhotoBatch['problem'] = null
  for (const file of settled) {
    if (gone.has(file.key)) continue
    if (tooLarge.has(file.key)) {
      problem ??= 'PHOTO_TOO_LARGE'
      continue
    }
    const size = sizes.get(file.key)
    if (size === undefined) throw new BackupError('PHOTO_COPY_MISSING')
    if (size !== file.size) problem = 'PHOTO_SIZE_MISMATCH'
  }
  return { next: upTo ?? null, files: held.length, bytes: held.reduce((sum, file) => sum + file.size, 0), problem }
}
