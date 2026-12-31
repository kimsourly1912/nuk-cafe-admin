import type { SignedFetch } from '../src/backup'
import type { LivePhotos } from '../src/photos'

/** Stand-ins for R2 (D330): the live bucket's binding, and a bucket behind its S3 address. */

const byKey = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0)
const escapeXml = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;')

export function fakeLive(files: Record<string, string>, pageSize = 1000) {
  const objects = new Map(Object.entries(files))
  const reads: string[] = []
  const live: LivePhotos = {
    async list(options) {
      const keys = [...objects.keys()].sort(byKey).filter(key => options.startAfter === undefined || key > options.startAfter)
      const page = keys.slice(0, Math.min(options.limit, pageSize))
      return { objects: page.map(key => ({ key, size: objects.get(key)!.length })), truncated: keys.length > page.length }
    },
    async get(key) {
      reads.push(key)
      const text = objects.get(key)
      return text === undefined ? null : { size: text.length, arrayBuffer: async () => new TextEncoder().encode(text).buffer }
    },
  }
  return { live, objects, reads }
}

export interface Sent {
  method: string
  /** `<bucket>/<key>`, or the bucket alone for a list. */
  path: string
  headers: Headers
}

/** Buckets by name; keeps R2's rules the backup relies on: `If-None-Match: *`, key order, 1,000 a page. */
export function fakeS3(buckets: Record<string, Record<string, string>>, options: { pageSize?: number, intercept?: (sent: Sent) => Response | undefined } = {}) {
  const stored = new Map(Object.entries(buckets).map(([name, files]) => [name, new Map(Object.entries(files))]))
  const sent: Sent[] = []
  const fetch: SignedFetch = async (url, init) => {
    const { pathname, searchParams } = new URL(url)
    const [, bucket = '', ...rest] = pathname.split('/').map(decodeURIComponent)
    const key = rest.join('/')
    const call = { method: init.method ?? 'GET', path: key ? `${bucket}/${key}` : bucket, headers: new Headers(init.headers) }
    sent.push(call)
    const answer = options.intercept?.(call)
    if (answer) return answer
    const files = stored.get(bucket)
    if (!files) return new Response('<Error><Code>NoSuchBucket</Code></Error>', { status: 404 })
    if (call.method === 'PUT') {
      if (call.headers.get('if-none-match') !== '*') throw new Error('A write that could replace a file')
      if (files.has(key)) return new Response('<Error><Code>PreconditionFailed</Code></Error>', { status: 412 })
      files.set(key, new TextDecoder().decode(init.body as Uint8Array<ArrayBuffer>))
      return new Response(null)
    }
    if (call.method !== 'GET') throw new Error(`Unexpected ${call.method}`)
    if (key) return files.has(key) ? new Response(files.get(key)) : new Response(null, { status: 404 })
    const prefix = searchParams.get('prefix') ?? ''
    const after = searchParams.get('start-after') ?? ''
    const keys = [...files.keys()].sort(byKey).filter(name => name.startsWith(prefix) && name > after)
    const page = keys.slice(0, Math.min(Number(searchParams.get('max-keys')), options.pageSize ?? 1000))
    return new Response(`<?xml version="1.0" encoding="UTF-8"?><ListBucketResult><Name>${bucket}</Name><IsTruncated>${keys.length > page.length}</IsTruncated>${page.map(name =>
      `<Contents><Key>${escapeXml(name)}</Key><Size>${files.get(name)!.length}</Size><LastModified>2026-12-01T00:00:00Z</LastModified></Contents>`).join('')}</ListBucketResult>`)
  }
  return { fetch, stored, sent, puts: () => sent.filter(call => call.method === 'PUT').map(call => call.path) }
}

/** `count` photos, as the app names them. */
export function photos(count: number, start = 0): Record<string, string> {
  return Object.fromEntries(Array.from({ length: count }, (_, i) => {
    const id = String(i + start).padStart(6, '0')
    return [`t/cafe-${i % 2 ? 'b' : 'a'}/${i % 4 ? 'menu' : 'source'}/${id}.webp`, `photo ${id}`]
  }))
}
