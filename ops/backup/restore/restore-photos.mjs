// Restores one month's menu photos from the backup bucket into a named bucket (D330,
// docs/server/backup-restore-drill.md). Counts only, unless --apply is given; never replaces a file.
// Needs Node 24 (it imports the TypeScript modules directly) and, in the environment, never on the
// command line: BACKUP_R2_ENDPOINT, BACKUP_R2_ACCESS_KEY_ID, BACKUP_R2_SECRET_ACCESS_KEY (read) and
// RESTORE_R2_ENDPOINT, RESTORE_R2_ACCESS_KEY_ID, RESTORE_R2_SECRET_ACCESS_KEY (the target's own key).
import { AwsClient } from 'aws4fetch'
import { backupFailureReason, BackupError } from '../src/backup-errors.ts'
import { checkedEndpoint, restoreOptions, restorePhotos, restoreText } from '../src/restore-photos.ts'

function store(name, bucket) {
  const setting = (key) => {
    const value = process.env[`${name}_${key}`]?.trim()
    if (!value) throw new Error(`Set ${name}_${key} first.`)
    return value
  }
  const client = new AwsClient({ accessKeyId: setting('R2_ACCESS_KEY_ID'), secretAccessKey: setting('R2_SECRET_ACCESS_KEY'), service: 's3', region: 'auto' })
  return {
    fetch: (url, init) => client.fetch(url, init),
    address: { BACKUP_R2_ENDPOINT: checkedEndpoint(`${name}_R2_ENDPOINT`, setting('R2_ENDPOINT')), BACKUP_R2_BUCKET: bucket },
  }
}

try {
  const backupBucket = process.env.BACKUP_R2_BUCKET?.trim() || 'angder-backups'
  const options = restoreOptions(process.argv.slice(2), backupBucket)
  const report = await restorePhotos(store('BACKUP', backupBucket), store('RESTORE', options.target), options)
  console.log(restoreText(report, options))
  if (report.different > 0) process.exitCode = 1
}
catch (error) {
  console.error(error instanceof BackupError ? `${backupFailureReason(error, 'PHOTO_UNEXPECTED')}\nRun it again to continue: files already copied are kept.` : error.message)
  process.exitCode = 1
}
