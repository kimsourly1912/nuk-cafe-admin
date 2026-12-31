import { readdirSync, readFileSync } from 'node:fs'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'
import type { LivePhotos } from '../../ops/backup/src/photos'
import { LIVE_PHOTO_BUCKET } from '../../ops/backup/src/restore-photos'

/**
 * The backup's link to production's photo bucket (D330), read from the files: a binding can write and
 * delete, so only the code and its type keep it reading. What it does is in ops/backup/tests.
 */
const backup = new URL('../../ops/backup/', import.meta.url)
const settings = ts.parseConfigFileTextToJson('wrangler.jsonc', readFileSync(new URL('wrangler.jsonc', backup), 'utf8')).config
const src = new URL('src/', backup)
const code = readdirSync(src).map(file => readFileSync(new URL(file, src), 'utf8')).join('\n')
const found = (pattern: RegExp) => [...code.matchAll(pattern)].map(match => match[0])

describe('the backup and the live photo bucket (D330)', () => {
  it('reads the bucket production uses, which the restore script refuses', () => {
    const production = /const PRODUCTION = \{[\s\S]*?r2Bucket: '([^']+)'/.exec(readFileSync(new URL('../../nuxt.config.ts', import.meta.url), 'utf8'))?.[1]
    expect(settings.r2_buckets).toEqual([{ binding: 'PHOTOS', bucket_name: production }])
    expect(LIVE_PHOTO_BUCKET).toBe(production)
  })

  it('can only list and read: the type has nothing else', () => {
    const methods: Record<keyof LivePhotos, true> = { list: true, get: true }
    expect(Object.keys(methods)).toEqual(['list', 'get'])
  })

  it('hands the bucket to one function, which lists and gets', () => {
    expect(found(/\bPHOTOS\b.{0,13}/g)).toEqual(['PHOTOS: LivePhotos', 'PHOTOS, signedFetch'].map(text => expect.stringContaining(text)))
    expect(found(/\blive\.\w+/g).sort()).toEqual(['live.get', 'live.list'])
    expect(found(/[\w.]+\.(?:put|delete|createMultipartUpload|resumeMultipartUpload)\(/g)).toEqual([])
    // Nothing in the backup deletes, in either bucket.
    expect(found(/method: '(?!POST|PUT|GET)\w+'/g)).toEqual([])
  })

  it('has room for more requests than Cloudflare\'s 10,000 per run', () => {
    expect(settings.limits.subrequests).toBe(1_000_000)
  })
})
