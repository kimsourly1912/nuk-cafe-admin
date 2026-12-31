import { Encrypter } from 'age-encryption'
// With `.ts`, here and in photos.ts: the restore script runs these files in Node directly.
import { BackupError, backupFailureReason, PermanentError } from './backup-errors.ts'
import type { BackupFailureCode } from './backup-errors.ts'
import { cambodiaDate } from './backup-keys.ts'
import type { LivePhotos, PhotoFolder } from './photos.ts'

/**
 * The nightly backup (D225): production's D1 database exported as SQL, encrypted with age for the
 * owner's public key (this Worker can't read a backup), and stored in an R2 bucket reached through
 * its S3 address: in the production account for now, a separate account later (the owner's choice,
 * D225 follow-up), with only the endpoint and key changing. That bucket's lock rules keep each copy
 * for its full period: no key, not even this Worker's own, can delete or overwrite one early. Each step's work lives here with `fetch`
 * passed in; `index.ts` runs them as Workflow steps.
 */

export interface BackupEnv {
  /** Production's account and its D1 database. */
  D1_ACCOUNT_ID?: string
  D1_DATABASE_ID: string
  /** A production API token that may export D1 (D1 Edit: the export refuses D1 Read). */
  D1_EXPORT_TOKEN?: string
  /** The backup bucket's R2 S3 endpoint, `https://<account id>.r2.cloudflarestorage.com`. */
  BACKUP_R2_ENDPOINT?: string
  BACKUP_R2_BUCKET: string
  /** The backup bucket's R2 API token (Object Read & Write on that bucket only). */
  BACKUP_R2_ACCESS_KEY_ID?: string
  BACKUP_R2_SECRET_ACCESS_KEY?: string
  /** Production's photo bucket (D330): the code can only list and read it. */
  PHOTOS: LivePhotos
  /** The owner's age public keys (`age1…`), separated by spaces or commas. */
  BACKUP_AGE_RECIPIENTS?: string
  /** The Angder Ops chat (D223), for failures and the weekly "still running". */
  OPS_TELEGRAM_BOT_TOKEN?: string
  OPS_TELEGRAM_CHAT_ID?: string
  /** Cloudflare's and Telegram's APIs; only the local end-to-end check points them elsewhere. */
  CLOUDFLARE_API_URL?: string
  TELEGRAM_API_URL?: string
}

/** What a run needs; `index.ts` refuses to start without all of them. */
const REQUIRED = [
  'D1_ACCOUNT_ID',
  'D1_EXPORT_TOKEN',
  'BACKUP_R2_ENDPOINT',
  'BACKUP_R2_ACCESS_KEY_ID',
  'BACKUP_R2_SECRET_ACCESS_KEY',
  'BACKUP_AGE_RECIPIENTS',
  'OPS_TELEGRAM_BOT_TOKEN',
  'OPS_TELEGRAM_CHAT_ID',
] as const satisfies readonly (keyof BackupEnv)[]

/** What the photo part needs of them (D330): it also runs when only the database's settings are missing. */
const REQUIRED_FOR_PHOTOS = [
  'BACKUP_R2_ENDPOINT',
  'BACKUP_R2_ACCESS_KEY_ID',
  'BACKUP_R2_SECRET_ACCESS_KEY',
] as const satisfies readonly (typeof REQUIRED)[number][]

/** The names of the settings that are missing (never their values). */
export function missingSettings(env: BackupEnv, part: 'database' | 'photos' = 'database'): string[] {
  return (part === 'photos' ? REQUIRED_FOR_PHOTOS : REQUIRED).filter(name => !env[name]?.trim())
}

/**
 * The largest dump this Worker backs up. The dump and its encrypted copy are held in memory (R2's
 * upload needs the length first). This caps input size, not total peak allocation: chunk assembly
 * and encryption also need memory, so headroom near the cap is not established. A larger dump
 * fails loudly; then switch to a streamed upload (D225).
 */
export const MAX_DUMP_BYTES = 40 * 1024 * 1024
/** How long one call to Cloudflare, the dump download or Telegram may take. */
const TIMEOUT_MS = 60_000
// Only export metadata and the R2 lock response need their body decoded.
const MAX_CONTROL_BYTES = 16 * 1024

/** Responses that indicate a D1 or R2 setup problem (D227). */
export const PERMANENT_STATUSES = new Set([400, 401, 403, 404])

