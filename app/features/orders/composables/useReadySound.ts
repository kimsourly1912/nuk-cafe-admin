import { useEventListener } from '@vueuse/core'
import type { OrderStatus } from '#shared/contracts/orders'
import type { SoundNote } from '~/utils/sound'

const READY: SoundNote[] = [{ frequency: 660, at: 0 }, { frequency: 880, at: 0.16 }]

/**
 * One short sound when the order on screen becomes ready (D345). A browser plays sound only after a tap
 * on the page, so the audio starts with the first one; without a tap the page stays silent.
 */
export function useReadySound(status: () => OrderStatus | undefined) {
  let context: AudioContext | undefined

  useEventListener('pointerdown', () => {
    try {
      context ??= new AudioContext()
      if (context.state === 'suspended') void context.resume().catch(() => {})
    }
    catch {
      // No Web Audio here: the page still says it's ready.
    }
  }, { passive: true })
  onScopeDispose(() => void context?.close().catch(() => {}))

  watch(status, (next, before) => {
    if (next === 'ready' && before && before !== 'ready') playNotes(context, READY)
  })
}
