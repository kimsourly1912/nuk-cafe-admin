import { Encrypter } from 'age-encryption'
import { BackupError, backupFailureReason, PermanentError } from './backup-errors'
import type { BackupFailureCode } from './backup-errors'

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
  /** A production API token that may export D1 (D1 Read, or D1 Edit if the export refuses Read). */
  D1_EXPORT_TOKEN?: string
  /** The backup bucket's R2 S3 endpoint, `https://<account id>.r2.cloudflarestorage.com`. */
  BACKUP_R2_ENDPOINT?: string
  BACKUP_R2_BUCKET: string
  /** The backup bucket's R2 API token (Object Read & Write on that bucket only). */
  BACKUP_R2_ACCESS_KEY_ID?: string
  BACKUP_R2_SECRET_ACCESS_KEY?: string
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

/** The names of the settings that are missing (never their values). */
export function missingSettings(env: BackupEnv): string[] {
  return REQUIRED.filter(name => !env[name]?.trim())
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
const PERMANENT_STATUSES = new Set([400, 401, 403, 404])

/** A request signed for the backup bucket's R2 (aws4fetch's AwsClient.fetch in the Worker). */
export type SignedFetch = (url: string, init: RequestInit) => Promise<Response>

/** Fetch exceptions can contain request URLs, including signed download URLs and bot tokens. */
async function request(fetchFn: SignedFetch, url: string, init: RequestInit, failure: BackupFailureCode): Promise<Response> {
  try {
    return await fetchFn(url, { ...init, signal: AbortSignal.timeout(TIMEOUT_MS) })
  }
  catch {
    throw new BackupError(failure)
  }
}

function discardBody(response: Response) {
  void response.body?.cancel().catch(() => {})
}

/** Cambodia's clock (UTC+7, no daylight saving): the date and its parts. */
export function cambodiaDate(ms: number) {
  const local = new Date(ms + 7 * 3_600_000)
  return {
    date: local.toISOString().slice(0, 10),
    month: local.toISOString().slice(0, 7),
    day: local.getUTCDate(),
    weekday: local.getUTCDay() === 0 ? 7 : local.getUTCDay(),
    label: `${local.toISOString().slice(0, 16).replace('T', ' ')} Cambodia time`,
  }
}

/**
 * Where a run's copy goes: `daily/` every night, and `monthly/` too on the 1st (Cambodia's date),
 * so the bucket's rules can keep 30 nights and 12 months apart. From the run's own start time, so a
 * retry after midnight still writes the night it belongs to.
 */
export function backupKeys(startedAt: number): string[] {
  const { date, month, day } = cambodiaDate(startedAt)
  const keys = [`daily/angder-${date}.sql.age`]
  if (day === 1) keys.push(`monthly/angder-${month}.sql.age`)
  return keys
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

async function controlText(response: Response, failure: BackupFailureCode): Promise<string> {
  if (!response.body) return ''
  const invalid = () => new BackupError(failure, response.status)
  if (Number(response.headers.get('content-length')) > MAX_CONTROL_BYTES) {
    discardBody(response)
    throw invalid()
  }
  try {
    const bytes = await readAtMost(response.body, MAX_CONTROL_BYTES, invalid)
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

/**
 * Stores one copy, never replacing one: `If-None-Match: *` refuses an existing key, and the
 * bucket's lock refuses to overwrite a kept one (HTTP 409). Either way that night's copy is
 * already there, so a retried or repeated run answers `exists` instead of failing.
 */
export async function storeCopy(signedFetch: SignedFetch, env: BackupEnv, key: string, body: Uint8Array<ArrayBuffer>): Promise<'stored' | 'exists'> {
  const url = `${env.BACKUP_R2_ENDPOINT!.replace(/\/+$/, '')}/${env.BACKUP_R2_BUCKET}/${key}`
  const response = await request(signedFetch, url, {
    method: 'PUT',
    headers: { 'content-type': 'application/octet-stream', 'if-none-match': '*' },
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

/** A short size: `12.3 KB`, `4.5 MB`. */
export function formatSize(bytes: number): string {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / 1024 / 1024).toFixed(1)} MB`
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

export function successText(backup: StoredBackup, weekly: boolean): string {
  return [
    weekly ? '🟢 Angder backups are running' : '🟢 Angder backup stored',
    ...backup.keys.map((key, i) => `${key}: ${backup.results[i] === 'stored' ? 'stored' : 'already there'} (${formatSize(backup.bytes)})`),
    weekly ? 'This message comes every Monday; a missing one means the backup has stopped.' : 'Encrypted for the owner\'s key, kept in the backup bucket.',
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
