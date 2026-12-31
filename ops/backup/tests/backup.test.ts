import { createClient } from '@libsql/client'
import { Decrypter, generateIdentity, identityToRecipient } from 'age-encryption'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { WorkflowStep } from 'cloudflare:workers'
import { downloadDump, encryptDump, exportDump, failureText, MAX_DUMP_BYTES, missingSettings, sendOps, storeCopy, successText } from '../src/backup'
import type { BackupEnv } from '../src/backup'
import { backupFailureReason, PermanentError } from '../src/backup-errors'
import { backupKeys } from '../src/backup-keys'
import { BackupWorkflow } from '../src/index'

// The nightly backup's steps (D225) with stand-ins for Cloudflare's API, the backup bucket and Telegram.

const env: BackupEnv = {
  D1_ACCOUNT_ID: 'prod-account',
  D1_DATABASE_ID: 'prod-db',
  D1_EXPORT_TOKEN: 'd1-secret-token',
  BACKUP_R2_ENDPOINT: 'https://backup-account.r2.cloudflarestorage.com/',
  BACKUP_R2_BUCKET: 'angder-backups',
  BACKUP_R2_ACCESS_KEY_ID: 'key-id',
  BACKUP_R2_SECRET_ACCESS_KEY: 'r2-secret',
  BACKUP_AGE_RECIPIENTS: 'age1unused',
  OPS_TELEGRAM_BOT_TOKEN: '123:bot-secret',
  OPS_TELEGRAM_CHAT_ID: '-100',
  // The photos have their own tests (photos.test.ts, D330).
  PHOTOS: { list: async () => ({ objects: [], truncated: false }), get: async () => null },
}
const SECRETS = ['d1-secret-token', 'r2-secret', '123:bot-secret']

vi.mock('cloudflare:workers', () => ({
  WorkflowEntrypoint: class {
    protected env = env
  },
}))
vi.mock('cloudflare:workflows', () => ({
  NonRetryableError: class extends Error {
    override name = 'NonRetryableError'
  },
}))

/** A fetch that answers `respond` and records each call. */
function stub(respond: (url: string, init?: RequestInit) => Response | Promise<Response>) {
  const calls: { url: string, init?: RequestInit }[] = []
  const fetchFn = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input)
    calls.push({ url, init })
    return respond(url, init)
  }) as unknown as typeof fetch
  return { fetchFn, calls }
}

const exportAnswer = (result: Record<string, unknown>) => Response.json({ success: true, errors: [], result })
const bytes = (text: string) => new TextEncoder().encode(text)
const PRIVATE_URL = 'https://dump.example/export.sql?signature=private-download-value'

function longResponse(status: number, headers?: HeadersInit) {
  const chunk = bytes(PRIVATE_URL.padEnd(4096, ' '))
  const cancel = vi.fn()
  const pull = vi.fn((controller: ReadableStreamDefaultController<Uint8Array>) => {
    if (pull.mock.calls.length > 8) controller.close()
    else controller.enqueue(chunk)
  })
  const body = new ReadableStream({ pull, cancel }, { highWaterMark: 0 })
  return { response: new Response(body, { status, headers }), pull, cancel }
}

describe('where a night\'s copy goes', () => {
  it('writes daily/ every night, by Cambodia\'s date', () => {
    // 2026-10-29 20:17 UTC is 2026-10-30 03:17 in Cambodia.
    expect(backupKeys(Date.parse('2026-10-29T20:17:00Z'))).toEqual(['daily/angder-2026-10-30.sql.age'])
  })

  it('also writes monthly/ on Cambodia\'s 1st, while UTC is still the month before', () => {
    expect(backupKeys(Date.parse('2026-10-31T20:17:00Z'))).toEqual(['daily/angder-2026-11-01.sql.age', 'monthly/angder-2026-11.sql.age'])
  })
})

describe('settings', () => {
  it('names what is missing, never a value', () => {
    expect(missingSettings(env)).toEqual([])
    const missing = missingSettings({ ...env, D1_EXPORT_TOKEN: ' ', BACKUP_AGE_RECIPIENTS: undefined })
    expect(missing).toEqual(['D1_EXPORT_TOKEN', 'BACKUP_AGE_RECIPIENTS'])
  })
})

