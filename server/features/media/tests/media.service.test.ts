import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import { IMAGE_MAX_BYTES, IMAGE_MAX_PIXELS, IMAGE_MAX_SIDE } from '#shared/contracts/media'
import type { Actor } from '#server/features/identity'
import { auditEvents } from '#server/features/platform/platform.schema'
import { mediaAssets, mediaObjectDeletions } from '#server/features/media/media.schema'
import { attachStatements, purgeExpiredUploads, releaseStatement, uploadImage } from '#server/features/media/media.service'
import type { ObjectStore } from '#server/features/media/media.service'
import { sniffImageType } from '#server/features/media/media.rules'
import { createTestDb, ensureTenant, TEST_TENANT } from '#server/tests/support/db'
import { expectApiError } from '#server/tests/support/failure'
import type { Db } from '#server/utils/batch'
import { isStaleWrite } from '#server/utils/batch'
import { jpegBytes, pngBytes, webpBytes } from '#server/tests/support/images'
import { interleaved } from '#server/tests/support/interleave'

let db: Db
const actor: Actor = { userId: 'admin-1', tenantId: TEST_TENANT, role: 'owner', requestId: 'req-1' }

/** An object store in memory, that can be told to fail. */
function memoryStore() {
  const objects = new Map<string, { body: Uint8Array, contentType: string }>()
  const store = {
    objects,
    failPut: false,
    failDel: false,
    async put(key: string, body: Uint8Array, options: { contentType: string }) {
      if (store.failPut) throw new Error('R2 unavailable')
      objects.set(key, { body, contentType: options.contentType })
    },
    async del(key: string) {
      if (store.failDel) throw new Error('R2 unavailable')
      objects.delete(key)
    },
  }
  return store satisfies ObjectStore
}
let store: ReturnType<typeof memoryStore>

const PNG = pngBytes()
const JPEG = jpegBytes()
const WEBP = webpBytes()

beforeEach(async () => {
  db = await createTestDb()
  await ensureTenant(db)
  store = memoryStore()
})

const upload = (type: string, data: Uint8Array) => uploadImage(db, store, actor, { type, data: data as Uint8Array<ArrayBuffer> })
const rowOf = async (id: string) => (await db.select().from(mediaAssets).where(eq(mediaAssets.id, id)))[0]

/** Moves an asset's state time back by `hours`. */
async function age(id: string, hours: number) {
  const row = await rowOf(id)
  await db.update(mediaAssets).set({ stateChangedAt: new Date(row!.stateChangedAt.getTime() - hours * 3_600_000) }).where(eq(mediaAssets.id, id))
}

