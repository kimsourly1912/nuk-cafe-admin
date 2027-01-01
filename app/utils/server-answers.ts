/** Longer than a slow answer on a phone's network, short enough to wait for before a page opens. */
const ANSWER_WAIT_MS = 5_000

/**
 * Whether our server can be reached now. Any answer of `GET /api/health` in its own JSON counts, its
 * 503 too (late scheduled work doesn't stop a page from opening); no connection, a timeout, a Wi-Fi
 * sign-in page or Cloudflare's error page doesn't.
 */
export async function serverAnswers(ask: typeof fetch = fetch): Promise<boolean> {
  try {
    const response = await ask('/api/health', { cache: 'no-store', signal: AbortSignal.timeout(ANSWER_WAIT_MS) })
    const answer = await response.json() as { status?: unknown } | null
    return typeof answer?.status === 'string'
  }
  catch {
    return false
  }
}
