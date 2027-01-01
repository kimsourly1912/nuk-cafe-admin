import { generateIdentity, identityToRecipient } from 'age-encryption'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { WorkflowStep } from 'cloudflare:workers'
import type { BackupEnv, SignedFetch } from '../src/backup'
import { PermanentError } from '../src/backup-errors'
import { BackupWorkflow } from '../src/index'
import { BATCH_FILES, copyPhotoBatch, listFolder, MAX_PHOTO_BYTES, PARALLEL, photoFolder, photoType } from '../src/photos'
import type { LivePhotos } from '../src/photos'
import { fakeLive, fakeS3, photos } from './fake-r2'
import type { Sent } from './fake-r2'

// The menu photos' part of the nightly backup (D330), with stand-ins for both buckets, D1 and Telegram.

const BUCKET = { BACKUP_R2_ENDPOINT: 'https://backup-account.r2.cloudflarestorage.com', BACKUP_R2_BUCKET: 'angder-backups' }
const FOLDER = 'photos/2026-12'

const shared = vi.hoisted(() => ({ env: undefined as unknown }))
vi.mock('cloudflare:workers', () => ({
  WorkflowEntrypoint: class {
    protected env = shared.env
  },
}))
vi.mock('cloudflare:workflows', () => ({
  NonRetryableError: class extends Error {
    override name = 'NonRetryableError'
  },
}))
// The signature is aws4fetch's job; here its requests go to the fake bucket.
vi.mock('aws4fetch', () => ({
  AwsClient: class {
    fetch = (url: string, init: RequestInit) => fetch(url, init)
  },
}))

const refused = () => new Response('<Error><Code>AccessDenied</Code><Message>t/cafe-a/menu/secret.webp</Message></Error>', { status: 403 })
const inFolder = (files: Record<string, string>, folder = FOLDER) => Object.fromEntries(Object.entries(files).map(([key, text]) => [`${folder}/${key}`, text]))
const sum = (files: Record<string, string>) => Object.values(files).reduce((bytes, text) => bytes + text.length, 0)

