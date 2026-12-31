import { BackupError } from './backup-errors.ts'
import { discardBody, formatSize, objectUrl, request, storeCopy } from './backup.ts'
import type { BucketAddress, SignedFetch } from './backup.ts'
import { inParallel, listFolder, photoType } from './photos.ts'

/**
 * Copies one month's photo copies back into a bucket (D330, docs/server/backup-restore-drill.md).
 * It only counts unless `--apply` is given, never replaces a file the target has, and refuses the
 * live production bucket without its own flag. Used by `ops/backup/restore/restore-photos.mjs`.
 */

/** ops/backup/wrangler.jsonc → r2_buckets; a test compares them. */
export const LIVE_PHOTO_BUCKET = 'nuk-cafe-production-media'

export interface RestoreOptions {
  month: string
  target: string
  apply: boolean
}

export const USAGE = `Usage: node ops/backup/restore/restore-photos.mjs --month <YYYY-MM> --to <bucket> [--apply] [--into-live-production]
Without --apply it only says what it would copy.`

/** The command line, or an error that says what is wrong with it. */
export function restoreOptions(args: readonly string[], backupBucket: string): RestoreOptions {
  const options = { month: '', target: '', apply: false }
  let live = false
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--month') options.month = args[++i] ?? ''
    else if (args[i] === '--to') options.target = args[++i] ?? ''
    else if (args[i] === '--apply') options.apply = true
    else if (args[i] === '--into-live-production') live = true
    else throw new Error(`Unknown option.\n${USAGE}`)
  }
  if (!/^\d{4}-(?:0[1-9]|1[0-2])$/.test(options.month)) throw new Error(`--month must be a month, like 2026-12.\n${USAGE}`)
  // Also keeps a path or another spelling of the live bucket's name out of the address.
  if (!/^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(options.target)) throw new Error(`--to must be a bucket's name.\n${USAGE}`)
  if (options.target === backupBucket) throw new Error('The target is the backup bucket itself. Name another one.')
  if (options.target === LIVE_PHOTO_BUCKET && !live) throw new Error(`${LIVE_PHOTO_BUCKET} is the live production bucket. Copy into a new bucket first; add --into-live-production only for an approved recovery.`)
  return options
}

/** An S3 endpoint without a path: a path could name another bucket than the one that was checked. */
export function checkedEndpoint(name: string, value: string | undefined): string {
  const url = URL.canParse(value ?? '') ? new URL(value!) : undefined
  const local = url?.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname)
  if (!url || (url.protocol !== 'https:' && !local) || url.pathname !== '/' || url.search || url.hash || url.username || url.password) {
    throw new Error(`${name} must be the S3 endpoint alone, like https://<account id>.r2.cloudflarestorage.com`)
  }
  if (url.hostname.startsWith(`${LIVE_PHOTO_BUCKET}.`)) throw new Error(`${name} must not name a bucket.`)
  return url.origin
}

export interface Store {
  fetch: SignedFetch
  address: BucketAddress
}

export interface RestoreReport {
  files: number
  bytes: number
  /** Already in the target with the same size. */
  present: number
  /** In the target with another size: left as they are. */
  different: number
  toCopy: number
  copied: number
}

export async function restorePhotos(source: Store, target: Store, options: RestoreOptions): Promise<RestoreReport> {
  const prefix = `photos/${options.month}/`
  const files = await listFolder(source.fetch, source.address, prefix)
  if (files.length === 0) throw new Error(`${prefix} is empty: nothing to restore.`)
  const held = new Map((await listFolder(target.fetch, target.address, '')).map(file => [file.key, file.size]))
  const missing = files.filter(file => !held.has(file.key))
  const report: RestoreReport = {
    files: files.length,
    bytes: files.reduce((sum, file) => sum + file.size, 0),
    present: files.filter(file => held.get(file.key) === file.size).length,
    different: files.filter(file => held.has(file.key) && held.get(file.key) !== file.size).length,
    toCopy: missing.length,
    copied: 0,
  }
  if (!options.apply || missing.length === 0) return report

  await inParallel(missing, async (file) => {
    const response = await request(source.fetch, objectUrl(source.address, prefix + file.key), { method: 'GET' }, 'PHOTO_COPY_READ_FAILED')
    if (!response.ok) {
      discardBody(response)
      throw new BackupError('PHOTO_COPY_READ_FAILED', response.status)
    }
    let body: Uint8Array<ArrayBuffer>
    try {
      body = new Uint8Array(await response.arrayBuffer())
    }
    catch {
      throw new BackupError('PHOTO_COPY_READ_FAILED')
    }
    if (body.byteLength !== file.size) throw new BackupError('PHOTO_COPY_READ_FAILED')
    if (await storeCopy(target.fetch, target.address, file.key, body, photoType(file.key)) === 'stored') report.copied += 1
  })
  const after = new Map((await listFolder(target.fetch, target.address, '')).map(file => [file.key, file.size]))
  if (missing.some(file => after.get(file.key) !== file.size)) throw new BackupError('PHOTO_SIZE_MISMATCH')
  return report
}

export function restoreText(report: RestoreReport, options: RestoreOptions): string {
  return [
    `photos/${options.month}: ${report.files} photo files (${formatSize(report.bytes)})`,
    `Already in ${options.target}: ${report.present}`,
    ...(report.different > 0 ? [`In ${options.target} with ANOTHER size, left as they are: ${report.different}`] : []),
    options.apply ? `Copied now: ${report.copied}` : `Would copy: ${report.toCopy}. Nothing was written; add --apply to copy.`,
  ].join('\n')
}
