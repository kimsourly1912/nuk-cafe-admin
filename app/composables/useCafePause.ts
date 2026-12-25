import { TENANT_SUSPENDED } from '#shared/contracts/cafe'
import { CAFE_PAUSED_HEADER } from '#shared/contracts/paused-cafe'

/** The part of an API answer that says whether its cafe is paused. */
interface CafeAnswer {
  ok: boolean
  url: string
  headers: Pick<Headers, 'has'>
  /** ofetch's parsed body. */
  _data?: unknown
}

/**
 * Whether the platform has paused the cafe on screen (D320), as its API last said: an answer from a
 * route that still works carries `X-Cafe-Paused`, every other route refuses with `TENANT_SUSPENDED`.
 * `plugins/cafe-pause.client.ts` notices Resume. Not the branch's own pause of online orders
 * (`useBranchPause`, D199). Only for what to show: the server decides what works.
 */
export function useCafePause() {
  const paused = useState('cafe:paused', () => false)

  /** Every answer of our API. One that failed for another reason says nothing about the cafe. */
  function noteResponse(response: CafeAnswer) {
    if (!new URL(response.url).pathname.startsWith('/api/c/')) return
    const code = (response._data as { data?: { code?: unknown } } | null | undefined)?.data?.code
    if (response.headers.has(CAFE_PAUSED_HEADER) || code === TENANT_SUSPENDED) paused.value = true
    else if (response.ok) paused.value = false
  }

  return { paused, noteResponse }
}