/** A request signed for the backup bucket's R2 (aws4fetch's AwsClient.fetch in the Worker). */
export type SignedFetch = (url: string, init: RequestInit) => Promise<Response>

/** Fetch exceptions can contain request URLs, including signed download URLs and bot tokens. */
export async function request(fetchFn: SignedFetch, url: string, init: RequestInit, failure: BackupFailureCode): Promise<Response> {
  try {
    return await fetchFn(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) })
  }
  catch {
    throw new BackupError(failure)
  }
}

export function discardBody(response: Response) {
  void response.body?.cancel().catch(() => {})
}

interface ExportTask {
  at_bookmark?: string
  status?: string
  success?: boolean
  result?: { signed_url?: string }
  error?: string
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** One call to D1's export endpoint; validate the external JSON before using it. */
async function callExport(fetchFn: typeof fetch, env: BackupEnv, body: Record<string, unknown>): Promise<ExportTask> {
  const api = env.CLOUDFLARE_API_URL ?? 'https://api.cloudflare.com/client/v4'
  const response = await request(fetchFn, `${api}/accounts/${env.D1_ACCOUNT_ID}/d1/database/${env.D1_DATABASE_ID}/export`, {
    method: 'POST',
    headers: { 'authorization': `Bearer ${env.D1_EXPORT_TOKEN}`, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  }, 'D1_EXPORT_REQUEST_FAILED')
  if (!response.ok) {
    discardBody(response)
    if (PERMANENT_STATUSES.has(response.status)) throw new PermanentError('D1_EXPORT_REFUSED', response.status)
    throw new BackupError('D1_EXPORT_REQUEST_FAILED', response.status)
  }
  const text = await controlText(response, 'D1_EXPORT_RESPONSE_INVALID')
  let answer: unknown
  try {
    answer = JSON.parse(text)
  }
  catch {
    answer = undefined
  }
  if (!isRecord(answer) || answer.success !== true || !isRecord(answer.result)) {
    throw new BackupError('D1_EXPORT_RESPONSE_INVALID', response.status)
  }
  const result = answer.result
  if ((typeof result.error === 'string' && result.error) || result.success === false) throw new BackupError('D1_EXPORT_TASK_FAILED')
  if ((result.success !== undefined && result.success !== true)
    || (result.status !== undefined && typeof result.status !== 'string')
    || (result.at_bookmark !== undefined && typeof result.at_bookmark !== 'string')
    || (result.error !== undefined && typeof result.error !== 'string')
    || (result.result !== undefined && !isRecord(result.result))
    || (isRecord(result.result) && result.result.signed_url !== undefined && typeof result.result.signed_url !== 'string')) {
    throw new BackupError('D1_EXPORT_RESPONSE_INVALID')
  }
  return result as ExportTask
}

/** How often the export is asked again while D1 writes it. */
const EXPORT_POLL_MS = 1_000
/** The longest one export may take before the step gives up and its retry starts a new one. */
const EXPORT_MAX_MS = 5 * 60_000

export interface ExportOptions {
  /** Waits between two questions; a stand-in in tests. */
  wait?: (ms: number) => Promise<void>
  now?: () => number
}

/**
 * Match the D1 export API schema and Wrangler: every request specifies output_format: polling;
 * active responses give the export bookmark, and completion nests result.signed_url.
 * Keep polling in one Workflow step; interruption or failure retries with a fresh export.
 */
export async function exportDump(fetchFn: typeof fetch, env: BackupEnv, options: ExportOptions = {}): Promise<string> {
  const wait = options.wait ?? (ms => new Promise<void>(resolve => setTimeout(resolve, ms)))
  const now = options.now ?? Date.now
  const deadline = now() + EXPORT_MAX_MS
  let result = await callExport(fetchFn, env, { output_format: 'polling' })
  for (;;) {
    if (result.status === 'complete') {
      if (result.result?.signed_url?.trim()) return result.result.signed_url
      throw new BackupError('D1_EXPORT_RESPONSE_INVALID')
    }
    if (result.status === 'error') throw new BackupError('D1_EXPORT_TASK_FAILED')
    if (result.status !== 'active') throw new BackupError('D1_EXPORT_RESPONSE_INVALID')
    if (!result.at_bookmark?.trim()) throw new BackupError('D1_EXPORT_RESPONSE_INVALID')
    if (now() >= deadline) throw new BackupError('D1_EXPORT_TIMEOUT')
    await wait(EXPORT_POLL_MS)
    if (now() >= deadline) throw new BackupError('D1_EXPORT_TIMEOUT')
    result = await callExport(fetchFn, env, { output_format: 'polling', current_bookmark: result.at_bookmark })
  }
}

/** Reads a stream to its end and stops at the first chunk over the byte limit. */
async function readAtMost(body: ReadableStream<Uint8Array>, max: number, tooLarge: () => BackupError): Promise<Uint8Array> {
  const reader = body.getReader()
  const chunks: Uint8Array[] = []
  let size = 0
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > max) {
        void reader.cancel().catch(() => {})
        throw tooLarge()
      }
      chunks.push(value)
    }
  }
  finally { reader.releaseLock() }
  const bytes = new Uint8Array(size)
  let offset = 0
  for (const chunk of chunks) {
    bytes.set(chunk, offset)
    offset += chunk.byteLength
  }
  return bytes
}