describe('the export', () => {
  /** Waits nothing; counts the waits. */
  const noWait = () => {
    const waits: number[] = []
    const wait = async (ms: number) => {
      waits.push(ms)
    }
    return { waits, wait }
  }
  const body = (call: { init?: RequestInit }) => JSON.parse(String(call.init!.body)) as Record<string, unknown>

  /** Cloudflare's D1 polling contract: initial request gives a stable bookmark,
   * every request declares output_format, and completion nests the signed URL. */
  function d1(readyAfter: number) {
    const bookmark = 'bm-export-1'
    let asked = 0
    return stub((_url, init) => {
      const payload = JSON.parse(String(init!.body)) as Record<string, unknown>
      if (asked === 0) {
        if (payload.output_format !== 'polling' || 'current_bookmark' in payload)
          return exportAnswer({ status: 'error', error: 'Initial request incorrect' })
      }
      else if (payload.current_bookmark !== bookmark || payload.output_format !== 'polling') {
        return exportAnswer({ status: 'error', error: 'Polling request incorrect' })
      }
      asked += 1
      if (asked > readyAfter) return exportAnswer({ at_bookmark: bookmark, status: 'complete', result: { signed_url: 'https://dump.example/x.sql' } })
      return Response.json({ success: true, errors: [], result: { at_bookmark: bookmark, status: 'active', success: true } }, { status: 202 })
    })
  }

  it('starts one for production\'s database with the token', async () => {
    const { fetchFn, calls } = d1(0)
    expect(await exportDump(fetchFn, env, noWait())).toBe('https://dump.example/x.sql')
    expect(calls[0]!.url).toBe('https://api.cloudflare.com/client/v4/accounts/prod-account/d1/database/prod-db/export')
    expect(new Headers(calls[0]!.init!.headers).get('authorization')).toBe('Bearer d1-secret-token')
    expect(body(calls[0]!)).toEqual({ output_format: 'polling' })
  })

  it('polls with output_format and the stable bookmark until D1 gives its nested download address', async () => {
    const { fetchFn, calls } = d1(3)
    const { waits, wait } = noWait()
    expect(await exportDump(fetchFn, env, { wait })).toBe('https://dump.example/x.sql')
    expect(calls.map(body)).toEqual([
      { output_format: 'polling' },
      { output_format: 'polling', current_bookmark: 'bm-export-1' },
      { output_format: 'polling', current_bookmark: 'bm-export-1' },
      { output_format: 'polling', current_bookmark: 'bm-export-1' },
    ])
    expect(waits).toEqual([1000, 1000, 1000])
  })

  it('gives up after five minutes, as a failure the step retries with a new export', async () => {
    let clock = 0
    const { fetchFn } = stub(() => exportAnswer({ at_bookmark: 'bm-1', status: 'active' }))
    const wait = async (ms: number) => {
      clock += ms
    }
    const error = await exportDump(fetchFn, env, { wait, now: () => clock }).catch((e: Error) => e)
    expect(String(error)).toContain('D1_EXPORT_TIMEOUT')
    expect(error).not.toBeInstanceOf(PermanentError)
    expect(clock).toBe(5 * 60_000)
  })

  it('uses a fixed export refusal reason and status', async () => {
    const { fetchFn } = stub(() => Response.json({ success: false, errors: [{ code: 10000, message: PRIVATE_URL }] }, { status: 403 }))
    const error = await exportDump(fetchFn, env, noWait()).catch((e: Error) => e)
    expect(String(error)).toContain('D1_EXPORT_REFUSED (HTTP 403)')
    for (const secret of SECRETS) expect(String(error)).not.toContain(secret)
  })

  it('fails on an answer that isn\'t Cloudflare\'s JSON', async () => {
    const { fetchFn } = stub(() => new Response('<html>Bad gateway</html>', { status: 502 }))
    await expect(exportDump(fetchFn, env, noWait())).rejects.toThrow('D1_EXPORT_REQUEST_FAILED (HTTP 502)')
  })

  it('fails when D1 reports the export failed, or forgot it, or gives no bookmark', async () => {
    await expect(exportDump(stub(() => exportAnswer({ status: 'error', error: 'Database too busy' })).fetchFn, env, noWait())).rejects.toThrow('D1_EXPORT_TASK_FAILED')
    await expect(exportDump(stub(() => exportAnswer({ error: 'Not currently exporting anything.' })).fetchFn, env, noWait())).rejects.toThrow('D1_EXPORT_TASK_FAILED')
    await expect(exportDump(stub(() => exportAnswer({ status: 'error' })).fetchFn, env, noWait())).rejects.toThrow('D1_EXPORT_TASK_FAILED')
    await expect(exportDump(stub(() => exportAnswer({ status: 'complete' })).fetchFn, env, noWait())).rejects.toThrow('D1_EXPORT_RESPONSE_INVALID')
    await expect(exportDump(stub(() => exportAnswer({ status: 'active' })).fetchFn, env, noWait())).rejects.toThrow('D1_EXPORT_RESPONSE_INVALID')
  })

  it('rejects malformed envelopes and task fields without a TypeError', async () => {
    const malformed: unknown[] = [
      null, [], 'ok', { success: 'true', result: {} }, { success: true, result: [] },
      { success: false, errors: 'not an array' }, { success: false, errors: [null, { message: 7 }] },
      ...[
        { status: 1 }, { status: 'queued', at_bookmark: 'bm' },
        { status: 'active', at_bookmark: 7 }, { status: 'active', at_bookmark: ' ' },
        { status: 'active', at_bookmark: 'bm', error: {} },
        { status: 'complete', result: [] }, { status: 'complete', result: { signed_url: 7 } },
        { status: 'complete', result: { signed_url: ' ' } },
        { status: 'complete', success: 'true', result: { signed_url: 'https://dump.example/x.sql' } },
      ].map(result => ({ success: true, result })),
    ]
    for (const payload of malformed) {
      const error = await exportDump(stub(() => Response.json(payload)).fetchFn, env, noWait()).catch((e: Error) => e)
      expect(error).toBeInstanceOf(Error)
      expect(error).not.toBeInstanceOf(TypeError)
      expect(error).not.toBeInstanceOf(PermanentError)
    }
  })

  it('rejects a failed task even if it includes a completed URL', async () => {
    const { fetchFn } = stub(() => exportAnswer({ success: false, status: 'complete', result: { signed_url: 'https://dump.example/x.sql' } }))
    await expect(exportDump(fetchFn, env, noWait())).rejects.toThrow('D1_EXPORT_TASK_FAILED')
  })

  it('rejects the tutorial\'s flat URL instead of accepting an incomplete contract', async () => {
    await expect(exportDump(stub(() => exportAnswer({ status: 'complete', signed_url: 'https://dump.example/x.sql' })).fetchFn, env, noWait())).rejects.toThrow('D1_EXPORT_RESPONSE_INVALID')
  })

  it('propagates a mid-poll failure and starts a fresh export on the next attempt', async () => {
    let attempt = 0
    const { fetchFn, calls } = stub((_url, init) => {
      const payload = JSON.parse(String(init!.body)) as Record<string, unknown>
      if (!payload.current_bookmark) {
        attempt += 1
        return exportAnswer({ status: 'active', at_bookmark: 'bm-' + attempt })
      }
      if (attempt === 1) return exportAnswer({ status: 'error', error: 'Not currently exporting anything.' })
      return exportAnswer({ status: 'complete', result: { signed_url: 'https://dump.example/retry.sql' } })
    })
    await expect(exportDump(fetchFn, env, noWait())).rejects.toThrow('D1_EXPORT_TASK_FAILED')
    expect(await exportDump(fetchFn, env, noWait())).toBe('https://dump.example/retry.sql')
    expect(calls.map(body)).toEqual([
      { output_format: 'polling' }, { output_format: 'polling', current_bookmark: 'bm-1' },
      { output_format: 'polling' }, { output_format: 'polling', current_bookmark: 'bm-2' },
    ])
  })

  it('does not reuse a bookmark after a lost poll response', async () => {
    let requests = 0
    const { fetchFn, calls } = stub(() => {
      requests += 1
      if (requests === 2) throw new DOMException('connection interrupted', 'AbortError')
      if (requests === 1) return exportAnswer({ status: 'active', at_bookmark: 'old-export' })
      return exportAnswer({ status: 'complete', result: { signed_url: 'https://dump.example/new.sql' } })
    })
    await expect(exportDump(fetchFn, env, noWait())).rejects.toThrow('D1_EXPORT_REQUEST_FAILED')
    expect(await exportDump(fetchFn, env, noWait())).toBe('https://dump.example/new.sql')
    expect(body(calls[2]!)).toEqual({ output_format: 'polling' })
  })

  it('does not poll after a suspended wait has passed the export deadline', async () => {
    let clock = 0
    const { fetchFn, calls } = d1(5)
    const wait = async () => {
      clock = 6 * 60_000
    }
    await expect(exportDump(fetchFn, env, { wait, now: () => clock })).rejects.toThrow('D1_EXPORT_TIMEOUT')
    expect(calls).toHaveLength(1)
  })
})

