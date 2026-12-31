import { afterEach, describe, expect, it, vi } from 'vitest'
import { backupKeys } from '../../backup/src/backup-keys'
import { Watchdog } from '../src/index'
import { BACKUP_LOOKS_BEFORE_ALERT, cambodiaTime, checkHealth, FAILURES_BEFORE_ALERT, INITIAL_STATE, runCheck } from '../src/watchdog'
import type { BackupBucket, WatchState } from '../src/watchdog'

// The watchdog's decisions (D224) with stand-ins for production's health page and Telegram.

/** Every night's backup is there. */
const BACKED_UP: BackupBucket = { head: async () => ({ size: 1000 }) }
const env = { HEALTH_URL: 'https://angder.app/api/health', OPS_TELEGRAM_BOT_TOKEN: '123:secret-token', OPS_TELEGRAM_CHAT_ID: '-100', BACKUPS: BACKED_UP }
/** Wednesday 2026-10-28 21:00 Cambodia time (no weekly message due). */
const WEDNESDAY = Date.parse('2026-10-28T14:00:00Z')
const minutes = (n: number) => WEDNESDAY + n * 60_000
/** Running for a while: October's copy was found on the 1st. */
const RUNNING = { ...INITIAL_STATE, version: 'v1', monthlyBackup: { ...INITIAL_STATE.monthlyBackup, settledOn: '2026-10' } }

type Health = 'ok' | 'over-6-gb' | 'over-8-gb' | 'error' | 'down-json' | 'timeout' | 'unreachable'

/** Production answering `health`, Telegram answering `telegram`; records what was sent. */
function world(health: Health, telegram: 'ok' | 'refuses' | 'unreachable' = 'ok') {
  const sent: string[] = []
  const urls: string[] = []
  const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input)
    urls.push(url)
    if (url.includes('api.telegram.org')) {
      if (telegram === 'unreachable') throw new TypeError('fetch failed')
      sent.push((JSON.parse(String(init!.body)) as { text: string }).text)
      return telegram === 'ok'
        ? Response.json({ ok: true })
        : Response.json({ ok: false, error_code: 400, description: 'Bad Request: chat not found' }, { status: 400 })
    }
    if (health === 'timeout') throw Object.assign(new Error('timed out'), { name: 'TimeoutError' })
    if (health === 'unreachable') throw new TypeError('fetch failed')
    if (health === 'error') return new Response('<html>Error 1101</html>', { status: 500 })
    if (health === 'over-6-gb' || health === 'over-8-gb') return Response.json({ status: 'ok', database: health })
    return Response.json({ status: health === 'ok' ? 'ok' : 'unavailable' })
  }) as unknown as typeof fetch
  return { fetchFn, sent, urls }
}

async function check(state: WatchState, now: number, health: Health, telegram?: 'ok' | 'refuses' | 'unreachable') {
  const w = world(health, telegram)
  const { state: next, report } = await runCheck({ state, env, now, version: 'v1', fetch: w.fetchFn })
  return { state: next, report, sent: w.sent, urls: w.urls }
}