describe('uploading', () => {
  it('stores a PNG under a server-chosen key, records it as temporary, and audits it', async () => {
    const asset = await upload('image/png', PNG)
    expect(asset).toMatchObject({ mimeType: 'image/png', byteSize: PNG.length, url: expect.stringMatching(/^\/media\/t\/tenant-1\/menu\/[0-9a-f-]{36}\.png$/) })
    const key = asset.url.replace('/media/', '')
    expect(store.objects.get(key)).toMatchObject({ contentType: 'image/png' })
    expect(await rowOf(asset.id)).toMatchObject({ state: 'temporary', uploadedBy: 'admin-1', sha256: expect.stringMatching(/^[0-9a-f]{64}$/) })
    const [audit] = await db.select().from(auditEvents).where(eq(auditEvents.targetId, asset.id))
    expect(audit).toMatchObject({ action: 'media.asset.upload', actorId: 'admin-1', requestId: 'req-1' })
  })

  it('knows JPEG and WebP by their bytes', async () => {
    await expect(upload('image/jpeg', JPEG)).resolves.toMatchObject({ mimeType: 'image/jpeg' })
    await expect(upload('image/webp', WEBP)).resolves.toMatchObject({ mimeType: 'image/webp' })
  })

  it('refuses a file whose bytes aren\'t the image it claims to be, and stores nothing', async () => {
    const svg = new TextEncoder().encode('<svg xmlns="http://www.w3.org/2000/svg" onload="alert(1)"/>')
    await expectApiError(() => upload('image/png', svg), 415, 'UNSUPPORTED_MEDIA')
    await expectApiError(() => upload('image/svg+xml', svg), 415, 'UNSUPPORTED_MEDIA')
    await expectApiError(() => upload('image/jpeg', PNG), 415, 'UNSUPPORTED_MEDIA')
    await expectApiError(() => upload('text/html', PNG), 415, 'UNSUPPORTED_MEDIA')
    expect(store.objects.size).toBe(0)
    expect(await db.select().from(mediaAssets)).toEqual([])
  })

  it('refuses an empty file, a missing one, and one over 5 MB', async () => {
    await expectApiError(() => upload('image/png', new Uint8Array()), 400, 'VALIDATION_FAILED')
    await expectApiError(() => uploadImage(db, store, actor, undefined), 400, 'VALIDATION_FAILED')
    const big = new Uint8Array(IMAGE_MAX_BYTES + 1)
    big.set(PNG)
    await expectApiError(() => upload('image/png', big), 413, 'PAYLOAD_TOO_LARGE')
    expect(store.objects.size).toBe(0)
  })

  it.each([
    ['a 48 megapixel photo', jpegBytes(8064, 6048)],
    ['a 50 megapixel photo', jpegBytes(8192, 6144)],
    ['a wide panorama', jpegBytes(16_382, 3_900)],
    ['the longest side', pngBytes(IMAGE_MAX_SIDE, 1)],
    ['one pixel', webpBytes(1, 1)],
  ])('takes %s', async (_, data) => {
    await expect(upload(sniffImageType(data)!, data)).resolves.toMatchObject({ byteSize: data.length })
  })

  it.each([
    ['too wide', pngBytes(IMAGE_MAX_SIDE + 1, 1)],
    ['too high', jpegBytes(1, IMAGE_MAX_SIDE + 1)],
    ['too large in all', webpBytes(10_000, IMAGE_MAX_PIXELS / 10_000 + 1)],
  ])('refuses an image that is %s, says the limits, and stores nothing', async (_, data) => {
    await expectApiError(() => upload(sniffImageType(data)!, data), 400, 'VALIDATION_FAILED', ['file'], 'This image has too many pixels. Use one of at most 16,384 px on each side and 67 megapixels.')
    expect(store.objects.size).toBe(0)
    expect(await db.select().from(mediaAssets)).toEqual([])
  })

  it.each([
    ['a PNG cut after its first bytes', PNG.slice(0, 12)],
    ['a PNG without its header chunk', new Uint8Array([...PNG.slice(0, 12), ...new Uint8Array(20)])],
    ['a PNG of no width', pngBytes(0, 10)],
    ['a JPEG without a frame', JPEG.slice(0, 8)],
    ['a WebP of an unknown kind', new Uint8Array([...WEBP.slice(0, 12), ...new Uint8Array(20)])],
  ])('refuses %s with a clear message, and stores nothing', async (_, data) => {
    await expectApiError(() => upload(sniffImageType(data)!, data), 400, 'VALIDATION_FAILED', ['file'], 'This image can\'t be read. Try another one, or save it again as JPEG or PNG.')
    expect(store.objects.size).toBe(0)
  })

  it('removes the object again when the row can\'t be written', async () => {
    let batches = 0
    const broken = new Proxy(db, {
      get(target, key, receiver) {
        if (key === 'batch') {
          return async (statements: Parameters<Db['batch']>[0]) => {
            batches++
            // The first batch makes provisional keys durable; fail the asset commit after R2 put.
            if (batches === 2) {
              expect(store.objects.size).toBe(1)
              throw new Error('D1 unavailable')
            }
            return target.batch(statements)
          }
        }
        return Reflect.get(target, key, receiver)
      },
    })
    await expect(uploadImage(broken, store, actor, { type: 'image/png', data: PNG as Uint8Array<ArrayBuffer> })).rejects.toThrow('D1 unavailable')
    expect(store.objects.size).toBe(0)
  })

  it('writes no row when the object can\'t be stored', async () => {
    store.failPut = true
    await expect(upload('image/png', PNG)).rejects.toThrow('R2 unavailable')
    expect(await db.select().from(mediaAssets)).toEqual([])
  })
})

describe('attaching and releasing', () => {
  it('attaches a temporary upload in the caller\'s batch, once', async () => {
    const asset = await upload('image/png', PNG)
    await db.batch(await attachStatements(db, TEST_TENANT, asset.id) as never)
    expect(await rowOf(asset.id)).toMatchObject({ state: 'attached' })
    // Already used by a record: not available to a second one.
    await expectApiError(() => attachStatements(db, TEST_TENANT, asset.id), 422, 'MEDIA_NOT_AVAILABLE')
  })

  it('lets only one of two records that checked at the same time attach the upload', async () => {
    const asset = await upload('image/png', PNG)
    // Both pass the check before either writes.
    const first = await attachStatements(db, TEST_TENANT, asset.id)
    const second = await attachStatements(db, TEST_TENANT, asset.id)
    await db.batch(first as never)
    const error = await db.batch(second as never).catch(e => e)
    expect(isStaleWrite(error)).toBe(true)
  })

  it('refuses an unknown upload, naming the caller\'s field', async () => {
    const error = await attachStatements(db, TEST_TENANT, '01a0e2a0-0000-7000-8000-000000000000', 'image').catch(e => e)
    expect(error).toMatchObject({ statusCode: 422, data: { code: 'MEDIA_NOT_AVAILABLE', fieldErrors: { image: expect.any(Array) } } })
  })

  it('fails the caller\'s batch when the upload is cleaned up between the check and the write', async () => {
    const asset = await upload('image/png', PNG)
    const statements = await attachStatements(db, TEST_TENANT, asset.id)
    await age(asset.id, 25)
    await purgeExpiredUploads(db, store)
    const error = await db.batch(statements as never).catch(e => e)
    expect(isStaleWrite(error)).toBe(true)
  })

  it('releasing makes it temporary again, and its 24 hours start then', async () => {
    const asset = await upload('image/png', PNG)
    await db.batch(await attachStatements(db, TEST_TENANT, asset.id) as never)
    await age(asset.id, 48)
    await db.batch([releaseStatement(db, TEST_TENANT, asset.id)])
    expect(await rowOf(asset.id)).toMatchObject({ state: 'temporary' })
    expect(await purgeExpiredUploads(db, store)).toMatchObject({ deleted: 0 })
  })
})