describe('the dump', () => {
  it('downloads it whole', async () => {
    const { fetchFn } = stub(() => new Response('CREATE TABLE t (id);\nINSERT INTO t VALUES (1);'))
    expect(new TextDecoder().decode(await downloadDump(fetchFn, 'https://dump.example/x.sql'))).toBe('CREATE TABLE t (id);\nINSERT INTO t VALUES (1);')
  })

  it('refuses one larger than it holds in memory, by its stated length or as it streams', async () => {
    const stated = stub(() => new Response('x', { headers: { 'content-length': String(MAX_DUMP_BYTES + 1) } }))
    await expect(downloadDump(stated.fetchFn, 'u')).rejects.toThrow('DUMP_TOO_LARGE')
    // No stated length, and 2 MB more than the limit.
    const chunk = new Uint8Array(1024 * 1024)
    let sent = 0
    const tooLong = new ReadableStream<Uint8Array>({
      pull(controller) {
        if (sent >= MAX_DUMP_BYTES + 2 * chunk.byteLength) return controller.close()
        sent += chunk.byteLength
        controller.enqueue(chunk)
      },
    })
    const streamed = stub(() => new Response(tooLong))
    // Compared as text: a wrongly accepted 42 MB dump would be too big to print in the failure.
    const outcome = await downloadDump(streamed.fetchFn, 'u').then(dump => `accepted ${dump.byteLength} bytes`, (error: Error) => error.message)
    expect(outcome).toContain('DUMP_TOO_LARGE')
    expect(sent).toBeLessThanOrEqual(MAX_DUMP_BYTES + 2 * chunk.byteLength)
  })

  it('fails on an empty dump or a failed download', async () => {
    await expect(downloadDump(stub(() => new Response('')).fetchFn, 'u')).rejects.toThrow('DUMP_EMPTY')
    await expect(downloadDump(stub(() => new Response('gone', { status: 404 })).fetchFn, 'u')).rejects.toThrow('HTTP 404')
  })
})

