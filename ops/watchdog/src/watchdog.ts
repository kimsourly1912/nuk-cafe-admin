import { backupKeys, dailyKey } from '../../backup/src/backup-keys'

/**
 * The watchdog (D224): once a minute, is production healthy? It tells the ops Telegram chat once
 * when production goes down (two failed checks in a row, so a blip says nothing) and once when it
 * recovers. It also says when a new version starts and sends a weekly "still watching" message,
 * so silence never hides a dead watchdog. A message that doesn't go through is sent again on the
 * next check: the state only moves on once the chat has been told. It also says once when the
 * database passes 6 GB and once at 8 GB (D322): it stops taking orders at 10 GB.
 * Every morning it looks whether last night's backup is in the bucket (D329): the backup tells the
 * chat when it fails, but not when it never starts. From the 1st of a month it looks for that month's
 * copy too, on its own: one can be there without the other.
 */

/** What `/api/health` says of the database's size, smallest first; nothing below 6 GB. */
const DATABASE_LEVELS = ['ok', 'over-6-gb', 'over-8-gb'] as const
type DatabaseLevel = typeof DATABASE_LEVELS[number]
const DATABASE_SIZES = { 'over-6-gb': '6 GB', 'over-8-gb': '8 GB' }

/** What the chat knows about one kind of copy. A period is a Cambodia date (nightly) or month (monthly). */
export interface CopyWatch {
  /** The period whose copy needs no more looking: it is there, or the chat was told it is missing. */
  settledOn: string | null
  /** The chat was told about a copy (missing, or impossible to check) and none was seen since. */
  open: boolean
  /** Looks at the bucket that failed in a row. */
  lookFailures: number
  /** The period the chat was last told the bucket can't be checked. */
  uncheckedOn: string | null
}

export interface WatchState {
  status: 'up' | 'down'
  /** Failed checks in a row. */
  failures: number
  /** When the first of those failures happened (ms since the epoch). */
  failingSince: number | null
  /** Failed checks since the last weekly message. */
  failedThisWeek: number
  /** Cambodia date (YYYY-MM-DD) of the last weekly message. */
  weeklySentOn: string | null
  /** The Worker version that last said it started. */
  version: string | null
  /** The largest database size told since the last weekly message, or the one that message named. */
  databaseTold: DatabaseLevel
  /** Cambodia date whose backup needs no more looking: it is there, or the chat was told it is missing. */
  backupSettledOn: string | null
  /** The chat was told about a backup (missing, or impossible to check) and no copy was seen since. */
  backupOpen: boolean
  /** Looks at the bucket that failed in a row. */
  backupLookFailures: number
  /** Cambodia date the chat was last told the bucket can't be checked. */
  backupUncheckedOn: string | null
  /** The same for the month's copy. */
  monthlyBackup: CopyWatch
}

export const INITIAL_STATE: WatchState = {
  status: 'up',
  failures: 0,
  failingSince: null,
  failedThisWeek: 0,
  weeklySentOn: null,
  version: null,
  databaseTold: 'ok',
  backupSettledOn: null,
  backupOpen: false,
  backupLookFailures: 0,
  backupUncheckedOn: null,
  monthlyBackup: { settledOn: null, open: false, lookFailures: 0, uncheckedOn: null },
}

/** All the watchdog uses of the backup bucket: what a file is, never its content, and no way to change one. */
export interface BackupBucket {
  head: (key: string) => Promise<{ size: number } | null>
}

export interface WatchEnv {
  /** The page that answers `{"status":"ok"}` while production works. */
  HEALTH_URL: string
  /** Worker secrets: the ops bot's token and the Angder Ops group's chat id. */
  OPS_TELEGRAM_BOT_TOKEN?: string
  OPS_TELEGRAM_CHAT_ID?: string
  /** Telegram's API; only the local end-to-end check points it elsewhere. */
  TELEGRAM_API_URL?: string
  /** The backup bucket (`angder-backups`). */
  BACKUPS: BackupBucket
}

export interface CheckOptions {
  state: WatchState
  env: WatchEnv
  /** This check's time (ms since the epoch). */
  now: number
  /** The running Worker version's id. */
  version: string
  fetch: typeof fetch
}

/** Failed checks in a row before DOWN: one failure is a blip. */
export const FAILURES_BEFORE_ALERT = 2
/** How long a health check or a Telegram message may take. */
const TIMEOUT_MS = 10_000
/** The health answer is a few bytes; anything longer is not an answer. */
const HEALTH_MAX_LENGTH = 4096
/**
 * When last night's backup (03:17 Cambodia time) must be there. By then all but the last of its own
 * retries are over.
 */
