import { ApiError } from './api-error'

/**
 * Creating a record exactly once from a form that stays open after a lost answer: the form keeps
 * one `Idempotency-Key` until its record is saved, so a second press finds the record already made.
 */

export interface CreateOnceRequest<TBody> {
  body: TBody
  /** One `Idempotency-Key` for the form's new record, whatever changes before it's saved. */
  key: string
  /** The bodies sent with this key whose answer never came: at most one of them was saved. */
  unanswered: readonly TBody[]
}

export interface CreatedOnce<TBody, TRecord> {
  record: TRecord
  /** The unanswered body the record was made from, when it isn't this request's. */
  earlier?: TBody
}

/**
 * Sends the create. When an unanswered try with other values was saved after all, the key already
 * belongs to it (422): sending that same body again answers the record it made, and can't make
 * another.
 */
export async function createOnce<TBody, TRecord>(request: CreateOnceRequest<TBody>, send: (body: TBody, key: string) => Promise<TRecord>): Promise<CreatedOnce<TBody, TRecord>> {
  const isMismatch = (error: unknown) => ApiError.from(error).code === 'IDEMPOTENCY_MISMATCH'
  try {
    return { record: await send(request.body, request.key) }
  }
  catch (error) {
    if (!isMismatch(error)) throw error
    for (const earlier of request.unanswered) {
      try {
        return { record: await send(earlier, request.key), earlier }
      }
      catch (replayError) {
        if (!isMismatch(replayError)) throw replayError
      }
    }
    throw error
  }
}

/**
 * `createOnce`, and when no answer comes, the same request once more: the key makes it a check of
 * what was saved, never a second record. For a create whose answer carries something shown only once
 * (a temporary password), so the person learns at once that it was saved without it. An error that
 * can be retried means both tries went unanswered.
 */
export async function createOnceAndCheck<TBody, TRecord>(request: CreateOnceRequest<TBody>, send: (body: TBody, key: string) => Promise<TRecord>): Promise<CreatedOnce<TBody, TRecord>> {
  try {
    return await createOnce(request, send)
  }
  catch (error) {
    if (!ApiError.from(error).retryable) throw error
    return createOnce(request, send)
  }
}

/** A form's own create, kept with its unsent values when the form is opened again ("Reopen"). */
export interface CreateAttempt<TBody> {
  key: string
  unanswered: TBody[]
}

export const newCreateAttempt = <TBody>(): CreateAttempt<TBody> => ({ key: crypto.randomUUID(), unanswered: [] })