describe('encryption', () => {
  it('only the listed keys can read a copy, and every one of them can', async () => {
    const owner = await generateIdentity()
    const spare = await generateIdentity()
    const stranger = await generateIdentity()
    const dump = bytes('INSERT INTO orders VALUES (\'order-1\', 1250);')
    const encrypted = await encryptDump(dump, ` ${await identityToRecipient(owner)},\n${await identityToRecipient(spare)} `)
    expect(new TextDecoder().decode(encrypted)).not.toContain('order-1')
    for (const identity of [owner, spare]) {
      const decrypter = new Decrypter()
      decrypter.addIdentity(identity)
      expect(await decrypter.decrypt(encrypted, 'text')).toBe('INSERT INTO orders VALUES (\'order-1\', 1250);')
    }
    const wrong = new Decrypter()
    wrong.addIdentity(stranger)
    await expect(wrong.decrypt(encrypted)).rejects.toThrow()
  })

  it('refuses to run without a public key', async () => {
    await expect(encryptDump(bytes('x'), ' , ')).rejects.toThrow('AGE_RECIPIENT_INVALID')
  })
})

describe('storing a copy', () => {
  const body = new Uint8Array([1, 2, 3])

  it('puts it in the backup bucket, never over an existing key', async () => {
    const { fetchFn, calls } = stub(() => new Response(null, { status: 200 }))
    expect(await storeCopy(fetchFn, env, 'daily/angder-2026-10-30.sql.age', body)).toBe('stored')
    expect(calls[0]!.url).toBe('https://backup-account.r2.cloudflarestorage.com/angder-backups/daily/angder-2026-10-30.sql.age')
    expect(calls[0]!.init!.method).toBe('PUT')
    expect(new Headers(calls[0]!.init!.headers).get('if-none-match')).toBe('*')
  })

  it('treats a copy already there as done: the key exists (412) or the lock keeps it (409)', async () => {
    expect(await storeCopy(stub(() => new Response('<Error><Code>PreconditionFailed</Code></Error>', { status: 412 })).fetchFn, env, 'k', body)).toBe('exists')
    expect(await storeCopy(stub(() => new Response('<Error><Code>ObjectLockedByBucketPolicy</Code></Error>', { status: 409 })).fetchFn, env, 'k', body)).toBe('exists')
  })

  it('fails on any other refusal', async () => {
    await expect(storeCopy(stub(() => new Response('<Error><Code>OperationAborted</Code></Error>', { status: 409 })).fetchFn, env, 'k', body)).rejects.toThrow('HTTP 409')
    const conflicting = stub(() => new Response('<Error><Code>OperationAborted</Code><Message>ObjectLockedByBucketPolicy</Message></Error>', { status: 409 }))
    await expect(storeCopy(conflicting.fetchFn, env, 'k', body)).rejects.toThrow('R2_UPLOAD_FAILED (HTTP 409)')
    await expect(storeCopy(stub(() => new Response('<Error><Code>AccessDenied</Code></Error>', { status: 403 })).fetchFn, env, 'k', body)).rejects.toThrow('R2_UPLOAD_REFUSED (HTTP 403)')
  })
})

