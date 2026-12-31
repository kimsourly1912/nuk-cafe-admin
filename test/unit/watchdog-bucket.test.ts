import { readdirSync, readFileSync } from 'node:fs'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

/**
 * The watchdog's link to the backup bucket (D329), read from the files: a binding can write and
 * delete, so only the code keeps it reading. What it says is in ops/watchdog/tests.
 */
const ops = new URL('../../ops/', import.meta.url)
const settings = (worker: string) => ts.parseConfigFileTextToJson('wrangler.jsonc', readFileSync(new URL(`${worker}/wrangler.jsonc`, ops), 'utf8')).config
const src = new URL('watchdog/src/', ops)
const code = readdirSync(src).map(file => readFileSync(new URL(file, src), 'utf8')).join('\n')
const found = (pattern: RegExp) => [...code.matchAll(pattern)].map(match => match[0])

describe('the watchdog and the backup bucket (D329)', () => {
  it('looks in the bucket the backup writes to', () => {
    expect(settings('watchdog').r2_buckets).toEqual([{ binding: 'BACKUPS', bucket_name: settings('backup').vars.BACKUP_R2_BUCKET }])
  })

  it('only reads: it hands the bucket to one function, which asks for `head` alone', () => {
    expect(found(/\bBACKUPS\b.{0,14}/g)).toEqual(['BACKUPS: BackupBucket', 'BACKUPS, key)'])
    expect(found(/\bbucket\.\w+/g)).toEqual(['bucket.head'])
    // The only thing the watchdog saves is its own state.
    expect(found(/[\w.]+\.(?:put|delete|createMultipartUpload)\(/g)).toEqual(['this.state.storage.put('])
  })
})
