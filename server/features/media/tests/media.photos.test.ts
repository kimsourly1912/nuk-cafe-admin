import { eq } from 'drizzle-orm'
import { beforeEach, describe, expect, it } from 'vitest'
import type { PhotoEdit } from '#shared/contracts/media'
import { SMALL_COPY_MAX_BYTES } from '#shared/contracts/media'
import type { Actor } from '#server/features/identity'
import { mediaAssets, mediaObjectDeletions } from '#server/features/media/media.schema'
import { auditEvents } from '#server/features/platform/platform.schema'
import { assetUrls, attachStatements, deleteUploads, imageSets, photoForEdit, photoSourceKey, posterUrls, purgeExpiredUploads, releaseStatement, uploadImage, uploadPhoto } from '#server/features/media/media.service'
import type { ObjectStore, PhotoUpload } from '#server/features/media/media.service'
import { imageSize } from '#server/features/media/media.rules'
import { apiContract } from '#shared/contracts/api'
import { expectOutput } from '#server/tests/support/contract'
import { createTestDb, ensureTenant, TEST_TENANT } from '#server/tests/support/db'
import { expectApiError } from '#server/tests/support/failure'
import type { Db } from '#server/utils/batch'

// Menu photos (D158): the editor's private source and the files made from it, stored as one
// upload that a menu item attaches like any image.

let db: Db
const actor: Actor = { userId: 'admin-1', tenantId: TEST_TENANT, role: 'owner', requestId: 'req-1' }
const OTHER = 'tenant-2'

function memoryStore() {
  const objects = new Map<string, Uint8Array>()
  const store = {
    objects,
    failPut: false,
    async put(key: string, body: Uint8Array) {
      if (store.failPut) throw new Error('R2 unavailable')
      objects.set(key, body)
    },
    async del(key: string) {
      objects.delete(key)
    },
  }
  return store satisfies ObjectStore
}
let store: ReturnType<typeof memoryStore>