describe('a large database (D322)', () => {
  it('is told once at 6 GB and once at 8 GB, not every minute, and is never an outage', async () => {
    const six = await check(RUNNING, minutes(0), 'over-6-gb')
    expect(six.sent).toEqual(['DATABASE: angder.app\'s database is over 6 GB. At 10 GB it takes no more orders. What to do: docs/plans/archive.md.'])
    expect(six.state).toMatchObject({ status: 'up', failures: 0, databaseTold: 'over-6-gb' })
    expect((await check(six.state, minutes(1), 'over-6-gb')).sent).toEqual([])
    const eight = await check(six.state, minutes(2), 'over-8-gb')
    expect(eight.sent).toEqual([expect.stringContaining('is over 8 GB')])
    expect((await check(eight.state, minutes(3), 'over-8-gb')).sent).toEqual([])
    expect((await check(eight.state, minutes(4), 'over-6-gb')).sent, 'back under 8 GB').toEqual([])
  })

  it('says 8 GB at once when it was never told 6', async () => {
    expect((await check(RUNNING, minutes(0), 'over-8-gb')).sent).toEqual([expect.stringContaining('is over 8 GB')])
  })

  it('a size around 6 GB is not told again and again; an outage forgets nothing', async () => {
    let state = (await check(RUNNING, minutes(0), 'over-6-gb')).state
    for (const [i, health] of (['ok', 'over-6-gb', 'error', 'over-6-gb'] as const).entries()) {
      const next = await check(state, minutes(1 + i), health)
      expect(next.sent).toEqual([])
      state = next.state
    }
  })

  it('the weekly message repeats it, and after it a new crossing is told again', async () => {
    const monday = Date.parse('2026-11-02T03:00:00Z')
    const told = { ...RUNNING, databaseTold: 'over-6-gb' as const }
    const large = await check(told, monday, 'over-6-gb')
    expect(large.sent).toEqual([expect.stringMatching(/^Weekly check .* Its database is over 6 GB of 10 GB\.$/)])
    const small = await check(told, monday, 'ok')
    expect(small.sent).toEqual([expect.not.stringContaining('database')])
    expect((await check(small.state, monday + 60_000, 'over-6-gb')).sent).toEqual([expect.stringMatching(/^DATABASE/)])
  })

  it('is sent again when Telegram did not take it, also from a state kept before this existed', async () => {
    const { databaseTold: _, ...older } = RUNNING
    const lost = await check(older as WatchState, minutes(0), 'over-6-gb', 'refuses')
    expect(lost.state.databaseTold).toBe('ok')
    const again = await check(lost.state, minutes(1), 'over-6-gb')
    expect(again.sent).toHaveLength(1)
  })
})