const BACKUP_DUE_HOUR = 9
/** Failed looks at the bucket in a row, a minute apart, before saying it can't be checked. */
export const BACKUP_LOOKS_BEFORE_ALERT = 5
const RUNBOOK = 'What to do: docs/server/operations.md → When an alert arrives.'
const BACKUP_RUNBOOK = 'What to do: docs/server/operations.md → When the watchdog says BACKUP.'

/** Cambodia's clock (UTC+7, no daylight saving): the date and its parts, the weekday (1 = Monday) and the hour. */
export function cambodiaTime(ms: number) {
  const local = new Date(ms + 7 * 3_600_000)
  return {
    date: local.toISOString().slice(0, 10),
    month: local.toISOString().slice(0, 7),
    day: local.getUTCDate(),
    label: `${local.toISOString().slice(0, 16).replace('T', ' ')} Cambodia time`,
    weekday: local.getUTCDay() === 0 ? 7 : local.getUTCDay(),
    hour: local.getUTCHours(),
  }
}

export interface Health {
  /** Why production is unhealthy, or `null` when `/api/health` answers 200 with `{"status":"ok"}`. */
  problem: string | null
  /** The database's size, once a healthy answer said it. */
  database: DatabaseLevel | null
}

export async function checkHealth(fetchFn: typeof fetch, url: string): Promise<Health> {
  const unhealthy = (problem: string): Health => ({ problem, database: null })
  try {
    const response = await fetchFn(url, { headers: { 'user-agent': 'angder-watchdog' }, redirect: 'manual', signal: AbortSignal.timeout(TIMEOUT_MS) })
    if (response.status !== 200) {
      await response.body?.cancel()
      return unhealthy(`it answered HTTP ${response.status}`)
    }
    const text = await response.text()
    if (text.length > HEALTH_MAX_LENGTH) return unhealthy('its answer was not a health answer')
    const answer = JSON.parse(text) as { status?: unknown, database?: unknown }
    if (answer.status !== 'ok') return unhealthy('it reported a problem')
    return { problem: null, database: DATABASE_LEVELS.find(level => level === answer.database) ?? 'ok' }
  }
  catch (error) {
    return unhealthy(error instanceof Error && error.name === 'TimeoutError' ? 'it did not answer within 10 seconds' : 'it could not be reached')
  }
}

type BackupLook = 'found' | 'missing' | 'failed'

/** Whether a file is in the bucket and not empty. An error or no answer in time is `failed`, never `missing`. */
export async function lookForBackup(bucket: BackupBucket, key: string): Promise<BackupLook> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const timeout = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new Error('timed out')), TIMEOUT_MS)
  })
  try {
    const file = await Promise.race([bucket.head(key), timeout])
    return file && file.size > 0 ? 'found' : 'missing'
  }
  catch {
    return 'failed'
  }
  finally {
    clearTimeout(timer)
  }
}

/** What one check did, logged as one line by the Worker. Never holds the token or the chat id. */
export interface CheckReport {
  /** Both Telegram secrets reached the Worker. */
  secrets: boolean
  /** `ok`, or why production is unhealthy; `null` when nothing was checked. */
  health: string | null
  healthMs: number | null
  /** What the look for last night's backup found; `null` when it wasn't due. */
  backup: BackupLook | null
  /** The same for the month's copy. */
  monthlyBackup: BackupLook | null
  /** Each message this check tried, and what Telegram did with it. */
  messages: { kind: string, result: string, ms: number }[]
  status: WatchState['status']
}

/**
 * Sends one message to the ops chat. `result` says what Telegram did: `sent`, `refused <status>:
 * <Telegram's reason>` (a wrong chat id or token, a bot removed from the group), or `no answer`.
 */
export async function sendToOpsChat(fetchFn: typeof fetch, env: WatchEnv, text: string): Promise<{ ok: boolean, result: string }> {
  try {
    const response = await fetchFn(`${env.TELEGRAM_API_URL ?? 'https://api.telegram.org'}/bot${env.OPS_TELEGRAM_BOT_TOKEN}/sendMessage`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ chat_id: env.OPS_TELEGRAM_CHAT_ID, text }),
      signal: AbortSignal.timeout(TIMEOUT_MS),
    })
    if (response.ok) {
      await response.body?.cancel()
      return { ok: true, result: 'sent' }
    }
    // Telegram's reason ("Bad Request: chat not found"); its answer never repeats the token.
    const answer = (await response.text().catch(() => '')).slice(0, 1000)
    let reason = 'no reason given'
    try {
      reason = String((JSON.parse(answer) as { description?: unknown }).description ?? reason).slice(0, 200)
    }
    catch {
      // Not JSON (a proxy's page): the status alone says enough.
    }
    return { ok: false, result: `refused ${response.status}: ${reason}` }
  }
  catch (error) {
    return { ok: false, result: `no answer (${error instanceof Error ? error.name : 'unknown'})` }
  }
}