describe('failures no retry can fix end the run at once (D227)', () => {
  const body = new Uint8Array([1, 2, 3])
  const refused = (status: number, text = '<Error><Code>X</Code></Error>') => stub(() => new Response(text, { status })).fetchFn
  const exportRefused = (status: number) => stub(() => Response.json({ success: false, errors: [{ message: 'refused' }] }, { status })).fetchFn

  it('a refused export token, account or request is permanent; a busy or failing service retries', async () => {
    for (const status of [400, 401, 403, 404]) {
      await expect(exportDump(exportRefused(status), env), String(status)).rejects.toBeInstanceOf(PermanentError)
    }
    for (const status of [429, 500, 502, 503]) {
      const error = await exportDump(exportRefused(status), env).catch((e: Error) => e)
      expect(error, String(status)).toBeInstanceOf(Error)
      expect(error, String(status)).not.toBeInstanceOf(PermanentError)
    }
    // An answer that isn't ok but says nothing about the request (D1's own failure) retries too.
    await expect(exportDump(stub(() => exportAnswer({ error: 'internal' })).fetchFn, env)).rejects.not.toBeInstanceOf(PermanentError)
  })

  it('a refused bucket key, signature or bucket is permanent; anything else from R2 retries', async () => {
    for (const [status, code] of [[403, 'AccessDenied'], [403, 'SignatureDoesNotMatch'], [403, 'InvalidAccessKeyId'], [404, 'NoSuchBucket'], [400, 'InvalidArgument']] as const) {
      const error = await storeCopy(refused(status, `<Error><Code>${code}</Code></Error>`), env, 'k', body).catch((e: Error) => e)
      expect(error, code).toBeInstanceOf(PermanentError)
      expect(String(error), code).toContain(`R2_UPLOAD_REFUSED (HTTP ${status})`)
    }
    for (const status of [409, 429, 500, 503]) {
      await expect(storeCopy(refused(status), env, 'k', body), String(status)).rejects.not.toBeInstanceOf(PermanentError)
    }
  })

  it('a public key that isn\'t one, or none, is permanent, and says which setting', async () => {
    const error = await encryptDump(bytes('x'), 'age1notakey').catch((e: Error) => e)
    expect(error).toBeInstanceOf(PermanentError)
    expect(backupFailureReason(error)).toContain('BACKUP_AGE_RECIPIENTS')
    await expect(encryptDump(bytes('x'), ' ')).rejects.toBeInstanceOf(PermanentError)
  })

  it('the FAILED message gives the reason without the Workflow\'s NonRetryableError prefix', () => {
    const text = failureText(new Error('NonRetryableError: D1_EXPORT_REFUSED (HTTP 403)'), Date.UTC(2026, 9, 30, 2, 12))
    expect(text).toContain('Reason: D1_EXPORT_REFUSED (HTTP 403). D1 refused')
    expect(text).not.toContain('NonRetryableError')
  })

  it('a dump too big for memory is permanent; a failed or empty download retries (the next try exports again)', async () => {
    const big = stub(() => new Response('x', { headers: { 'content-length': String(MAX_DUMP_BYTES + 1) } })).fetchFn
    await expect(downloadDump(big, 'https://dump')).rejects.toBeInstanceOf(PermanentError)
    await expect(downloadDump(refused(403), 'https://dump')).rejects.not.toBeInstanceOf(PermanentError)
    await expect(downloadDump(stub(() => new Response('')).fetchFn, 'https://dump')).rejects.not.toBeInstanceOf(PermanentError)
  })
})