describe('down and recovered (D224)', () => {
  it('one failed check is a blip: no message, and the next good check forgets it', async () => {
    const blip = await check(RUNNING, minutes(0), 'error')
    expect(blip.sent).toEqual([])
    expect(blip.state).toMatchObject({ status: 'up', failures: 1, failingSince: minutes(0) })
    const back = await check(blip.state, minutes(1), 'ok')
    expect(back.sent).toEqual([])
    expect(back.state).toMatchObject({ status: 'up', failures: 0, failingSince: null })
  })

  it(`DOWN once after ${FAILURES_BEFORE_ALERT} failures in a row, nothing while it stays down, RECOVERED once`, async () => {
    const first = await check(RUNNING, minutes(0), 'error')
    const second = await check(first.state, minutes(1), 'error')
    expect(second.sent).toHaveLength(1)
    expect(second.sent[0]).toMatch(/^DOWN: angder\.app failed its health check 2 times in a row since 2026-10-28 21:00 Cambodia time: it answered HTTP 500\./)
    expect(second.sent[0]).toContain('docs/server/operations.md')
    expect(second.state).toMatchObject({ status: 'down', failures: 2 })

    const still = await check(second.state, minutes(2), 'error')
    expect(still.sent).toEqual([])
    const recovered = await check(still.state, minutes(15), 'ok')
    expect(recovered.sent).toEqual(['RECOVERED: angder.app is healthy again at 2026-10-28 21:15 Cambodia time, after about 15 minutes.'])
    expect(recovered.state).toMatchObject({ status: 'up', failures: 0, failingSince: null, failedThisWeek: 3 })
  })

  it('says "1 minute", not "1 minutes"', async () => {
    const down = { ...RUNNING, status: 'down' as const, failures: 2, failingSince: minutes(0) }
    expect((await check(down, minutes(1), 'ok')).sent).toEqual([expect.stringMatching(/after about 1 minute\.$/)])
  })

  it('names the problem: unhealthy JSON, a timeout, no answer at all', async () => {
    expect(await checkHealth(world('down-json').fetchFn, env.HEALTH_URL)).toEqual({ problem: 'it reported a problem', database: null })
    expect(await checkHealth(world('timeout').fetchFn, env.HEALTH_URL)).toEqual({ problem: 'it did not answer within 10 seconds', database: null })
    expect(await checkHealth(world('unreachable').fetchFn, env.HEALTH_URL)).toEqual({ problem: 'it could not be reached', database: null })
    expect(await checkHealth(world('ok').fetchFn, env.HEALTH_URL)).toEqual({ problem: null, database: 'ok' })
  })

  it('a long answer is not a health answer, and the check never follows a redirect', async () => {
    const long = vi.fn(async () => new Response('x'.repeat(5000))) as unknown as typeof fetch
    expect(await checkHealth(long, env.HEALTH_URL)).toEqual({ problem: 'its answer was not a health answer', database: null })
    const moved = vi.fn(async (_url: unknown, init?: RequestInit) => {
      expect(init?.redirect).toBe('manual')
      return new Response(null, { status: 301, headers: { location: 'https://elsewhere.example' } })
    }) as unknown as typeof fetch
    expect(await checkHealth(moved, env.HEALTH_URL)).toEqual({ problem: 'it answered HTTP 301', database: null })
  })

  it('a message Telegram doesn\'t take is sent again on the next check, not lost', async () => {
    const first = await check(RUNNING, minutes(0), 'error')
    const refused = await check(first.state, minutes(1), 'error', 'refuses')
    expect(refused.state.status).toBe('up')
    const unreachable = await check(refused.state, minutes(2), 'error', 'unreachable')
    expect(unreachable.state.status).toBe('up')
    const delivered = await check(unreachable.state, minutes(3), 'error')
    expect(delivered.sent).toHaveLength(1)
    expect(delivered.sent[0]).toMatch(/^DOWN: .* 4 times in a row since 2026-10-28 21:00/)
    expect(delivered.state.status).toBe('down')

    const notTold = await check(delivered.state, minutes(4), 'ok', 'refuses')
    expect(notTold.state.status).toBe('down')
    const told = await check(notTold.state, minutes(5), 'ok')
    expect(told.sent).toEqual([expect.stringMatching(/^RECOVERED: .* after about 5 minutes\./)])
    expect(told.state.status).toBe('up')
  })
})