describe('purging', () => {
  it('deletes uploads unused for 24 hours, row and object; keeps newer and attached ones', async () => {
    const old = await upload('image/png', PNG)
    const fresh = await upload('image/png', PNG)
    const used = await upload('image/png', PNG)
    await db.batch(await attachStatements(db, TEST_TENANT, used.id) as never)
    await age(old.id, 25)
    await age(fresh.id, 23)
    await age(used.id, 72)

    expect(await purgeExpiredUploads(db, store)).toEqual({ deleted: 1, kept: 0, objectErrors: [] })
    expect(await rowOf(old.id)).toBeUndefined()
    expect(store.objects.has(old.url.replace('/media/', ''))).toBe(false)
    expect(await rowOf(fresh.id)).toBeDefined()
    expect(await rowOf(used.id)).toBeDefined()
    expect(store.objects.size).toBe(2)
    // Running again changes nothing.
    expect(await purgeExpiredUploads(db, store)).toEqual({ deleted: 0, kept: 0, objectErrors: [] })
  })

  it('keeps an upload attached between being found and being deleted', async () => {
    const asset = await upload('image/png', PNG)
    await age(asset.id, 25)
    // The purge finds it; then a record attaches it, just before the purge's delete runs.
    let attachedMeanwhile = false
    const racing = interleaved(db, async () => {
      attachedMeanwhile = true
      await db.batch(await attachStatements(db, TEST_TENANT, asset.id) as never)
    })
    expect(await purgeExpiredUploads(racing, store)).toEqual({ deleted: 0, kept: 1, objectErrors: [] })
    expect(attachedMeanwhile).toBe(true)
    expect(await rowOf(asset.id)).toMatchObject({ state: 'attached' })
    expect(store.objects.size).toBe(1)
  })

  it('retries failed R2 cleanup after the asset row is gone, for both cafes', async () => {
    await ensureTenant(db, 'cafe-2')
    const first = await upload('image/png', PNG)
    const second = await uploadImage(db, store, { ...actor, tenantId: 'cafe-2' }, { type: 'image/png', data: PNG })
    await age(first.id, 25)
    await age(second.id, 25)
    store.failDel = true
    expect((await purgeExpiredUploads(db, store)).deleted).toBe(2)
    expect(await db.select().from(mediaAssets)).toHaveLength(0)
    expect(await db.select().from(mediaObjectDeletions)).toHaveLength(2)
    expect(store.objects.size).toBe(2)
    store.failDel = false
    await purgeExpiredUploads(db, store)
    expect(store.objects.size).toBe(0)
    expect(await db.select().from(mediaObjectDeletions)).toHaveLength(0)
  })

  it('reports an object it couldn\'t remove, after deleting the row', async () => {
    const asset = await upload('image/png', PNG)
    await age(asset.id, 25)
    store.failDel = true
    const report = await purgeExpiredUploads(db, store)
    expect(report).toMatchObject({ deleted: 1, objectErrors: [{ objectKey: asset.url.replace('/media/', ''), error: expect.stringContaining('R2 unavailable') }] })
    expect(await rowOf(asset.id)).toBeUndefined()
  })
})

describe('sniffing', () => {
  it('recognizes only JPEG, PNG and WebP', () => {
    expect(sniffImageType(PNG)).toBe('image/png')
    expect(sniffImageType(JPEG)).toBe('image/jpeg')
    expect(sniffImageType(WEBP)).toBe('image/webp')
    expect(sniffImageType(new TextEncoder().encode('GIF89a..........'))).toBeUndefined()
    expect(sniffImageType(new TextEncoder().encode('RIFF....WAVEfmt '))).toBeUndefined()
  })
})