describe('the ops chat', () => {
  it('sends to the ops chat with its bot', async () => {
    const { fetchFn, calls } = stub(() => Response.json({ ok: true }))
    await sendOps(fetchFn, env, 'hello')
    expect(calls[0]!.url).toBe('https://api.telegram.org/bot123:bot-secret/sendMessage')
    expect(JSON.parse(String(calls[0]!.init!.body))).toMatchObject({ chat_id: '-100', text: 'hello' })
  })

  it('throws a fixed Telegram failure reason and status so the Workflow can retry', async () => {
    const { fetchFn } = stub(() => Response.json({ ok: false, description: 'Bad Request: chat not found' }, { status: 400 }))
    const error = await sendOps(fetchFn, env, 'hello').catch((e: Error) => e)
    expect(String(error)).toContain('TELEGRAM_NOTIFICATION_FAILED (HTTP 400)')
    for (const secret of SECRETS) expect(String(error)).not.toContain(secret)
  })

  it('says what failed and where to look, with no secret', () => {
    const text = failureText(new Error('D1_EXPORT_REFUSED (HTTP 403)'), Date.parse('2026-10-29T20:17:00Z'))
    expect(text).toContain('Angder backup FAILED')
    expect(text).toContain('2026-10-30 03:17 Cambodia time')
    expect(text).toContain('D1_EXPORT_REFUSED (HTTP 403)')
    expect(text).toContain('docs/server/operations.md → Backups and restore')
    for (const secret of SECRETS) expect(text).not.toContain(secret)
  })

  it('drops arbitrary exception text, including a valid code followed by private data', () => {
    for (const error of [new Error(PRIVATE_URL), `D1_EXPORT_REFUSED (HTTP 403): ${PRIVATE_URL}`]) {
      expect(failureText(error, 0)).toContain('Reason: BACKUP_UNEXPECTED.')
      expect(failureText(error, 0)).not.toContain(PRIVATE_URL)
    }
  })

  it('reports a stored copy, and on Mondays that backups are still running', () => {
    const backup = { keys: ['daily/angder-2026-11-02.sql.age', 'monthly/angder-2026-11.sql.age'], bytes: 12_800, results: ['stored', 'exists'] as const }
    const photos = { folder: 'photos/2026-11', files: 812, bytes: 5 * 1024 ** 3 }
    const report = successText({ ...backup, results: [...backup.results] }, photos, false)
    expect(report).toContain('Angder backup stored')
    expect(report).toContain('daily/angder-2026-11-02.sql.age: stored (12.5 KB)')
    expect(report).toContain('monthly/angder-2026-11.sql.age: already there')
    expect(report).toContain('photos/2026-11: 812 photo files (5.0 GB)')
    expect(successText({ ...backup, results: [...backup.results] }, photos, true)).toContain('a missing one means the backup has stopped')
  })
})