/** One check: asks production, tells the chat what changed; returns the state to keep and a report. */
export async function runCheck(options: CheckOptions): Promise<{ state: WatchState, report: CheckReport }> {
  const { env, now, version, fetch: fetchFn } = options
  const report: CheckReport = { secrets: false, health: null, healthMs: null, backup: null, monthlyBackup: null, messages: [], status: options.state.status }
  if (!env.OPS_TELEGRAM_BOT_TOKEN || !env.OPS_TELEGRAM_CHAT_ID) return { state: options.state, report }
  report.secrets = true
  const send = async (kind: string, text: string) => {
    const started = Date.now()
    const { ok, result } = await sendToOpsChat(fetchFn, env, text)
    report.messages.push({ kind, result, ms: Date.now() - started })
    return ok
  }
  const site = new URL(env.HEALTH_URL).host
  // A state kept by an earlier version may lack a newer field.
  let state = { ...INITIAL_STATE, ...options.state }

  if (state.version !== version && await send('started', `Watchdog started: checking ${site} every minute. You'll get one message when it goes down, one when it recovers, and a weekly "still watching" on Mondays.`)) {
    state.version = version
  }

  const checkedAt = Date.now()
  const { problem, database } = await checkHealth(fetchFn, env.HEALTH_URL)
  report.health = problem ?? 'ok'
  report.healthMs = Date.now() - checkedAt
  if (problem === null) {
    const recovered = state.status === 'down'
    const minutes = state.failingSince === null ? 0 : Math.max(1, Math.round((now - state.failingSince) / 60_000))
    if (!recovered || await send('recovered', `RECOVERED: ${site} is healthy again at ${cambodiaTime(now).label}, after about ${minutes} minute${minutes === 1 ? '' : 's'}.`)) {
      state = { ...state, status: 'up', failures: 0, failingSince: null }
    }
  }
  else {
    state = { ...state, failures: state.failures + 1, failingSince: state.failingSince ?? now, failedThisWeek: state.failedThisWeek + 1 }
    if (state.status === 'up' && state.failures >= FAILURES_BEFORE_ALERT
      && await send('down', `DOWN: ${site} failed its health check ${state.failures} times in a row since ${cambodiaTime(state.failingSince!).label}: ${problem}. The site, its database or its background jobs are not working. ${RUNBOOK}`)) {
      state.status = 'down'
    }
  }

  if (database !== null && database !== 'ok' && DATABASE_LEVELS.indexOf(database) > DATABASE_LEVELS.indexOf(state.databaseTold)
    && await send('database', `DATABASE: ${site}'s database is over ${DATABASE_SIZES[database]}. At 10 GB it takes no more orders. What to do: docs/plans/archive.md.`)) {
    state.databaseTold = database
  }

  // Mondays from 09:00 Cambodia time, once. It repeats a large database, and after it a size that
  // went down and up again may be told anew: at most once a week, not on every small change.
  const local = cambodiaTime(now)
  if (local.weekday === 1 && local.hour >= 9 && state.weeklySentOn !== local.date
    && await send('weekly', `Weekly check (${local.date}): the watchdog is running. ${site} is ${state.status === 'up' ? 'UP' : 'DOWN'}. Failed checks in the last week: ${state.failedThisWeek}.${database !== null && database !== 'ok' ? ` Its database is over ${DATABASE_SIZES[database]} of 10 GB.` : ''}`)) {
    state = { ...state, weeklySentOn: local.date, failedThisWeek: 0, databaseTold: database ?? state.databaseTold }
  }

  // Last, and only in a minute without another message: it never holds up DOWN, and a check stays
  // short enough to end before the next one starts.
  if (report.messages.length === 0) state = await checkDailyBackup({ state, env, now, report, send })
  if (report.messages.length === 0) state = await checkMonthlyBackup({ state, env, now, report, send })
  report.status = state.status
  return { state, report }
}

interface BackupCheckOptions {
  state: WatchState
  env: WatchEnv
  now: number
  report: CheckReport
  send: (kind: string, text: string) => Promise<boolean>
}

