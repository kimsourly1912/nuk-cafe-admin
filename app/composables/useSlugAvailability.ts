import type { ApiFetchOptions } from '~/utils/api-fetch'
import { refDebounced } from '@vueuse/core'
import * as v from 'valibot'
import type { SlugAvailability } from '#shared/contracts/tenants'
import { slugSchema } from '#shared/contracts/tenants'

/** How long typing settles before the check asks the server. */
const LOOKUP_DELAY_MS = 300

export type SlugCheck = 'idle' | 'checking' | 'available' | 'taken' | 'unknown'

/**
 * Whether the cafe address typed is free, now and in the address history: asked once typing
 * settles and only for an address that passes the address rules. Each answer names its address, and
 * counts only while that is still the one typed: a stale answer is never shown. Advisory: the save
 * decides. Used by the console's New cafe (D185) and Request a cafe (D288), each with its own endpoint (`check`).
 */
export function useSlugAvailability(slug: MaybeRefOrGetter<string>, options: { key: string, check: (slug: string, request: ApiFetchOptions) => Promise<SlugAvailability> }) {
  const { key, check } = options
  const candidate = computed(() => {
    const parsed = v.safeParse(slugSchema, toValue(slug))
    return parsed.success ? parsed.output : ''
  })
  const settled = refDebounced(candidate, LOOKUP_DELAY_MS)
  const query = useApiQuery(key, async (request) => {
    const address = settled.value
    return address ? check(address, request) : null
  }, { watch: [settled] })

  return computed<SlugCheck>(() => {
    if (!candidate.value) return 'idle'
    const answer = query.data.value
    if (answer?.slug === candidate.value) return answer.available ? 'available' : 'taken'
    if (settled.value === candidate.value && query.error.value && !query.pending.value) return 'unknown'
    return 'checking'
  })
}