describe('provider response limits and private diagnostics', () => {
  it('cancels oversized D1 metadata before reading a body with an excessive declared length', async () => {
    const { response, pull, cancel } = longResponse(200, { 'content-length': String(16 * 1024 + 1) })
    await expect(exportDump(stub(() => response).fetchFn, env)).rejects.toThrow('D1_EXPORT_RESPONSE_INVALID (HTTP 200)')
    expect(pull).not.toHaveBeenCalled()
    expect(cancel).toHaveBeenCalledOnce()
  })

  it('stops streaming oversized D1 metadata and R2 conflict replies at the byte cap', async () => {
    const d1 = longResponse(200)
    const bucket = longResponse(409)
    await expect(exportDump(stub(() => d1.response).fetchFn, env)).rejects.toThrow('D1_EXPORT_RESPONSE_INVALID (HTTP 200)')
    await expect(storeCopy(stub(() => bucket.response).fetchFn, env, 'k', bytes('x'))).rejects.toThrow('R2_UPLOAD_FAILED (HTTP 409)')
    for (const { pull, cancel } of [d1, bucket]) {
      expect(pull).toHaveBeenCalledTimes(5)
      expect(cancel).toHaveBeenCalledOnce()
    }
  })

  it('skips provider bodies when the response status is enough to classify the failure', async () => {
    const d1 = longResponse(403)
    const bucket = longResponse(403)
    const telegram = longResponse(400)
    await expect(exportDump(stub(() => d1.response).fetchFn, env)).rejects.toThrow('D1_EXPORT_REFUSED (HTTP 403)')
    await expect(storeCopy(stub(() => bucket.response).fetchFn, env, 'k', bytes('x'))).rejects.toThrow('R2_UPLOAD_REFUSED (HTTP 403)')
    await expect(sendOps(stub(() => telegram.response).fetchFn, env, 'alert')).rejects.toThrow('TELEGRAM_NOTIFICATION_FAILED (HTTP 400)')
    for (const { pull, cancel } of [d1, bucket, telegram]) {
      expect(pull).not.toHaveBeenCalled()
      expect(cancel).toHaveBeenCalledOnce()
    }
  })

  it('omits provider text and signed URLs from the task and fetch failures', async () => {
    const fetchFault = stub(() => {
      throw new Error(PRIVATE_URL)
    }).fetchFn
    const taskFault = stub(() => exportAnswer({ status: 'error', error: PRIVATE_URL })).fetchFn
    await expect(exportDump(taskFault, env)).rejects.toHaveProperty('message', 'D1_EXPORT_TASK_FAILED')
    await expect(exportDump(fetchFault, env)).rejects.toHaveProperty('message', 'D1_EXPORT_REQUEST_FAILED')
    await expect(downloadDump(fetchFault, PRIVATE_URL)).rejects.toHaveProperty('message', 'DUMP_DOWNLOAD_FAILED')
    await expect(storeCopy(fetchFault, env, 'k', bytes('x'))).rejects.toHaveProperty('message', 'R2_UPLOAD_FAILED')
    await expect(sendOps(fetchFault, env, 'alert')).rejects.toHaveProperty('message', 'TELEGRAM_NOTIFICATION_FAILED')
  })
})