export async function controlText(response: Response, failure: BackupFailureCode, max = MAX_CONTROL_BYTES): Promise<string> {
  if (!response.body) return ''
  const invalid = () => new BackupError(failure, response.status)
  if (Number(response.headers.get('content-length')) > max) {
    discardBody(response)
    throw invalid()
  }
  try {
    const bytes = await readAtMost(response.body, max, invalid)
    return new TextDecoder().decode(bytes)
  }
  catch {
    throw invalid()
  }
}

/** The SQL dump from its download address. An empty dump is an error: production always has tables. */
export async function downloadDump(fetchFn: typeof fetch, url: string): Promise<Uint8Array> {
  const response = await request(fetchFn, url, {}, 'DUMP_DOWNLOAD_FAILED')
  if (!response.ok || !response.body) {
    discardBody(response)
    throw new BackupError('DUMP_DOWNLOAD_FAILED', response.status)
  }
  const tooBig = () => new PermanentError('DUMP_TOO_LARGE')
  if (Number(response.headers.get('content-length')) > MAX_DUMP_BYTES) {
    discardBody(response)
    throw tooBig()
  }
  let dump: Uint8Array
  try {
    dump = await readAtMost(response.body, MAX_DUMP_BYTES, tooBig)
  }
  catch (error) {
    if (error instanceof PermanentError) throw error
    throw new BackupError('DUMP_DOWNLOAD_FAILED')
  }
  if (dump.byteLength === 0) throw new BackupError('DUMP_EMPTY')
  return dump
}

/** The dump encrypted with age for every listed public key; only their private keys can read it. */
export async function encryptDump(dump: Uint8Array, recipients: string): Promise<Uint8Array<ArrayBuffer>> {
  const keys = recipients.split(/[\s,]+/).filter(Boolean)
  if (keys.length === 0) throw new PermanentError('AGE_RECIPIENT_INVALID')
  const encrypter = new Encrypter()
  for (const key of keys) {
    try {
      encrypter.addRecipient(key)
    }
    catch {
      throw new PermanentError('AGE_RECIPIENT_INVALID')
    }
  }
  let encrypted: Uint8Array
  try {
    encrypted = await encrypter.encrypt(dump)
  }
  catch {
    throw new BackupError('ENCRYPTION_FAILED')
  }
  // A request body must sit on a plain ArrayBuffer; age's output does, so this is a view, not a copy.
  return encrypted.buffer instanceof ArrayBuffer ? new Uint8Array(encrypted.buffer, encrypted.byteOffset, encrypted.byteLength) : encrypted.slice()
}

/** A bucket's S3 address. */
export type BucketAddress = Pick<BackupEnv, 'BACKUP_R2_ENDPOINT' | 'BACKUP_R2_BUCKET'>

export function bucketUrl(bucket: BucketAddress): string {
  return `${bucket.BACKUP_R2_ENDPOINT!.replace(/\/+$/, '')}/${bucket.BACKUP_R2_BUCKET}`
}

export function objectUrl(bucket: BucketAddress, key: string): string {
  return `${bucketUrl(bucket)}/${key.split('/').map(encodeURIComponent).join('/')}`
}