describe('one batch', () => {
  it('copies what the folder lacks under its original key, and never asks to replace a copy', async () => {
    const files = { 'menu/old.jpg': 'old', 't/cafe-a/menu/1.webp': 'one', 't/cafe-a/source/2.png': 'two!' }
    const s3 = fakeS3({ 'angder-backups': inFolder({ 'menu/old.jpg': 'old' }) })
    const batch = await copyPhotoBatch(fakeLive(files).live, s3.fetch, BUCKET, FOLDER, null)
    expect(batch).toEqual({ next: null, files: 3, bytes: 10, problem: null })
    expect(Object.fromEntries(s3.stored.get('angder-backups')!)).toEqual(inFolder(files))
    const puts = s3.sent.filter(call => call.method === 'PUT')
    expect(puts.map(call => call.headers.get('content-type')).sort()).toEqual(['image/png', 'image/webp'])
    for (const call of puts) expect(call.headers.get('if-none-match')).toBe('*')
  })

  it('stops after its share, and the next one starts there', async () => {
    const { live } = fakeLive(photos(BATCH_FILES + 7))
    const s3 = fakeS3({ 'angder-backups': {} })
    const first = await copyPhotoBatch(live, s3.fetch, BUCKET, FOLDER, null)
    expect(first.files).toBe(BATCH_FILES)
    expect(first.next).not.toBeNull()
    expect(await copyPhotoBatch(live, s3.fetch, BUCKET, FOLDER, first.next)).toMatchObject({ next: null, files: 7 })
  })

  it('holds only a few photos in memory at once', async () => {
    const { live } = fakeLive(photos(30))
    let open = 0
    let most = 0
    const slow: LivePhotos = {
      list: live.list,
      async get(key) {
        open += 1
        most = Math.max(most, open)
        await new Promise(resolve => setTimeout(resolve, 1))
        return live.get(key)
      },
    }
    const s3 = fakeS3({ 'angder-backups': {} })
    const counted: SignedFetch = async (url, init) => {
      if (init.method === 'PUT') open -= 1
      return s3.fetch(url, init)
    }
    await copyPhotoBatch(slow, counted, BUCKET, FOLDER, null)
    expect(most).toBe(PARALLEL)
  })

  it('skips a photo deleted between the list and the read', async () => {
    const { live, objects } = fakeLive(photos(3))
    const gone = [...objects.keys()].sort()[1]!
    const vanishing: LivePhotos = { list: live.list, get: async key => (key === gone ? null : live.get(key)) }
    const s3 = fakeS3({ 'angder-backups': {} })
    expect(await copyPhotoBatch(vanishing, s3.fetch, BUCKET, FOLDER, null)).toMatchObject({ next: null, files: 2, problem: null })
    expect(s3.puts()).not.toContain(`angder-backups/${FOLDER}/${gone}`)
  })

  it('writes nothing for a photo that arrives cut off', async () => {
    const { live } = fakeLive({ 'menu/1.webp': 'complete' })
    const cut: LivePhotos = { list: live.list, get: async () => ({ size: 8, arrayBuffer: async () => new ArrayBuffer(3) }) }
    const s3 = fakeS3({ 'angder-backups': {} })
    await expect(copyPhotoBatch(cut, s3.fetch, BUCKET, FOLDER, null)).rejects.toThrow('PHOTO_LIVE_READ_FAILED')
    expect(s3.puts()).toEqual([])
  })

  it('notices a copy with another size, tonight\'s or an earlier one, and still copies the rest', async () => {
    const s3 = fakeS3({ 'angder-backups': inFolder({ 'menu/1.webp': 'short' }) })
    const batch = await copyPhotoBatch(fakeLive({ 'menu/1.webp': 'complete', 'menu/2.webp': 'two' }).live, s3.fetch, BUCKET, FOLDER, null)
    expect(batch.problem).toBe('PHOTO_SIZE_MISMATCH')
    expect(s3.puts()).toEqual([`angder-backups/${FOLDER}/menu/2.webp`])

    const damaging = fakeS3({ 'angder-backups': {} }, { intercept: (call) => {
      if (call.method !== 'PUT') return undefined
      damaging.stored.get('angder-backups')!.set(call.path.slice('angder-backups/'.length), 'x')
      return new Response(null)
    } })
    expect((await copyPhotoBatch(fakeLive({ 'menu/1.webp': 'complete' }).live, damaging.fetch, BUCKET, FOLDER, null)).problem).toBe('PHOTO_SIZE_MISMATCH')
  })

  it('fails when a write was answered but the copy isn\'t there', async () => {
    const s3 = fakeS3({ 'angder-backups': {} }, { intercept: call => (call.method === 'PUT' ? new Response(null) : undefined) })
    await expect(copyPhotoBatch(fakeLive({ 'menu/1.webp': 'one' }).live, s3.fetch, BUCKET, FOLDER, null)).rejects.toThrow('PHOTO_COPY_MISSING')
  })

  it('leaves a file too large for memory unread, and copies the rest', async () => {
    const { live, reads } = fakeLive({ 'menu/2.webp': 'two' })
    const withLarge: LivePhotos = {
      get: live.get,
      list: async () => ({ objects: [{ key: 'menu/1.webp', size: MAX_PHOTO_BYTES + 1 }, { key: 'menu/2.webp', size: 3 }], truncated: false }),
    }
    const s3 = fakeS3({ 'angder-backups': {} })
    expect(await copyPhotoBatch(withLarge, s3.fetch, BUCKET, FOLDER, null)).toMatchObject({ files: 1, problem: 'PHOTO_TOO_LARGE' })
    expect(reads).toEqual(['menu/2.webp'])
  })

  it('a refused key is permanent; a busy service is not; neither carries the bucket\'s text', async () => {
    const { live } = fakeLive({ 'menu/1.webp': 'one' })
    for (const [method, code] of [['GET', 'PHOTO_FOLDER_LIST_REFUSED'], ['PUT', 'R2_UPLOAD_REFUSED']]) {
      const s3 = fakeS3({ 'angder-backups': {} }, { intercept: call => (call.method === method ? refused() : undefined) })
      const error = await copyPhotoBatch(live, s3.fetch, BUCKET, FOLDER, null).catch((e: Error) => e)
      expect(error).toBeInstanceOf(PermanentError)
      expect(error).toHaveProperty('message', `${code} (HTTP 403)`)
    }
    const busy = fakeS3({}, { intercept: () => new Response('busy', { status: 503 }) })
    const error = await copyPhotoBatch(live, busy.fetch, BUCKET, FOLDER, null).catch((e: Error) => e)
    expect(error).not.toBeInstanceOf(PermanentError)
    expect(error).toHaveProperty('message', 'PHOTO_FOLDER_LIST_FAILED (HTTP 503)')
  })

  it('gives a fixed reason when the live bucket can\'t be listed or read', async () => {
    const fault = async () => {
      throw new Error('t/cafe-a/menu/secret.webp: internal error')
    }
    const s3 = fakeS3({ 'angder-backups': {} })
    const { live } = fakeLive({ 'menu/1.webp': 'one' })
    await expect(copyPhotoBatch({ list: fault, get: live.get }, s3.fetch, BUCKET, FOLDER, null)).rejects.toHaveProperty('message', 'PHOTO_LIVE_READ_FAILED')
    await expect(copyPhotoBatch({ list: live.list, get: fault }, s3.fetch, BUCKET, FOLDER, null)).rejects.toHaveProperty('message', 'PHOTO_LIVE_READ_FAILED')
  })
})