describe('started, weekly and secrets (D224)', () => {
  it('says it started once per version, and again after a new deploy', async () => {
    const fresh = await check(INITIAL_STATE, minutes(0), 'ok')
    expect(fresh.sent).toEqual([expect.stringMatching(/^Watchdog started: checking angder\.app every minute\./)])
    expect(fresh.state.version).toBe('v1')
    expect((await check(fresh.state, minutes(1), 'ok')).sent).toEqual([])
    const w = world('ok')
    const redeployed = await runCheck({ state: fresh.state, env, now: minutes(2), version: 'v2', fetch: w.fetchFn })
    expect(w.sent).toHaveLength(1)
    expect(redeployed.state.version).toBe('v2')
    // Not told: asks again next time.
    expect((await check(INITIAL_STATE, minutes(0), 'ok', 'refuses')).state.version).toBeNull()
  })

  it('a weekly "still watching" on Mondays from 09:00 Cambodia time, once, with the week\'s failed checks', async () => {
    const monday = (hhmm: string) => Date.parse(`2026-11-02T${hhmm}:00+07:00`)
    const week = { ...RUNNING, failedThisWeek: 3 }
    expect((await check(week, monday('08:59'), 'ok')).sent).toEqual([])
    const sent = await check(week, monday('09:00'), 'ok')
    expect(sent.sent).toEqual(['Weekly check (2026-11-02): the watchdog is running. angder.app is UP. Failed checks in the last week: 3.'])
    expect(sent.state).toMatchObject({ weeklySentOn: '2026-11-02', failedThisWeek: 0 })
    expect((await check(sent.state, monday('09:01'), 'ok')).sent).toEqual([])
    // Sunday 23:59 in Cambodia is still Sunday, although it's Monday in some other places.
    expect(cambodiaTime(Date.parse('2026-11-01T23:59:00+07:00')).weekday).toBe(7)
  })

  it('without the secrets it checks nothing and sends nothing, and keeps its state', async () => {
    const w = world('error')
    const { state, report } = await runCheck({ state: RUNNING, env: { HEALTH_URL: env.HEALTH_URL, BACKUPS: BACKED_UP }, now: minutes(0), version: 'v1', fetch: w.fetchFn })
    expect(state).toEqual(RUNNING)
    expect(report).toEqual({ secrets: false, health: null, healthMs: null, backup: null, monthlyBackup: null, messages: [], status: 'up' })
    expect(w.urls).toEqual([])
  })

  it('reports what it did: the health answer, and for each message what Telegram said, with timings', async () => {
    const ok = await check(INITIAL_STATE, minutes(0), 'ok')
    expect(ok.report).toEqual({ secrets: true, health: 'ok', healthMs: expect.any(Number), backup: null, monthlyBackup: null, messages: [{ kind: 'started', result: 'sent', ms: expect.any(Number) }], status: 'up' })
    const refused = await check({ ...RUNNING, failures: 1, failingSince: minutes(0) }, minutes(1), 'error', 'refuses')
    expect(refused.report).toMatchObject({ health: 'it answered HTTP 500', messages: [{ kind: 'down', result: 'refused 400: Bad Request: chat not found' }], status: 'up' })
    const silent = await check({ ...RUNNING, failures: 1, failingSince: minutes(0) }, minutes(1), 'error', 'unreachable')
    expect(silent.report.messages).toEqual([{ kind: 'down', result: 'no answer (TypeError)', ms: expect.any(Number) }])
  })

  it('never puts the bot token or the chat id in its report', async () => {
    const reports = [
      (await check(INITIAL_STATE, minutes(0), 'error', 'refuses')).report,
      (await check({ ...RUNNING, failures: 1, failingSince: minutes(0) }, minutes(1), 'error', 'unreachable')).report,
    ]
    expect(JSON.stringify(reports)).not.toMatch(/secret-token|-100/)
  })
})

