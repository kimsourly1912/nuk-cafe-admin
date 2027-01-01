import { WorkflowEntrypoint } from 'cloudflare:workers'
import type { WorkflowEvent, WorkflowStep } from 'cloudflare:workers'
import { NonRetryableError } from 'cloudflare:workflows'
import { AwsClient } from 'aws4fetch'
import { downloadDump, encryptDump, exportDump, failureText, missingSettings, photoFailureText, sendOps, storeCopy, successText } from './backup'
import type { BackupEnv, SignedFetch, StoredBackup } from './backup'
import { BackupError, backupFailureReason, PermanentError } from './backup-errors'
import type { BackupFailureCode } from './backup-errors'
import { backupKeys, cambodiaDate } from './backup-keys'
import { copyPhotoBatch, photoFolder } from './photos'
import type { PhotoBatch, PhotoFolder } from './photos'

/**
 * The backup Worker (D225), deployed separately from the app as `angder-backup`. Its Workflow runs
 * every night at 03:17 Cambodia time (cafes are closed) from the binding's schedule, so nothing
 * depends on GitHub. Each step retries on its own, except on a failure no retry can fix (a
 * `PermanentError`, D227: a refused token or key, a missing bucket), which ends it at once; either way
 * the ops chat is told and the run ends failed (Workers & Pages → Workflows → angder-backup). A run started with
 * `{"report": true}` (the deploy workflow's test run) also says when it succeeds; scheduled runs
 * only do on Mondays. No public address: its own answers 404.
 *
 * Two parts, the database and then the menu photos (D330). Neither needs the other: the photos are
 * copied when the database failed, and the database's copy is stored, and a failure of it told, before
 * the photos start. The run ends failed if either did.
 */

interface Params {
  report?: boolean
}

/**
 * A step's work; a `PermanentError` becomes the Workflow's `NonRetryableError`, which skips the
 * step's remaining retries (D227). Its message reaches the ops chat through the
 * `workflows_preserve_non_retryable_error_message` flag in wrangler.jsonc.
 */
async function failFastOnPermanent<T>(work: () => Promise<T>, unknown: BackupFailureCode = 'BACKUP_UNEXPECTED'): Promise<T> {
  try {
    return await work()
  }
  catch (error) {
    // No name argument: the engine recognises the error by its name, `NonRetryableError`.
    if (error instanceof PermanentError) throw new NonRetryableError(error.message)
    if (error instanceof BackupError) throw error
    throw new BackupError(unknown)
  }
}

type Outcome<T> = { ok: true, value: T } | { ok: false, reason: string }

export class BackupWorkflow extends WorkflowEntrypoint<BackupEnv, Params> {
  async run(event: WorkflowEvent<Params>, step: WorkflowStep): Promise<StoredBackup & { photos: PhotoFolder }> {
    const env = this.env
    // The one date of the run: file names, photo folder, messages and the Monday check. A scheduled
    // run's `timestamp` can be earlier than its schedule (seen 2026-12-31: a day's copy was missed).
    // A run started by hand has no `schedule`.
    const startedAt = event.schedule?.scheduledTime ?? event.timestamp.getTime()
    const database = await this.backUpDatabase(step, startedAt)
    const photos = await this.backUpPhotos(step, startedAt)

    // The copy is stored, so a message Telegram won't take must not read as a failed backup. It
    // must not hold back the photos' message either: the run fails with it at the end.
    let unsent: unknown
    const weekly = cambodiaDate(startedAt).weekday === 1
    if (database.ok && (event.payload?.report || weekly)) {
      const text = successText(database.value, photos.ok ? photos.value : null, weekly && !event.payload?.report)
      try {
        await step.do('tell the ops chat it worked', { retries: { limit: 5, delay: '1 minute', backoff: 'exponential' } }, () => sendOps(fetch, env, text))
      }
      catch (error) {
        unsent = error
      }
    }
    if (!photos.ok) await this.tellFailure(step, 'tell the ops chat the photos failed', photoFailureText(photos.reason, startedAt))

    // Only the fixed reasons: the original errors may contain provider data.
    if (!database.ok) throw new Error(backupFailureReason(database.reason))
    if (!photos.ok) throw new Error(backupFailureReason(photos.reason, 'PHOTO_UNEXPECTED'))
    if (unsent) throw unsent
    return { ...database.value, photos: photos.value }
  }