describe('the folder\'s list', () => {
  it('reads every page, within a range of keys', async () => {
    const files = photos(25)
    const s3 = fakeS3({ 'angder-backups': { ...inFolder(files), ...inFolder(files, 'photos/2026-11'), 'daily/x': 'db' } }, { pageSize: 10 })
    const keys = Object.keys(files).sort()
    expect((await listFolder(s3.fetch, BUCKET, `${FOLDER}/`)).map(file => file.key)).toEqual(keys)
    expect((await listFolder(s3.fetch, BUCKET, `${FOLDER}/`, { after: keys[3], upTo: keys[20] })).map(file => file.key)).toEqual(keys.slice(4, 21))
  })

  it('reads keys with characters XML and addresses escape', async () => {
    const s3 = fakeS3({ 'angder-backups': {} })
    const files = { 'menu/a&b <1> é+#?.webp': 'odd' }
    await copyPhotoBatch(fakeLive(files).live, s3.fetch, BUCKET, FOLDER, null)
    expect(await listFolder(s3.fetch, BUCKET, `${FOLDER}/`)).toEqual([{ key: 'menu/a&b <1> é+#?.webp', size: 3 }])
  })

  it('never takes an answer that isn\'t a list for an empty folder', async () => {
    for (const text of ['', '<html>Sign in</html>', '<ListBucketResult><IsTruncated>true</IsTruncated></ListBucketResult>', '<ListBucketResult><IsTruncated>false</IsTruncated><Contents><Key>photos/2026-12/a</Key></Contents></ListBucketResult>']) {
      await expect(listFolder(async () => new Response(text), BUCKET, `${FOLDER}/`), text).rejects.toThrow('PHOTO_FOLDER_LIST_FAILED')
    }
  })
})

describe('names', () => {
  it('takes the month from Cambodia\'s date', () => {
    expect(photoFolder(Date.parse('2026-12-31T16:59:00Z'))).toBe('photos/2026-12')
    expect(photoFolder(Date.parse('2026-12-31T17:00:00Z'))).toBe('photos/2027-01')
  })

  it('takes the type from the key\'s ending', () => {
    expect(['a.jpg', 'a.png', 'a.webp', 'a'].map(photoType)).toEqual(['image/jpeg', 'image/png', 'image/webp', 'application/octet-stream'])
  })
})