describe('last night\'s backup (D329)', () => {
  /** A time on Thursday 2026-10-29 in Cambodia, or the day `days` later. */
  const at = (hhmm: string, days = 0) => Date.parse(`2026-10-29T${hhmm}:00+07:00`) + days * 86_400_000
  /** The file the backup itself writes for the night of `days`: its run starts at 03:17. */
  const nightly = (days = 0) => backupKeys(at('03:17', days))[0]!

  /** A bucket holding `files` (name → size); `broken` makes every look fail. Any other use of it throws. */
  function bucket(files: Record<string, number>, broken = false) {
    const looked: string[] = []
    const head = async (key: string) => {
      looked.push(key)
      if (broken) throw new Error('head: internal error (10001)')
      return key in files ? { size: files[key]! } : null
    }
    const BACKUPS = new Proxy({ head }, {
      get(target, name) {
        if (name !== 'head') throw new Error(`The watchdog used ${String(name)} on the backup bucket`)
        return target.head
      },
    })
    return { BACKUPS, looked }
  }

  async function look(state: WatchState, now: number, backups: ReturnType<typeof bucket>, telegram?: 'ok' | 'refuses', health: Health = 'ok') {
    const w = world(health, telegram)
    const result = await runCheck({ state, env: { ...env, BACKUPS: backups.BACKUPS }, now, version: 'v1', fetch: w.fetchFn })
    return { ...result, sent: w.sent }
  }

  /** One check a minute, `count` times; every message sent and the last state. */
  async function everyMinute(state: WatchState, from: number, count: number, backups: ReturnType<typeof bucket>) {
    const sent: string[] = []
    for (let i = 0; i < count; i++) {
      const next = await look(state, from + i * 60_000, backups)
      sent.push(...next.sent)
      state = next.state
    }
    return { state, sent }
  }

  it('looks once a day from 09:00 Cambodia time, for the file the backup writes, and says nothing when it is there', async () => {
    const there = bucket({ [nightly()]: 5000 })
    const early = await look(RUNNING, at('08:59'), there)
    expect(there.looked).toEqual([])
    expect(early.report.backup).toBeNull()
    const morning = await everyMinute(early.state, at('09:00'), 30, there)
    expect(morning.sent).toEqual([])
    expect(there.looked).toEqual([nightly()])
  })

  it.each([['missing', {}], ['empty', { [nightly()]: 0 }], ['only from the night before', { [nightly(-1)]: 5000 }]])('a copy that is %s is told once, not every minute', async (_, files) => {
    const { sent, state } = await everyMinute(RUNNING, at('09:00'), 60, bucket(files))
    expect(sent).toEqual([expect.stringMatching(/^BACKUP MISSING: .*daily\/angder-2026-10-29\.sql\.age/)])
    expect(state).toMatchObject({ backupOpen: true, backupSettledOn: '2026-10-29' })
  })

  it('a copy that arrives late the same day is told once', async () => {
    const missing = await everyMinute(RUNNING, at('09:00'), 3, bucket({}))
    const back = await everyMinute(missing.state, at('11:50'), 10, bucket({ [nightly()]: 5000 }))
    expect(back.sent).toEqual([`BACKUP OK: a new backup is in the bucket (${nightly()}).`])
    // The next night is an ordinary one again.
    expect((await everyMinute(back.state, at('09:00', 1), 10, bucket({ [nightly(1)]: 5000 }))).sent).toEqual([])
  })

  it('each missed day has its own message, and the next night\'s copy ends it', async () => {
    const first = await everyMinute(RUNNING, at('09:00'), 3, bucket({}))
    const night = await everyMinute(first.state, at('00:00', 1), 5, bucket({}))
    expect(night.sent).toEqual([])
    const second = await everyMinute(night.state, at('09:00', 1), 3, bucket({}))
    expect(second.sent).toEqual([expect.stringContaining('angder-2026-10-30.sql.age')])
    const back = await everyMinute(second.state, at('03:20', 2), 3, bucket({ [nightly(2)]: 5000 }))
    expect(back.sent).toEqual([expect.stringMatching(/^BACKUP OK: .*2026-10-31/)])
  })

  it('a failed look is never "missing": it tries again, then says once that it could not check', async () => {
    const broken = bucket({}, true)
    const some = await everyMinute(RUNNING, at('09:00'), BACKUP_LOOKS_BEFORE_ALERT - 1, broken)
    expect(some.sent).toEqual([])
    // A look that works again before that: nothing to say.
    expect((await everyMinute(some.state, at('09:10'), 5, bucket({ [nightly()]: 5000 }))).sent).toEqual([])

    const all = await everyMinute(some.state, at('09:10'), 60, broken)
    expect(all.sent).toEqual([expect.stringMatching(/^BACKUP NOT CHECKED: /)])
    expect((await everyMinute(all.state, at('10:30'), 5, bucket({}))).sent).toEqual([expect.stringMatching(/^BACKUP MISSING: /)])
    expect((await everyMinute(all.state, at('10:30'), 5, bucket({ [nightly()]: 5000 }))).sent).toEqual([expect.stringMatching(/^BACKUP OK: /)])
  })

  it('a bucket that never answers is a failed look', async () => {
    vi.useFakeTimers()
    const w = world('ok')
    const checked = runCheck({ state: RUNNING, env: { ...env, BACKUPS: { head: () => new Promise(() => {}) } }, now: at('09:00'), version: 'v1', fetch: w.fetchFn })
    await vi.advanceTimersByTimeAsync(10_000)
    expect((await checked).report.backup).toBe('failed')
  })

  it('a message Telegram does not take is sent again a minute later', async () => {
    const lost = await look(RUNNING, at('09:00'), bucket({}), 'refuses')
    expect(lost.state).toMatchObject({ backupOpen: false, backupSettledOn: null })
    const told = await look(lost.state, at('09:01'), bucket({}))
    expect(told.sent).toHaveLength(1)
    const there = bucket({ [nightly()]: 5000 })
    const notHeard = await look(told.state, at('09:02'), there, 'refuses')
    expect(notHeard.state.backupOpen).toBe(true)
    expect((await look(notHeard.state, at('09:03'), there)).sent).toEqual([expect.stringMatching(/^BACKUP OK/)])
  })

  it('never holds up another message: DOWN goes first, the backup a minute later', async () => {
    const missing = bucket({})
    const failing = { ...RUNNING, failures: 1, failingSince: at('08:59') }
    const down = await look(failing, at('09:00'), missing, 'ok', 'error')
    expect(down.sent).toEqual([expect.stringMatching(/^DOWN/)])
    expect(missing.looked).toEqual([])
    expect((await look(down.state, at('09:01'), missing, 'ok', 'error')).sent).toEqual([expect.stringMatching(/^BACKUP MISSING/)])
  })

  describe('on the 1st of a month, the month\'s copy too', () => {
    /** Sunday 2026-11-01 is three days after `at`'s Thursday. */
    const FIRST = 3
    const monthly = backupKeys(at('03:17', FIRST))[1]!
    const nights = Object.fromEntries([0, 1, 2, 3].map(days => [nightly(FIRST + days), 5000]))

    it('looks once from 09:00 for the file the backup writes, and says nothing when it is there', async () => {
      expect(monthly).toBe('monthly/angder-2026-11.sql.age')
      const there = bucket({ ...nights, [monthly]: 5000 })
      const early = await look(RUNNING, at('08:59', FIRST), there)
      expect(early.report.monthlyBackup).toBeNull()
      const day = await everyMinute(early.state, at('09:00', FIRST), 30, there)
      expect(day.sent).toEqual([])
      expect(there.looked).toEqual([nightly(FIRST), monthly])
      // The next day only the night's copy is due.
      await everyMinute(day.state, at('09:00', FIRST + 1), 5, there)
      expect(there.looked).toEqual([nightly(FIRST), monthly, nightly(FIRST + 1)])
    })

    it.each([['missing', {}], ['empty', { [monthly]: 0 }]])('one that is %s is told once while the night\'s copy is fine, and once when it arrives days later', async (_, files) => {
      const missing = await everyMinute(RUNNING, at('09:00', FIRST), 60, bucket({ ...nights, ...files }))
      expect(missing.sent).toEqual([expect.stringMatching(/^MONTHLY BACKUP MISSING: .*monthly\/angder-2026-11\.sql\.age/)])
      expect(missing.state).toMatchObject({ backupOpen: false, monthlyBackup: { open: true, settledOn: '2026-11' } })
      const later = await everyMinute(missing.state, at('09:00', FIRST + 2), 10, bucket(nights))
      expect(later.sent).toEqual([])
      const back = await everyMinute(later.state, at('12:00', FIRST + 3), 10, bucket({ ...nights, [monthly]: 5000 }))
      expect(back.sent).toEqual([`MONTHLY BACKUP OK: this month's copy is in the bucket (${monthly}).`])
    })

    it('is still looked for when the whole 1st was missed, and told once', async () => {
      const early = await everyMinute(RUNNING, at('00:00', FIRST + 1), 5, bucket(nights))
      expect(early.sent).toEqual([expect.stringMatching(/^MONTHLY BACKUP MISSING: .*monthly\/angder-2026-11\.sql\.age/)])
      expect((await everyMinute(early.state, at('09:00', FIRST + 2), 10, bucket(nights))).sent).toEqual([])
      const there = bucket({ ...nights, [monthly]: 5000 })
      const found = await everyMinute(RUNNING, at('09:00', FIRST + 2), 10, there)
      expect(found.sent).toEqual([])
      expect(there.looked.filter(key => key === monthly)).toHaveLength(1)
    })

    it('is told the next day when Telegram refused it all through the 1st', async () => {
      let { state } = await look(RUNNING, at('09:00', FIRST), bucket(nights), 'refuses')
      state = (await look(state, at('23:59', FIRST), bucket(nights), 'refuses')).state
      expect((await everyMinute(state, at('00:00', FIRST + 1), 10, bucket(nights))).sent).toEqual([expect.stringMatching(/^MONTHLY BACKUP MISSING/)])
    })

    it('both missing: a message each, a minute apart', async () => {
      const { sent } = await everyMinute(RUNNING, at('09:00', FIRST), 60, bucket({}))
      expect(sent).toEqual([expect.stringMatching(/^BACKUP MISSING/), expect.stringMatching(/^MONTHLY BACKUP MISSING/)])
    })

    it('a bucket it can\'t read is said once for each, and the month\'s is looked for until it knows', async () => {
      const unread = await everyMinute(RUNNING, at('09:00', FIRST), 60, bucket({}, true))
      expect(unread.sent).toEqual([expect.stringMatching(/^BACKUP NOT CHECKED/), expect.stringMatching(/^MONTHLY BACKUP NOT CHECKED/)])
      const stillUnread = await everyMinute(unread.state, at('00:00', FIRST + 1), 60, bucket({}, true))
      expect(stillUnread.sent).toEqual([])
      const answered = await everyMinute(stillUnread.state, at('02:00', FIRST + 1), 10, bucket({ [nightly(FIRST + 1)]: 5000 }))
      expect(answered.sent).toEqual([expect.stringMatching(/^BACKUP OK/), expect.stringMatching(/^MONTHLY BACKUP MISSING/)])
    })

    it('a message Telegram does not take is sent again a minute later', async () => {
      const lost = await look(RUNNING, at('09:00', FIRST), bucket(nights), 'refuses')
      expect(lost.state.monthlyBackup).toMatchObject({ open: false, settledOn: '2026-10' })
      expect((await look(lost.state, at('09:01', FIRST), bucket(nights))).sent).toEqual([expect.stringMatching(/^MONTHLY BACKUP MISSING/)])
    })

    it('a state kept by an earlier version, without the month\'s fields, still works', async () => {
      const { monthlyBackup: _, ...older } = { ...RUNNING, backupSettledOn: '2026-10-31' }
      expect((await everyMinute(older as WatchState, at('09:00', FIRST), 5, bucket({ ...nights, [monthly]: 5000 }))).sent).toEqual([])
    })
  })

  it('remembers what it told across a redeploy, in the Durable Object\'s storage', async () => {
    const kept = new Map<string, unknown>()
    const storage = { get: async <T>(key: string) => structuredClone(kept.get(key)) as T | undefined, put: async (key: string, value: unknown) => void kept.set(key, structuredClone(value)) }
    const w = world('ok')
    vi.stubGlobal('fetch', w.fetchFn)
    vi.useFakeTimers()
    // A new object each minute: nothing but the storage carries over.
    const run = async (now: number, version: string) => {
      vi.setSystemTime(now)
      await new Watchdog({ storage }, { ...env, BACKUPS: bucket({}).BACKUPS, VERSION: { id: version }, WATCHDOG: undefined as never }).fetch()
    }
    for (const [i, version] of ['v1', 'v1', 'v1', 'v2', 'v2', 'v2'].entries()) await run(at('09:00') + i * 60_000, version)
    expect(w.sent.map(text => text.split(':')[0])).toEqual(['Watchdog started', 'BACKUP MISSING', 'MONTHLY BACKUP MISSING', 'Watchdog started'])
  })

  afterEach(() => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  })
})