/**
 * Stores one copy, never replacing one: `If-None-Match: *` refuses an existing key, and the
 * bucket's lock refuses to overwrite a kept one (HTTP 409). Either way that night's copy is
 * already there, so a retried or repeated run answers `exists` instead of failing.
 */
export async function storeCopy(signedFetch: SignedFetch, bucket: BucketAddress, key: string, body: Uint8Array<ArrayBuffer>, contentType = 'application/octet-stream'): Promise<'stored' | 'exists'> {
  const response = await request(signedFetch, objectUrl(bucket, key), {
    method: 'PUT',
    headers: { 'content-type': contentType, 'if-none-match': '*' },
    body,
  }, 'R2_UPLOAD_FAILED')
  if (response.status === 409) {
    const xml = await controlText(response, 'R2_UPLOAD_FAILED')
    const code = /<Code>\s*([A-Za-z]+)\s*<\/Code>/.exec(xml)?.[1]
    if (code === 'ObjectLockedByBucketPolicy') return 'exists'
    throw new BackupError('R2_UPLOAD_FAILED', response.status)
  }
  discardBody(response)
  if (response.ok) return 'stored'
  if (response.status === 412) return 'exists'
  if (PERMANENT_STATUSES.has(response.status)) throw new PermanentError('R2_UPLOAD_REFUSED', response.status)
  throw new BackupError('R2_UPLOAD_FAILED', response.status)
}

/** A short size: `12.3 KB`, `4.5 MB`, `6.7 GB`. */
export function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`
  return `${(bytes / 1024 / 1024 / 1024).toFixed(1)} GB`
}

export interface StoredBackup {
  keys: string[]
  /** The encrypted copy's size. */
  bytes: number
  /** Whether each key was written now or was already there. */
  results: ('stored' | 'exists')[]
}

const RUNBOOK = 'What to do: docs/server/operations.md → Backups and restore.'

export function failureText(error: unknown, at: number): string {
  return [
    '🔴 Angder backup FAILED',
    `Tonight's copy of the production database wasn't stored (${cambodiaDate(at).label}).`,
    `Reason: ${backupFailureReason(error)}`,
    'Earlier copies are untouched. The next run is tomorrow night; to try again now, run the Deploy backup workflow.',
    RUNBOOK,
  ].join('\n')
}

/** The photos' own failure (D330): it says nothing about the database, which has its own messages. */
export function photoFailureText(error: unknown, at: number): string {
  return [
    '🔴 PHOTO BACKUP FAILED',
    `Tonight's copy of the menu photos isn't complete (${cambodiaDate(at).label}).`,
    `Reason: ${backupFailureReason(error, 'PHOTO_UNEXPECTED')}`,
    'Photos already copied stay. The next run copies what is missing; to try again now, run the Deploy backup workflow.',
    RUNBOOK,
  ].join('\n')
}

/** `photos` is `null` when the photo part failed: its own message says why. */
export function successText(backup: StoredBackup, photos: PhotoFolder | null, weekly: boolean): string {
  return [
    weekly ? '🟢 Angder backups are running' : '🟢 Angder backup stored',
    ...backup.keys.map((key, i) => `${key}: ${backup.results[i] === 'stored' ? 'stored' : 'already there'} (${formatSize(backup.bytes)})`),
    photos ? `${photos.folder}: ${photos.files} photo files (${formatSize(photos.bytes)})` : 'Photos: not complete, see PHOTO BACKUP FAILED.',
    weekly ? 'This message comes every Monday; a missing one means the backup has stopped.' : 'The database copy is encrypted for the owner\'s key.',
  ].join('\n')
}

/** Sends one message to the ops chat; throws when Telegram doesn't take it (the Workflow retries). */
export async function sendOps(fetchFn: typeof fetch, env: BackupEnv, text: string): Promise<void> {
  const api = env.TELEGRAM_API_URL ?? 'https://api.telegram.org'
  const response = await request(fetchFn, `${api}/bot${env.OPS_TELEGRAM_BOT_TOKEN}/sendMessage`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ chat_id: env.OPS_TELEGRAM_CHAT_ID, text, disable_web_page_preview: true }),
  }, 'TELEGRAM_NOTIFICATION_FAILED')
  discardBody(response)
  if (!response.ok) throw new BackupError('TELEGRAM_NOTIFICATION_FAILED', response.status)
}
