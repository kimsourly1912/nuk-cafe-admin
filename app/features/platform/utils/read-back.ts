import { ApiError } from '~/utils/api-error'

/** A change that failed without saying whether it's there now: `latest` is the record as it reads now. */
export class UnconfirmedChange<TRecord> extends ApiError {
  constructor(message: string, cause: ApiError, readonly latest?: TRecord) {
    super(message, { kind: cause.kind, status: cause.status, code: cause.code, requestId: cause.requestId, detail: cause.detail, cause })
  }
}

interface SendAndReadBack<TRecord, TResult> {
  /** Sends the change, once. */
  send: () => Promise<TResult>
  /** Reads the record again. */
  read: () => Promise<TRecord>
  /** Whether the record already is what was asked for. */
  isDone: (latest: TRecord) => boolean
  /** The answer that was lost, from the record. */
  toResult: (latest: TRecord) => TResult
  /** The two states in words: "Sokha Lead is banned", "Sokha Lead isn't banned". */
  states: { done: string, notDone: string }
}

/**
 * Sends one of the console's changes and, when nobody knows what became of it, reads the record
 * again and says so (the changes to a cafe and an account all carry a version, so a stale page's
 * next try would be refused):
 *
 * - The answer was lost, and the record is what was asked for: the change worked.
 * - The answer was lost, and it isn't: says so. The person decides whether to try again.
 * - Refused because the record changed meanwhile (`VERSION_CONFLICT`, often an earlier try of one's
 *   own): says what it is now.
 *
 * The change is never sent again by itself. Any other refusal is the server's own answer.
 */
export async function sendAndReadBack<TRecord, TResult>(change: SendAndReadBack<TRecord, TResult>): Promise<TResult> {
  const { send, read, isDone, toResult, states } = change
  try {
    return await send()
  }
  catch (cause) {
    const error = ApiError.from(cause)
    const lost = error.retryable || error.kind === 'unknown'
    if (!lost && error.code !== 'VERSION_CONFLICT') throw error

    let latest: TRecord
    try {
      latest = await read()
    }
    catch (readCause) {
      const readError = ApiError.from(readCause)
      if (readError.kind === 'aborted' || readError.kind === 'unauthorized') throw readError
      throw new UnconfirmedChange<TRecord>('It may have worked: this couldn\'t be checked. Reload the page to see before trying again.', error)
    }
    if (isDone(latest)) {
      if (lost) return toResult(latest)
      throw new UnconfirmedChange(`${states.done} already, by an earlier try or someone else.`, error, latest)
    }
    throw new UnconfirmedChange(lost
      ? `No answer came, and ${states.notDone} now. You can try again.`
      : `Something else changed meanwhile, and ${states.notDone} now. Check what's here, then try again.`, error, latest)
  }
}

/** The record after a change that wasn't confirmed, for a dialog still open with the older one. */
export function latestAfter<TRecord>(error: ApiError, current: TRecord): TRecord {
  return error instanceof UnconfirmedChange && error.latest ? error.latest as TRecord : current
}

/** What's on screen may be old: the change's answer was lost, or the server knew something newer. */
export const isScreenStale = (error: ApiError) => error.retryable || error.kind === 'unknown' || error.kind === 'conflict'
