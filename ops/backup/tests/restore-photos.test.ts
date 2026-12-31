import { describe, expect, it } from 'vitest'
import { checkedEndpoint, LIVE_PHOTO_BUCKET, restoreOptions, restorePhotos, restoreText } from '../src/restore-photos'
import { fakeS3, photos } from './fake-r2'
import type { Sent } from './fake-r2'

// Restoring a month's photos (D330) between two fake buckets; nothing reaches Cloudflare.

const MONTH = ['--month', '2026-12']
const options = (...args: string[]) => restoreOptions([...MONTH, ...args], 'angder-backups')
const inFolder = (files: Record<string, string>) => Object.fromEntries(Object.entries(files).map(([key, text]) => [`photos/2026-12/${key}`, text]))

function world(copies: Record<string, string>, target: Record<string, string> = {}, intercept?: (sent: Sent) => Response | undefined) {
  const s3 = fakeS3({ 'angder-backups': { ...inFolder(copies), 'photos/2026-11/menu/other.webp': 'other month', 'daily/x.sql.age': 'database' }, 'drill': target }, { intercept })
  const store = (bucket: string) => ({ fetch: s3.fetch, address: { BACKUP_R2_ENDPOINT: 'https://account.r2.cloudflarestorage.com', BACKUP_R2_BUCKET: bucket } })
  return { s3, source: store('angder-backups'), target: store('drill') }
}

describe('the command line', () => {
  it('counts only, unless --apply is given', () => {
    expect(options('--to', 'drill')).toEqual({ month: '2026-12', target: 'drill', apply: false })
    expect(options('--to', 'drill', '--apply').apply).toBe(true)
  })

  it('refuses the live production bucket without its own flag, also as a dry run', () => {
    expect(() => options('--to', LIVE_PHOTO_BUCKET)).toThrow('live production bucket')
    expect(() => options('--to', LIVE_PHOTO_BUCKET, '--apply')).toThrow('live production bucket')
    expect(options('--to', LIVE_PHOTO_BUCKET, '--apply', '--into-live-production')).toMatchObject({ target: LIVE_PHOTO_BUCKET, apply: true })
  })

  it('refuses another spelling of a bucket, the backup bucket, a wrong month and an unknown option', () => {
    for (const name of [`${LIVE_PHOTO_BUCKET}/`, `./${LIVE_PHOTO_BUCKET}`, LIVE_PHOTO_BUCKET.toUpperCase(), 'a/b', '', '--apply']) {
      expect(() => options('--to', name), name).toThrow('--to must be')
    }
    expect(() => options('--to', 'angder-backups', '--into-live-production')).toThrow('backup bucket itself')
    for (const month of ['2026-13', '2026-1', '2026-12/', '']) expect(() => restoreOptions(['--month', month, '--to', 'drill'], 'angder-backups'), month).toThrow('--month must be')
    expect(() => options('--to', 'drill', '--force')).toThrow('Unknown option')
  })

  it('takes an endpoint only without a path or a bucket in it', () => {
    expect(checkedEndpoint('X', 'https://account.r2.cloudflarestorage.com/')).toBe('https://account.r2.cloudflarestorage.com')
    expect(checkedEndpoint('X', 'http://localhost:9000')).toBe('http://localhost:9000')
    for (const value of [undefined, 'account', 'http://account.r2.cloudflarestorage.com', `https://account.r2.cloudflarestorage.com/${LIVE_PHOTO_BUCKET}`, `https://${LIVE_PHOTO_BUCKET}.account.r2.cloudflarestorage.com`]) {
      expect(() => checkedEndpoint('X', value), value).toThrow('X must')
    }
  })
})

describe('the restore', () => {
  it('a dry run says what it would copy and writes nothing', async () => {
    const { s3, source, target } = world(photos(5))
    const dry = options('--to', 'drill')
    const report = await restorePhotos(source, target, dry)
    expect(report).toMatchObject({ files: 5, toCopy: 5, copied: 0 })
    expect(restoreText(report, dry)).toContain('Would copy: 5. Nothing was written')
    expect(s3.puts()).toEqual([])
    expect(s3.stored.get('drill')!.size).toBe(0)
  })

  it('copies the month back under the original keys and types, and nothing else', async () => {
    const files = photos(1200)
    const { s3, source, target } = world(files)
    const report = await restorePhotos(source, target, options('--to', 'drill', '--apply'))
    expect(report).toMatchObject({ files: 1200, copied: 1200 })
    expect(Object.fromEntries(s3.stored.get('drill')!)).toEqual(files)
    expect(s3.puts().every(path => path.startsWith('drill/'))).toBe(true)
    expect(s3.sent.find(call => call.method === 'PUT')!.headers.get('content-type')).toBe('image/webp')
  })

  it('never replaces a file: not one that was there, nor one that appears meanwhile', async () => {
    const [same, changed, late, missing] = Object.keys(photos(4)).sort() as [string, string, string, string]
    const files = photos(4)
    const { s3, source, target } = world(files, { [same]: files[same]!, [changed]: 'another photo' }, (call) => {
      if (call.method === 'PUT') s3.stored.get('drill')!.set(late, files[late]!.toUpperCase())
      return undefined
    })
    const apply = options('--to', 'drill', '--apply')
    const report = await restorePhotos(source, target, apply)
    expect(report).toMatchObject({ present: 1, different: 1, toCopy: 2 })
    expect(restoreText(report, apply)).toContain('ANOTHER size, left as they are: 1')
    const drill = s3.stored.get('drill')!
    expect(drill.get(changed)).toBe('another photo')
    expect(drill.get(missing)).toBe(files[missing])
    for (const call of s3.sent.filter(sent => sent.method === 'PUT')) expect(call.headers.get('if-none-match')).toBe('*')
  })

  it('continues after a failure, and stops on an empty month', async () => {
    let fail = true
    const { source, target } = world(photos(30), {}, call => (fail && call.method === 'PUT' && call.path.endsWith('000020.webp') ? new Response(null, { status: 403 }) : undefined))
    const apply = options('--to', 'drill', '--apply')
    await expect(restorePhotos(source, target, apply)).rejects.toThrow('R2_UPLOAD_REFUSED (HTTP 403)')
    fail = false
    const report = await restorePhotos(source, target, apply)
    expect(report.present + report.copied).toBe(30)
    expect(report.present).toBeGreaterThan(0)
    await expect(restorePhotos(source, target, { ...apply, month: '2026-10' })).rejects.toThrow('photos/2026-10/ is empty')
  })
})