describe('the nightly run', () => {
  // 03:17 on 2026-12-16, a Wednesday: no weekly message.
  const night = '2026-12-15T20:17:00Z'
  const DUMP = 'CREATE TABLE t (id);'
  let recipient = ''
  let logged: unknown[][] = []

  beforeEach(async () => {
    recipient ||= await identityToRecipient(await generateIdentity())
    logged = []
    for (const level of ['log', 'error'] as const) {
      vi.spyOn(console, level).mockImplementation((...line: unknown[]) => {
        logged.push(line)
      })
    }
  })
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  interface World {
    live: LivePhotos
    copies?: Record<string, string>
    intercept?: (sent: Sent) => Response | undefined
    database?: 'works' | 'refused'
    env?: Partial<BackupEnv>
  }

  function world(options: World) {
    const s3 = fakeS3({ 'angder-backups': options.copies ?? {} }, { intercept: options.intercept })
    const messages: string[] = []
    /** What happened, in order: a stored copy of either part, or a message's first line. */
    const order: string[] = []
    vi.stubGlobal('fetch', async (input: string, init: RequestInit = {}) => {
      if (input.startsWith(BUCKET.BACKUP_R2_ENDPOINT)) {
        if (init.method === 'PUT') order.push(input.includes('/photos/') ? 'photo' : 'database')
        return s3.fetch(input, init)
      }
      if (input.endsWith('/export')) {
        return options.database === 'refused'
          ? new Response(null, { status: 403 })
          : Response.json({ success: true, result: { status: 'complete', result: { signed_url: 'https://dump.example/x.sql' } } })
      }
      if (input === 'https://dump.example/x.sql') return new Response(DUMP)
      const { text } = JSON.parse(String(init.body)) as { text: string }
      messages.push(text)
      order.push(text.split('\n')[0]!)
      return Response.json({ ok: true })
    })
    shared.env = {
      ...BUCKET,
      D1_ACCOUNT_ID: 'account', D1_DATABASE_ID: 'db', D1_EXPORT_TOKEN: 'd1-token',
      BACKUP_R2_ACCESS_KEY_ID: 'key-id', BACKUP_R2_SECRET_ACCESS_KEY: 'r2-secret', BACKUP_AGE_RECIPIENTS: recipient,
      OPS_TELEGRAM_BOT_TOKEN: 'bot-token', OPS_TELEGRAM_CHAT_ID: '-100',
      PHOTOS: options.live,
      ...options.env,
    } satisfies BackupEnv
    return { s3, messages, order }
  }

  /** The Workflow engine: keeps each finished step's result as JSON, and tries a failed one again. */
  function engine(kept = new Map<string, string>()) {
    const tries: string[] = []
    const step: WorkflowStep = {
      async do<T>(name: string, config: { retries?: { limit: number } }, work: () => Promise<T>): Promise<T> {
        if (kept.has(name)) return JSON.parse(kept.get(name)!) as T
        for (let left = config.retries?.limit ?? 0; ; left--) {
          tries.push(name)
          try {
            const result = await work()
            kept.set(name, JSON.stringify(result ?? null))
            return result
          }
          catch (error) {
            if (left === 0 || (error as Error).name === 'NonRetryableError') throw new Error(String(error), { cause: error })
          }
        }
      },
    }
    return { step, kept, tries }
  }

  const run = (step: WorkflowStep, at = night, report = true) =>
    new BackupWorkflow().run({ timestamp: new Date(at), instanceId: 'fixture', payload: { report } }, step)

  const runScheduled = (step: WorkflowStep, scheduled: string, timestamp: string) =>
    new BackupWorkflow().run({ timestamp: new Date(timestamp), instanceId: 'fixture', payload: undefined, schedule: { cron: '17 20 * * *', scheduledTime: Date.parse(scheduled) } }, step)

  it('a scheduled run takes its date from the schedule, not from an earlier timestamp', async () => {
    const files = photos(3)
    const { s3 } = world({ live: fakeLive(files).live, copies: { 'daily/angder-2026-12-31.sql.age': 'last night' } })
    // Production, 2026-12-31 20:17 UTC: 1 January in Cambodia, with a timestamp of the day before.
    const result = await runScheduled(engine().step, '2026-12-31T20:17:00Z', '2026-12-30T20:17:00Z')
    const keys = ['daily/angder-2027-01-01.sql.age', 'monthly/angder-2027-01.sql.age']
    expect(result).toMatchObject({ keys, results: ['stored', 'stored'], photos: { folder: 'photos/2027-01', files: 3 } })
    expect([...s3.stored.get('angder-backups')!.keys()].sort()).toEqual(['daily/angder-2026-12-31.sql.age', ...keys, ...Object.keys(inFolder(files, 'photos/2027-01'))].sort())
  })

  it('a run started by hand takes its date from the timestamp', async () => {
    world({ live: fakeLive(photos(1)).live })
    expect(await run(engine().step, '2026-12-31T20:17:00Z')).toMatchObject({
      keys: ['daily/angder-2027-01-01.sql.age', 'monthly/angder-2027-01.sql.age'],
      photos: { folder: 'photos/2027-01' },
    })
  })

  it('the weekly message follows the scheduled day', async () => {
    const { messages } = world({ live: fakeLive({}).live })
    // Scheduled for Monday 4 January in Cambodia, with Sunday's timestamp; then Tuesday with Monday's.
    await runScheduled(engine().step, '2027-01-03T20:17:00Z', '2027-01-02T20:17:00Z')
    expect(messages).toHaveLength(1)
    expect(messages[0]).toContain('🟢 Angder backups are running')
    expect(messages[0]).toContain('daily/angder-2027-01-04.sql.age: stored')
    await runScheduled(engine().step, '2027-01-04T20:17:00Z', '2027-01-03T20:17:00Z')
    expect(messages).toHaveLength(1)
  })

  it('fills a new month\'s folder completely on its first night, and leaves the last month\'s alone', async () => {
    const files = photos(120)
    const old = inFolder(files, 'photos/2026-11')
    const { s3, messages } = world({ live: fakeLive(files).live, copies: old })
    const { step, tries } = engine()
    // 2026-11-30 20:17 UTC is 1 December in Cambodia.
    const result = await run(step, '2026-11-30T20:17:00Z')
    expect(result.photos).toEqual({ folder: FOLDER, files: 120, bytes: sum(files) })
    expect(Object.fromEntries([...s3.stored.get('angder-backups')!].filter(([key]) => key.startsWith('photos/')))).toEqual({ ...old, ...inFolder(files) })
    expect(tries.filter(name => name.startsWith('copy photos'))).toEqual(['copy photos, batch 1', 'copy photos, batch 2', 'copy photos, batch 3'])
    expect(messages).toHaveLength(1)
    expect(messages[0]).toContain('🟢 Angder backup stored')
    expect(messages[0]).toContain('photos/2026-12: 120 photo files (1.4 KB)')
  })

  it('copies only the new photos on a normal night, and counts the folder with deleted ones', async () => {
    const before = photos(10)
    const { s3, messages } = world({ live: fakeLive({ ...photos(8), ...photos(3, 500) }).live, copies: inFolder(before) })
    const result = await run(engine().step)
    expect(s3.puts().filter(path => path.includes('/photos/')).sort()).toEqual(Object.keys(inFolder(photos(3, 500))).map(key => `angder-backups/${key}`).sort())
    expect(result.photos.files).toBe(13)
    expect(messages[0]).toContain('13 photo files')
  })

  it('copies nothing when nothing is new, and says nothing on an ordinary night', async () => {
    const files = photos(60)
    const { live, reads } = fakeLive(files)
    const { s3, messages } = world({ live, copies: inFolder(files) })
    const { step, tries } = engine()
    expect((await run(step, night, false)).photos.files).toBe(60)
    expect(reads).toEqual([])
    expect(s3.puts().every(path => path.includes('/daily/'))).toBe(true)
    expect(tries.filter(name => name.startsWith('copy photos'))).toHaveLength(1)
    expect(messages).toEqual([])
  })

  it('works through more photos than one list page and one batch, with small step results', async () => {
    const files = photos(2300)
    const { s3 } = world({ live: fakeLive(files).live })
    const { step, kept } = engine()
    expect((await run(step)).photos).toEqual({ folder: FOLDER, files: 2300, bytes: sum(files) })
    expect([...s3.stored.get('angder-backups')!.keys()].filter(key => key.startsWith(FOLDER))).toHaveLength(2300)
    // The 50th file of the first page's last batch is also the page's end: no step is spent on nothing.
    expect([...kept.keys()].filter(name => name.startsWith('copy photos'))).toHaveLength(46)
    for (const result of kept.values()) expect(result.length).toBeLessThan(500)
  })

  it('an empty live bucket is a success with nothing in the folder', async () => {
    world({ live: fakeLive({}).live })
    expect((await run(engine().step)).photos).toEqual({ folder: FOLDER, files: 0, bytes: 0 })
  })

  it('a retry copies only what the failed try didn\'t, and counts nothing twice', async () => {
    const files = photos(40)
    let writes = 0
    const { s3 } = world({ live: fakeLive(files).live, intercept: (call) => {
      if (call.method !== 'PUT' || !call.path.includes('/photos/')) return undefined
      writes += 1
      return writes === 20 ? new Response(null, { status: 503 }) : undefined
    } })
    const { step, tries } = engine()
    expect((await run(step)).photos).toEqual({ folder: FOLDER, files: 40, bytes: sum(files) })
    expect(tries.filter(name => name === 'copy photos, batch 1')).toHaveLength(2)
    // One write was refused, so one is sent twice.
    expect(s3.puts().filter(path => path.includes('/photos/'))).toHaveLength(41)
  })

  it('goes on from the last finished batch after a crash', async () => {
    const files = photos(120)
    const { live, reads } = fakeLive(files)
    const { s3 } = world({ live })
    const { step, kept } = engine()
    const crashing: WorkflowStep = { do: (name, config, work) => (name === 'copy photos, batch 3' ? new Promise(() => {}) : step.do(name, config, work)) }
    void run(crashing)
    await vi.waitFor(() => expect(kept.has('copy photos, batch 2')).toBe(true))
    reads.length = 0
    const again = engine(kept)
    expect((await run(again.step)).photos).toEqual({ folder: FOLDER, files: 120, bytes: sum(files) })
    expect(again.tries).toEqual(['copy photos, batch 3', 'tell the ops chat it worked'])
    expect(reads).toHaveLength(20)
    expect(s3.puts().filter(path => path.includes('/photos/'))).toHaveLength(120)
  })

  it('a photo gone halfway doesn\'t fail the run', async () => {
    const { live, objects } = fakeLive(photos(70))
    const last = [...objects.keys()].sort().at(-1)!
    const { messages } = world({ live: { list: live.list, get: async key => (key === last ? null : live.get(key)) } })
    expect((await run(engine().step)).photos.files).toBe(69)
    expect(messages[0]).toContain('69 photo files')
  })

  it('photos fail: the database\'s result is told as stored, then PHOTO BACKUP FAILED, and the run fails', async () => {
    const files = photos(3)
    const { s3, messages, order } = world({ live: fakeLive(files).live, intercept: call => (call.path.includes('/photos/') ? refused() : undefined) })
    const { step, tries } = engine()
    await expect(run(step)).rejects.toThrow('R2_UPLOAD_REFUSED (HTTP 403)')
    expect(s3.stored.get('angder-backups')!.has('daily/angder-2026-12-16.sql.age')).toBe(true)
    // A refused key isn't tried again.
    expect(tries.filter(name => name.startsWith('copy photos'))).toHaveLength(1)
    expect(order.filter(line => line !== 'photo')).toEqual(['database', '🟢 Angder backup stored', '🔴 PHOTO BACKUP FAILED'])
    expect(messages[0]).toContain('daily/angder-2026-12-16.sql.age: stored')
    expect(messages[0]).toContain('Photos: not complete, see PHOTO BACKUP FAILED.')
    expect(messages[1]).toContain('Reason: R2_UPLOAD_REFUSED (HTTP 403).')
    const everything = JSON.stringify([messages, logged])
    for (const secret of [...Object.keys(files), 'secret.webp', 'AccessDenied', BUCKET.BACKUP_R2_ENDPOINT, 'r2-secret', 'bot-token']) expect(everything).not.toContain(secret)
  })

  it('photos fail on an ordinary night: only their message is sent', async () => {
    const { messages } = world({ live: { list: async () => Promise.reject(new Error('menu/secret.webp')), get: async () => null } })
    await expect(run(engine().step, night, false)).rejects.toThrow('PHOTO_LIVE_READ_FAILED')
    expect(messages).toHaveLength(1)
    expect(messages[0]).toContain('PHOTO BACKUP FAILED')
    expect(messages[0]).not.toContain('Angder backup FAILED')
  })

  it('the database fails: its message goes first, unchanged, the photos are still copied, and the run fails', async () => {
    const files = photos(5)
    const { s3, messages, order } = world({ live: fakeLive(files).live, database: 'refused' })
    await expect(run(engine().step)).rejects.toThrow('D1_EXPORT_REFUSED (HTTP 403)')
    expect(order).toEqual(['🔴 Angder backup FAILED', ...Array.from({ length: 5 }, () => 'photo')])
    expect(messages).toHaveLength(1)
    expect(messages[0]).not.toMatch(/photo/i)
    expect([...s3.stored.get('angder-backups')!.keys()].sort()).toEqual(Object.keys(inFolder(files)).sort())
  })

  it('both fail: two messages, and the run fails with the database\'s reason', async () => {
    const { messages } = world({ live: fakeLive(photos(1)).live, database: 'refused', intercept: refused })
    await expect(run(engine().step)).rejects.toThrow('D1_EXPORT_REFUSED')
    expect(messages.map(text => text.split('\n')[0])).toEqual(['🔴 Angder backup FAILED', '🔴 PHOTO BACKUP FAILED'])
  })

  it('a setting only the database needs doesn\'t stop the photos; the bucket\'s key does', async () => {
    const first = world({ live: fakeLive(photos(2)).live, env: { D1_EXPORT_TOKEN: '' } })
    await expect(run(engine().step)).rejects.toThrow('SETTINGS_MISSING')
    expect(first.s3.puts()).toHaveLength(2)
    expect(first.messages).toHaveLength(1)

    const second = world({ live: fakeLive(photos(2)).live, env: { BACKUP_R2_SECRET_ACCESS_KEY: '' } })
    await expect(run(engine().step)).rejects.toThrow('SETTINGS_MISSING')
    expect(second.messages.map(text => text.split('\n')[0])).toEqual(['🔴 Angder backup FAILED', '🔴 PHOTO BACKUP FAILED'])
  })

  it('a wrong size fails the run at the end, after every other photo is copied', async () => {
    const files = photos(130)
    const first = Object.keys(files).sort()[0]!
    const { s3, messages } = world({ live: fakeLive(files).live, copies: inFolder({ [first]: 'x' }) })
    await expect(run(engine().step)).rejects.toThrow('PHOTO_SIZE_MISMATCH')
    expect(s3.stored.get('angder-backups')!.size).toBe(131)
    expect(messages[1]).toContain('Reason: PHOTO_SIZE_MISMATCH.')
  })
})