  private async backUpDatabase(step: WorkflowStep, startedAt: number): Promise<Outcome<StoredBackup>> {
    const env = this.env
    const missing = missingSettings(env)
    try {
      if (missing.length > 0) throw new BackupError('SETTINGS_MISSING')

      // One step from the export to the upload: D1 keeps an export only while it's asked about
      // (D228), and the dump never leaves memory unencrypted; a step can't hand a dump to the next
      // one (its result is kept, and limited to 1 MiB). A retry starts a new export and keeps
      // whatever copy was already stored.
      const backup = await step.do('export, encrypt and store', { retries: { limit: 10, delay: '30 seconds', backoff: 'exponential' }, timeout: '10 minutes' }, () => failFastOnPermanent(async () => {
        const url = await exportDump(fetch, env)
        const encrypted = await encryptDump(await downloadDump(fetch, url), env.BACKUP_AGE_RECIPIENTS!)
        const signedFetch = this.bucketFetch()
        const keys = backupKeys(startedAt)
        const results: StoredBackup['results'] = []
        for (const key of keys) results.push(await storeCopy(signedFetch, env, key, encrypted))
        return { keys, bytes: encrypted.byteLength, results }
      }))
      console.log('Backup: stored', backup)
      return { ok: true, value: backup }
    }
    catch (error) {
      console.error('Backup: failed', { reason: backupFailureReason(error), ...(missing.length > 0 && { missing }) })
      await this.tellFailure(step, 'tell the ops chat it failed', failureText(error, startedAt))
      return { ok: false, reason: errorText(error) }
    }
  }

  /**
   * One step per batch, each starting where the last one ended, so a crash or a retry repeats one
   * batch at most. Few and short retries, because the success message waits for this part, and the
   * next night copies whatever this one couldn't.
   */
  private async backUpPhotos(step: WorkflowStep, startedAt: number): Promise<Outcome<PhotoFolder>> {
    const env = this.env
    const missing = missingSettings(env, 'photos')
    const folder = photoFolder(startedAt)
    try {
      if (missing.length > 0) throw new BackupError('SETTINGS_MISSING')
      const signedFetch = this.bucketFetch()
      const total: PhotoFolder = { folder, files: 0, bytes: 0 }
      let problem: PhotoBatch['problem'] = null
      let after: string | null = null
      let number = 0
      do {
        number += 1
        const from: string | null = after
        const batch: PhotoBatch = await step.do(`copy photos, batch ${number}`, { retries: { limit: 3, delay: '10 seconds', backoff: 'exponential' }, timeout: '5 minutes' }, () => failFastOnPermanent(() => copyPhotoBatch(env.PHOTOS, signedFetch, env, folder, from), 'PHOTO_UNEXPECTED'))
        total.files += batch.files
        total.bytes += batch.bytes
        problem ??= batch.problem
        after = batch.next
      } while (after !== null)
      if (problem) throw new BackupError(problem)
      console.log('Photo backup: stored', total)
      return { ok: true, value: total }
    }
    catch (error) {
      console.error('Photo backup: failed', { reason: backupFailureReason(error, 'PHOTO_UNEXPECTED'), ...(missing.length > 0 && { missing }) })
      return { ok: false, reason: errorText(error) }
    }
  }

  /** Requests signed for the backup bucket. */
  private bucketFetch(): SignedFetch {
    const r2 = new AwsClient({ accessKeyId: this.env.BACKUP_R2_ACCESS_KEY_ID!, secretAccessKey: this.env.BACKUP_R2_SECRET_ACCESS_KEY!, service: 's3', region: 'auto' })
    return (url, init) => r2.fetch(url, init)
  }

  /** The failure stands whether or not Telegram takes the message. */
  private async tellFailure(step: WorkflowStep, name: string, text: string): Promise<void> {
    if (!this.env.OPS_TELEGRAM_BOT_TOKEN || !this.env.OPS_TELEGRAM_CHAT_ID) return
    try {
      await step.do(name, { retries: { limit: 5, delay: '1 minute', backoff: 'exponential' } }, () => sendOps(fetch, this.env, text))
    }
    catch (error) {
      console.error('Backup: failure notification unavailable', { reason: backupFailureReason(error) })
    }
  }
}

/** What `backupFailureReason` decodes; it drops anything that isn't one of the fixed codes. */
function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export default {
  fetch: (): Response => new Response('Not found', { status: 404 }),
}