describe('the backup Workflow failure path', () => {
  afterEach(() => {
    vi.unstubAllGlobals()
    vi.restoreAllMocks()
  })

  it.each([true, false])('keeps a permanent refusal safe across the step, logs and Ops alert (Telegram accepts: %s)', async (accepted) => {
    const write = vi.spyOn(console, 'error').mockImplementation(() => {})
    const { fetchFn, calls } = stub(url => url.endsWith('/export')
      ? Response.json({ success: false, errors: [{ code: 10000, message: PRIVATE_URL }] }, { status: 403 })
      : url.includes('list-type=2')
        ? new Response('<ListBucketResult><IsTruncated>false</IsTruncated></ListBucketResult>')
        : Response.json({ ok: accepted, description: PRIVATE_URL }, { status: accepted ? 200 : 400 }))
    vi.stubGlobal('fetch', fetchFn)
    const step: WorkflowStep = {
      async do(name, _config, run) {
        try {
          return await run()
        }
        catch (error) {
          const serialized = String(error)
          if (name === 'export, encrypt and store') expect(serialized).toBe('NonRetryableError: D1_EXPORT_REFUSED (HTTP 403)')
          else expect(serialized).toBe('Error: TELEGRAM_NOTIFICATION_FAILED (HTTP 400)')
          // The engine may deliver a serialized step error to the Workflow's catch.
          throw new Error(serialized, { cause: error })
        }
      },
    }
    const event = { timestamp: new Date('2026-12-04T00:00:00Z'), instanceId: 'fixture', payload: undefined }
    const failed = await new BackupWorkflow().run(event, step).catch((error: unknown) => error)
    expect(failed).toMatchObject({ message: 'D1_EXPORT_REFUSED (HTTP 403). D1 refused the export request. Check the database, export token and permissions.' })
    expect(failed).not.toHaveProperty('cause')
    // The failure is told before the photo part's first request, its list (D330).
    expect(calls.map(call => new URL(call.url).hostname)).toEqual(['api.cloudflare.com', 'api.telegram.org', 'backup-account.r2.cloudflarestorage.com'])
    const alert = JSON.parse(String(calls[1]?.init?.body)) as { text: string }
    expect(alert.text).toContain('Reason: D1_EXPORT_REFUSED (HTTP 403). D1 refused')
    expect(write).toHaveBeenCalledTimes(accepted ? 1 : 2)
    for (const secret of [...SECRETS, PRIVATE_URL]) {
      expect(alert.text).not.toContain(secret)
      expect(JSON.stringify(write.mock.calls)).not.toContain(secret)
    }
  })
})

describe('synthetic backup recovery (mocked HTTP, real age and SQLite)', () => {
  it('decrypts the first stored copy into a separate test database after an upload response is lost', async () => {
    const identity = await generateIdentity()
    const recipient = await identityToRecipient(identity)
    const sql = 'CREATE TABLE orders (id TEXT PRIMARY KEY, tenant_id TEXT NOT NULL, total_cents INTEGER NOT NULL);\nINSERT INTO orders VALUES (\'one\', \'cafe-a\', 1250), (\'two\', \'cafe-b\', 700);'
    const { fetchFn } = stub(url => url.endsWith('/export')
      ? exportAnswer({ success: true, status: 'complete', result: { signed_url: 'https://dump.example/fixture.sql' } })
      : new Response(sql))
    const dump = await downloadDump(fetchFn, await exportDump(fetchFn, env))
    const encrypted = await encryptDump(dump, recipient)
    let stored: Uint8Array<ArrayBuffer> | undefined
    const upload = vi.fn(async (_url: string, init: RequestInit) => {
      expect(new Headers(init.headers).get('if-none-match')).toBe('*')
      if (stored) return new Response(null, { status: 412 })
      stored = (init.body as Uint8Array<ArrayBuffer>).slice()
      throw new Error('upload response lost after storage')
    })
    const key = backupKeys(Date.parse('2026-11-03T20:17:00Z'))[0]!
    await expect(storeCopy(upload, env, key, encrypted)).rejects.toThrow('R2_UPLOAD_FAILED')
    // A retry encrypts afresh; the original object must survive.
    expect(await storeCopy(upload, env, key, await encryptDump(dump, recipient))).toBe('exists')
    expect(stored).toEqual(encrypted)
    const decrypter = new Decrypter()
    decrypter.addIdentity(identity)
    const restoredSql = await decrypter.decrypt(stored!, 'text')
    expect(restoredSql).toBe(sql)
    const restored = createClient({ url: 'file::memory:' })
    try {
      await restored.executeMultiple(restoredSql)
      expect((await restored.execute('SELECT id, tenant_id, total_cents FROM orders ORDER BY id')).rows).toMatchObject([
        { id: 'one', tenant_id: 'cafe-a', total_cents: 1250 },
        { id: 'two', tenant_id: 'cafe-b', total_cents: 700 },
      ])
      expect((await restored.execute('PRAGMA integrity_check')).rows[0]!.integrity_check).toBe('ok')
    }
    finally {
      restored.close()
    }
  })
})
