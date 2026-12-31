const REASONS = {
  SETTINGS_MISSING: 'Required Worker settings are missing. Check the backup setup and the missing setting names in Workers Logs.',
  D1_EXPORT_REFUSED: 'D1 refused the export request. Check the database, export token and permissions.',
  D1_EXPORT_REQUEST_FAILED: 'The D1 export request failed. Check Cloudflare D1 service status and the Workflow attempts.',
  D1_EXPORT_RESPONSE_INVALID: 'D1 returned an unreadable, oversized or malformed export response.',
  D1_EXPORT_TASK_FAILED: 'D1 did not complete the export. A retry starts a fresh export.',
  D1_EXPORT_TIMEOUT: 'The D1 export was not ready after 5 minutes. A retry starts a fresh export.',
  DUMP_DOWNLOAD_FAILED: 'The backup could not download the SQL dump. A retry starts a fresh export.',
  DUMP_EMPTY: 'The downloaded SQL dump is empty. A retry starts a fresh export.',
  DUMP_TOO_LARGE: 'The database dump exceeds 40 MiB. Switch the backup to a streamed upload.',
  AGE_RECIPIENT_INVALID: 'Check BACKUP_AGE_RECIPIENTS for a valid age public key.',
  ENCRYPTION_FAILED: 'The backup could not encrypt the dump. Check the Workflow attempts.',
  R2_UPLOAD_REFUSED: 'The backup bucket refused the upload. Check the R2 endpoint, bucket and access key.',
  R2_UPLOAD_FAILED: 'The backup upload failed. Check R2 service status and the Workflow attempts.',
  PHOTO_LIVE_READ_FAILED: 'The live photo bucket could not be listed or read. Check R2 service status and the Workflow attempts.',
  PHOTO_FOLDER_LIST_REFUSED: 'The backup bucket refused to list the photo copies. Check the R2 endpoint, bucket and access key.',
  PHOTO_FOLDER_LIST_FAILED: 'The photo copies in the backup bucket could not be listed. Check R2 service status and the Workflow attempts.',
  PHOTO_COPY_MISSING: 'A photo was copied but is not in the backup bucket. Check the Workflow attempts.',
  PHOTO_COPY_READ_FAILED: 'A photo copy could not be read from the backup bucket.',
  PHOTO_SIZE_MISMATCH: 'At least one copy has another size than its photo. The other photos were copied.',
  PHOTO_TOO_LARGE: 'At least one photo is over the size this backup copies. The other photos were copied.',
  PHOTO_UNEXPECTED: 'The photo backup stopped unexpectedly. Check the failed Workflow step.',
  TELEGRAM_NOTIFICATION_FAILED: 'Telegram could not deliver the Ops notification. Check the bot and chat settings.',
  BACKUP_UNEXPECTED: 'The backup stopped unexpectedly. Check the failed Workflow step and the most recent stored copy.',
} as const

export type BackupFailureCode = keyof typeof REASONS

/** The Workflow step stores a fixed code and optionally a numeric HTTP status. */
export class BackupError extends Error {
  constructor(code: BackupFailureCode, status?: number) {
    super(status ? `${code} (HTTP ${status})` : code)
  }
}

/** D227: these errors end the Workflow's export, encrypt and store step without retrying. */
export class PermanentError extends BackupError {
  override name = 'PermanentError'
}

/** A Workflow error can cross the step boundary as a string. Decode only this finite vocabulary. */
export function backupFailureReason(error: unknown, unknown: BackupFailureCode = 'BACKUP_UNEXPECTED'): string {
  const message = error instanceof Error ? error.message : error
  const match = typeof message === 'string' ? /^(?:(?:NonRetryableError|Error):\s*)?([A-Z][A-Z0-9_]*)( \(HTTP [1-5]\d{2}\))?$/.exec(message) : null
  const code = match?.[1] as BackupFailureCode | undefined
  if (!code || !Object.hasOwn(REASONS, code)) return `${unknown}. ${REASONS[unknown]}`
  return `${code}${match?.[2] ?? ''}. ${REASONS[code]}`
}