const u32be = (n: number) => [(n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255]
const u24le = (n: number) => [n & 255, (n >>> 8) & 255, (n >>> 16) & 255]
const ascii = (text: string) => [...text].map(c => c.charCodeAt(0))
const file = (type: string, head: number[]) => ({ type, data: new Uint8Array([...head, ...Array.from<number>({ length: 32 }).fill(0)]) })

/** Just enough of each format's header to carry a size (the server never decodes, D158). */
const png = (w: number, h: number) => file('image/png', [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A, 0, 0, 0, 13, ...ascii('IHDR'), ...u32be(w), ...u32be(h)])
const webp = (w: number, h: number) => file('image/webp', [...ascii('RIFF'), 0, 0, 0, 0, ...ascii('WEBPVP8X'), 10, 0, 0, 0, 0, 0, 0, 0, ...u24le(w - 1), ...u24le(h - 1)])
const jpeg = (w: number, h: number) => file('image/jpeg', [0xFF, 0xD8, 0xFF, 0xE0, 0, 4, 0, 0, 0xFF, 0xC0, 0, 17, 8, (h >> 8) & 255, h & 255, (w >> 8) & 255, w & 255])

const EDIT: PhotoEdit = {
  focus: { x: 0.5, y: 0.45 },
  card: { zoom: 1, x: 0.5, y: 0.45, adjusted: false },
  detail: { zoom: 0.8, x: 0.5, y: 0.5, adjusted: true },
  fill: '#f4ede4',
}
const PLACEHOLDER = 'data:image/webp;base64,UklGRhIAAABXRUJQVlA4IAYAAAAwAQCdASo='

const photo = (over: Partial<PhotoUpload> = {}): PhotoUpload => ({
  source: webp(2400, 1800),
  card: webp(480, 480),
  detail: webp(1200, 900),
  detailSmall: webp(600, 450),
  edit: EDIT,
  placeholder: PLACEHOLDER,
  ...over,
})
const upload = (over: Partial<PhotoUpload> = {}, by = actor) => uploadPhoto(db, store, by, photo(over))
const rows = () => db.select().from(mediaAssets)

beforeEach(async () => {
  db = await createTestDb()
  await ensureTenant(db)
  await ensureTenant(db, OTHER)
  store = memoryStore()
})

describe.each(['image', 'photo', 'poster'] as const)('reconciling a %s upload', (kind) => {
  const uploadWith = (on: Db) => kind === 'photo' ? uploadPhoto(on, store, actor, photo()) : uploadImage(on, store, actor, png(480, 480), kind === 'poster' ? webp(384, 480) : undefined)
  const objectCount = { image: 1, photo: 4, poster: 2 }[kind]

  function lostReply(commit: boolean) {
    let batches = 0
    let submitted: Parameters<Db['batch']>[0] | undefined
    const on = Object.create(db) as Db
    on.batch = async (statements) => {
      if (++batches !== 2) return db.batch(statements)
      submitted = statements
      if (commit) await db.batch(statements)
      throw new Error('Lost upload acknowledgement')
    }
    return { on, lateCommit: () => db.batch(submitted!) }
  }

  it('keeps every committed object after the database reply is lost', async () => {
    const { on } = lostReply(true)
    const uploaded = await uploadWith(on)
    const assets = await rows()
    expect(assets).toHaveLength(objectCount)
    expect(assets.some(asset => asset.id === uploaded.id)).toBe(true)
    expect([...store.objects.keys()].sort()).toEqual(assets.map(asset => asset.objectKey).sort())
    expect(await db.select().from(auditEvents).where(eq(auditEvents.targetId, uploaded.id))).toHaveLength(1)
    expect(await db.select().from(mediaObjectDeletions)).toEqual([])
  })

  it('cleans up when its write did not commit and the delayed batch cannot attach deleted objects', async () => {
    const { on, lateCommit } = lostReply(false)
    await expect(uploadWith(on)).rejects.toThrow('Lost upload acknowledgement')
    expect(store.objects.size).toBe(0)
    expect(await rows()).toEqual([])
    await expect(lateCommit()).rejects.toThrow()
    expect(await rows()).toEqual([])
    expect(await db.select().from(mediaObjectDeletions)).toEqual([])
  })

  it('keeps objects eligible for scheduled cleanup while database reconciliation is unavailable', async () => {
    const on = Object.create(db) as Db
    let batches = 0
    on.batch = async (statements) => {
      if (++batches === 1) return db.batch(statements)
      throw new Error('Database unavailable')
    }
    on.update = () => {
      throw new Error('Cannot confirm upload state')
    }
    await expect(uploadWith(on)).rejects.toThrow('Database unavailable')
    expect(store.objects.size).toBe(objectCount)
    expect(await rows()).toEqual([])
    expect(await db.select().from(mediaObjectDeletions)).toHaveLength(objectCount)
    await purgeExpiredUploads(db, store, { now: new Date(Date.now() + 25 * 60 * 60 * 1000) })
    expect(store.objects.size).toBe(0)
  })
})

describe('reading sizes from headers', () => {
  it('reads PNG, JPEG and WebP (VP8X, VP8 and VP8L) without decoding', () => {
    expect(imageSize(png(480, 480).data, 'image/png')).toEqual({ width: 480, height: 480 })
    expect(imageSize(jpeg(1200, 900).data, 'image/jpeg')).toEqual({ width: 1200, height: 900 })
    expect(imageSize(webp(600, 450).data, 'image/webp')).toEqual({ width: 600, height: 450 })
    const vp8 = new Uint8Array([...ascii('RIFF'), 0, 0, 0, 0, ...ascii('WEBPVP8 '), 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0x58, 0x02, 0xC2, 0x01, 0, 0])
    expect(imageSize(vp8, 'image/webp')).toEqual({ width: 600, height: 450 })
    // VP8L: 14 bits of width-1, then 14 of height-1, after the 0x2F signature byte.
    const bits = (600 - 1) | ((450 - 1) << 14)
    const vp8l = new Uint8Array([...ascii('RIFF'), 0, 0, 0, 0, ...ascii('WEBPVP8L'), 0, 0, 0, 0, 0x2F, bits & 255, (bits >> 8) & 255, (bits >> 16) & 255, (bits >>> 24) & 255, 0, 0, 0, 0, 0])
    expect(imageSize(vp8l, 'image/webp')).toEqual({ width: 600, height: 450 })
    expect(imageSize(new Uint8Array([0xFF, 0xD8, 0x00]), 'image/jpeg')).toBeUndefined()
  })
})

describe('uploading a photo (D158)', () => {
  it('stores the source privately and three public files, as one temporary upload', async () => {
    const result = await upload()
    const all = await rows()
    expect(all).toHaveLength(4)
    const source = all.find(r => r.id === result.id)!
    expect(source).toMatchObject({ parentId: null, state: 'temporary', width: 2400, height: 1800, placeholder: PLACEHOLDER, edit: EDIT })
    expect(source.objectKey).toMatch(new RegExp(`^t/${TEST_TENANT}/source/`))
    const files = all.filter(r => r.parentId === result.id)
    expect(files.map(f => [f.variant, f.width, f.height]).sort()).toEqual([['card', 480, 480], ['detail', 1200, 900], ['detailSmall', 600, 450]])
    for (const f of files) expect(f.objectKey).toMatch(new RegExp(`^t/${TEST_TENANT}/menu/`))
    expect(store.objects.size).toBe(4)

    const card = files.find(f => f.variant === 'card')!.objectKey
    expect(result.image).toEqual({
      card: `/media/${card}`,
      detail: `/media/${files.find(f => f.variant === 'detail')!.objectKey}`,
      detailSmall: `/media/${files.find(f => f.variant === 'detailSmall')!.objectKey}`,
      placeholder: PLACEHOLDER,
    })
    // Callers that know only one URL get the card file.
    expect((await assetUrls(db, TEST_TENANT, [result.id])).get(result.id)).toBe(`/media/${card}`)
  })

  it('refuses a file of the wrong size or missing, and stores nothing', async () => {
    await expectApiError(() => upload({ card: webp(500, 500) }), 400, 'VALIDATION_FAILED')
    await expectApiError(() => upload({ detail: undefined }), 400, 'VALIDATION_FAILED')
    await expectApiError(() => upload({ source: webp(3000, 2000) }), 400, 'VALIDATION_FAILED')
    await expectApiError(() => upload({ detailSmall: { type: 'image/webp', data: png(600, 450).data } }), 415, 'UNSUPPORTED_MEDIA')
    expect(await rows()).toEqual([])
    expect(store.objects.size).toBe(0)
  })

  it('accepts JPEG and PNG files too (a browser that can\'t write WebP), and drops a placeholder that isn\'t one', async () => {
    const result = await upload({ source: jpeg(1600, 1200), card: jpeg(480, 480), detail: png(1200, 900), placeholder: 'javascript:alert(1)' })
    expect(result.image.placeholder).toBeNull()
  })

  it('removes the objects already stored when one can\'t be', async () => {
    let puts = 0
    const flaky = { ...store, put: async (key: string, body: Uint8Array) => {
      if (++puts === 3) throw new Error('R2 unavailable')
      store.objects.set(key, body)
    } }
    await expect(uploadPhoto(db, flaky, actor, photo())).rejects.toThrow('R2 unavailable')
    expect(store.objects.size).toBe(0)
    expect(await rows()).toEqual([])
  })
})

describe('using and cleaning up a photo', () => {
  it('a menu item attaches the photo; never one of its files on its own', async () => {
    const result = await upload()
    const card = (await rows()).find(r => r.variant === 'card')!
    await expectApiError(() => attachStatements(db, TEST_TENANT, card.id), 422, 'MEDIA_NOT_AVAILABLE')
    await db.batch(await attachStatements(db, TEST_TENANT, result.id) as [never])
    expect((await rows()).find(r => r.id === result.id)!.state).toBe('attached')
  })

  it('an unused photo is purged after 24 hours with its files, rows and objects', async () => {
    const result = await upload()
    const tomorrow = new Date(Date.now() + 25 * 3_600_000)
    const report = await purgeExpiredUploads(db, store, { now: tomorrow })
    expect(report.deleted).toBe(1)
    expect(await rows()).toEqual([])
    expect(store.objects.size).toBe(0)
    expect(await imageSets(db, TEST_TENANT, [result.id])).toEqual(new Map())
  })

  it('a test data reset deletes a photo with its files', async () => {
    await upload()
    await deleteUploads(db, TEST_TENANT, store, 10)
    expect(await rows()).toEqual([])
    expect(store.objects.size).toBe(0)
  })
})

describe('a poster and its small copy (D310)', () => {
  const uploadPoster = (small?: ReturnType<typeof webp>, by = actor) => uploadImage(db, store, by, png(1080, 1350), small)
  const smallOf = async (id: string) => (await rows()).find(r => r.parentId === id)

  it('stores the original untouched with its copy, as one temporary upload', async () => {
    const poster = await uploadPoster(webp(384, 480))
    const small = (await smallOf(poster.id))!
    expect(await rows()).toHaveLength(2)
    expect(small).toMatchObject({ variant: 'small', mimeType: 'image/webp', width: 384, height: 480, tenantId: TEST_TENANT })
    expect(store.objects.get(poster.url.replace('/media/', ''))).toEqual(png(1080, 1350).data)
    expect(await posterUrls(db, TEST_TENANT, [poster.id])).toEqual(new Map([[poster.id, { url: poster.url, smallUrl: `/media/${small.objectKey}` }]]))
    // Everyone else still gets the original: only the lists ask for the copy.
    expect((await assetUrls(db, TEST_TENANT, [poster.id])).get(poster.id)).toBe(poster.url)
  })

  it('gives lists the original for a poster without a copy, and nothing of another cafe\'s', async () => {
    const old = await uploadPoster()
    const theirs = await uploadPoster(webp(384, 480), { ...actor, tenantId: OTHER })
    expect(await posterUrls(db, TEST_TENANT, [old.id, theirs.id])).toEqual(new Map([[old.id, { url: old.url, smallUrl: old.url }]]))
  })

  it('never gives the private source of a menu photo', async () => {
    const { id, image } = await upload()
    expect((await posterUrls(db, TEST_TENANT, [id])).get(id)).toEqual({ url: image.card, smallUrl: image.card })
  })

  it('refuses a copy that isn\'t a WebP of at most 480 px and 256 KB by its bytes, and stores nothing', async () => {
    await expectApiError(() => uploadPoster(png(384, 480)), 400, 'VALIDATION_FAILED')
    await expectApiError(() => uploadPoster({ type: 'image/webp', data: png(384, 480).data }), 415, 'UNSUPPORTED_MEDIA')
    await expectApiError(() => uploadPoster(webp(481, 480)), 400, 'VALIDATION_FAILED')
    await expectApiError(() => uploadPoster(webp(384, 481)), 400, 'VALIDATION_FAILED')
    // A WebP by its first bytes, with no size to read.
    await expectApiError(() => uploadPoster({ type: 'image/webp', data: webp(384, 480).data.slice(0, 16) }), 400, 'VALIDATION_FAILED')
    const heavy = new Uint8Array(SMALL_COPY_MAX_BYTES + 1)
    heavy.set(webp(384, 480).data)
    await expectApiError(() => uploadPoster({ type: 'image/webp', data: heavy }), 400, 'VALIDATION_FAILED')
    expect(await rows()).toEqual([])
    expect(store.objects.size).toBe(0)
  })

  it('is attached and released with the poster, never on its own', async () => {
    const poster = await uploadPoster(webp(384, 480))
    await expectApiError(async () => attachStatements(db, TEST_TENANT, (await smallOf(poster.id))!.id), 422, 'MEDIA_NOT_AVAILABLE')
    await db.batch(await attachStatements(db, TEST_TENANT, poster.id) as [never])
    const later = (hours: number) => ({ now: new Date(Date.now() + hours * 3_600_000) })
    // In use: the purge keeps both files, though the copy's own row still says temporary.
    expect(await purgeExpiredUploads(db, store, later(25))).toMatchObject({ deleted: 0 })
    expect(store.objects.size).toBe(2)
    await db.batch([releaseStatement(db, TEST_TENANT, poster.id)])
    expect(await purgeExpiredUploads(db, store, later(25))).toEqual({ deleted: 1, kept: 0, objectErrors: [] })
    expect(await rows()).toEqual([])
    expect(store.objects.size).toBe(0)
    expect(await db.select().from(mediaObjectDeletions)).toEqual([])
  })

  it('keeps both files queued for deletion when the storage fails, and finishes on the next run', async () => {
    await uploadPoster(webp(384, 480))
    const keys = [...store.objects.keys()].sort()
    const failing = { ...store, del: () => Promise.reject(new Error('R2 is down')) }
    expect(await deleteUploads(db, TEST_TENANT, failing, 10)).toMatchObject({ deleted: 1 })
    expect((await db.select().from(mediaObjectDeletions)).map(row => row.objectKey).sort()).toEqual(keys)
    await purgeExpiredUploads(db, store)
    expect(store.objects.size).toBe(0)
    expect(await db.select().from(mediaObjectDeletions)).toEqual([])
  })

  it('a test data reset deletes both files', async () => {
    await uploadPoster(webp(384, 480))
    expect(await deleteUploads(db, TEST_TENANT, store, 10)).toMatchObject({ deleted: 1 })
    expect(await rows()).toEqual([])
    expect(store.objects.size).toBe(0)
  })
})

describe('editing a photo again', () => {
  it('gives the editor how it was made and the files; the source only through the admin route', async () => {
    const result = await upload()
    expect(await photoForEdit(db, TEST_TENANT, result.id)).toEqual({ id: result.id, edit: EDIT, image: result.image })
    expectOutput(apiContract.admin.media.photo, await photoForEdit(db, TEST_TENANT, result.id))
    expect((await photoSourceKey(db, TEST_TENANT, result.id)).objectKey).toMatch(/\/source\//)
  })

  it('a photo from before D158 opens with no edit, and has no private source', async () => {
    const old = await uploadImage(db, store, actor, png(800, 600) as never)
    expect(await photoForEdit(db, TEST_TENANT, old.id)).toEqual({ id: old.id, edit: null, image: { card: old.url, detail: old.url, detailSmall: null, placeholder: null } })
    expectOutput(apiContract.admin.media.photo, await photoForEdit(db, TEST_TENANT, old.id))
    await expectApiError(() => photoSourceKey(db, TEST_TENANT, old.id), 404, 'NOT_FOUND')
  })

  it('another cafe\'s photo is not found, and its files are not listed', async () => {
    const theirs = await upload({}, { ...actor, tenantId: OTHER })
    await expectApiError(() => photoForEdit(db, TEST_TENANT, theirs.id), 404, 'NOT_FOUND')
    await expectApiError(() => photoSourceKey(db, TEST_TENANT, theirs.id), 404, 'NOT_FOUND')
    expect(await imageSets(db, TEST_TENANT, [theirs.id])).toEqual(new Map())
    const card = (await db.select().from(mediaAssets).where(eq(mediaAssets.variant, 'card')))[0]!
    await expectApiError(() => photoForEdit(db, TEST_TENANT, card.id), 404, 'NOT_FOUND')
  })
})