/**
 * Is last night's backup in the bucket? Looks once from 09:00 Cambodia time, and every minute while
 * something the chat was told is still open. Says so once per missed night, and once when a copy is there again.
 */
async function checkDailyBackup(options: BackupCheckOptions): Promise<WatchState> {
  const { state, env, now, report, send } = options
  const { date, hour } = cambodiaTime(now)
  const key = dailyKey(now)
  const { watch, look } = await checkCopy({
    watch: { settledOn: state.backupSettledOn, open: state.backupOpen, lookFailures: state.backupLookFailures, uncheckedOn: state.backupUncheckedOn },
    period: date,
    due: hour >= BACKUP_DUE_HOUR && state.backupSettledOn !== date,
    env,
    key,
    kind: 'backup',
    texts: {
      unchecked: `BACKUP NOT CHECKED: the watchdog can't read the backup bucket, so it doesn't know whether last night's backup (${key}) is there. It keeps trying. ${BACKUP_RUNBOOK}`,
      found: `BACKUP OK: a new backup is in the bucket (${key}).`,
      missing: `BACKUP MISSING: last night's backup (${key}) is not in the bucket, or it is empty. You'll get one message when a new copy arrives. ${BACKUP_RUNBOOK}`,
    },
    send,
  })
  report.backup = look
  return { ...state, backupSettledOn: watch.settledOn, backupOpen: watch.open, backupLookFailures: watch.lookFailures, backupUncheckedOn: watch.uncheckedOn }
}

/**
 * Is this month's copy in the bucket? The backup writes it on the 1st, so it's due from 09:00 that day
 * until the month is settled, also when the watchdog or Telegram was down on the 1st. A month the chat
 * was told about is looked for until its copy is there.
 */
async function checkMonthlyBackup(options: BackupCheckOptions): Promise<WatchState> {
  const { state, env, now, report, send } = options
  const { month, day, hour } = cambodiaTime(now)
  // The name the backup gives it: the second file of its run on the 1st.
  const key = backupKeys(Date.parse(`${month}-01T00:00:00+07:00`))[1]!
  const { watch, look } = await checkCopy({
    watch: state.monthlyBackup,
    period: month,
    due: state.monthlyBackup.settledOn !== month && (day > 1 || hour >= BACKUP_DUE_HOUR),
    env,
    key,
    kind: 'monthly-backup',
    texts: {
      unchecked: `MONTHLY BACKUP NOT CHECKED: the watchdog can't read the backup bucket, so it doesn't know whether this month's copy (${key}) is there. It keeps trying. ${BACKUP_RUNBOOK}`,
      found: `MONTHLY BACKUP OK: this month's copy is in the bucket (${key}).`,
      missing: `MONTHLY BACKUP MISSING: this month's copy (${key}) is not in the bucket, or it is empty. You'll get one message when it arrives. ${BACKUP_RUNBOOK}`,
    },
    send,
  })
  report.monthlyBackup = look
  return { ...state, monthlyBackup: watch }
}

interface CopyCheckOptions {
  watch: CopyWatch
  /** The night or month looked for. */
  period: string
  /** The copy should be there by now, and the chat hasn't been told that it isn't. */
  due: boolean
  env: WatchEnv
  key: string
  /** The messages' kind in the report. */
  kind: 'backup' | 'monthly-backup'
  texts: { unchecked: string, found: string, missing: string }
  send: BackupCheckOptions['send']
}

/** Looks for one copy when it's due or still open, and says once per period what it learned. */
async function checkCopy(options: CopyCheckOptions): Promise<{ watch: CopyWatch, look: BackupLook | null }> {
  const { watch, period, due, env, key, kind, texts, send } = options
  if (!due && !watch.open) return { watch, look: null }

  const look = await lookForBackup(env.BACKUPS, key)
  if (look === 'failed') {
    const lookFailures = watch.lookFailures + 1
    const told = due && lookFailures >= BACKUP_LOOKS_BEFORE_ALERT && watch.uncheckedOn !== period && await send(`${kind}-unchecked`, texts.unchecked)
    return { look, watch: { ...watch, lookFailures, ...(told && { uncheckedOn: period, open: true }) } }
  }
  const checked = { ...watch, lookFailures: 0 }
  if (look === 'found') {
    if (watch.open && !await send(`${kind}-found`, texts.found)) return { look, watch: checked }
    return { look, watch: { ...checked, open: false, settledOn: period } }
  }
  const told = due && await send(`${kind}-missing`, texts.missing)
  return { look, watch: { ...checked, ...(told && { open: true, settledOn: period }) } }
}
