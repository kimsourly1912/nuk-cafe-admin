<script setup lang="ts">
/**
 * What the cashier must know about the queue, above it: the branch is closed and when it opens, online
 * orders are paused (D199), the chime waits for a tap (D150), or refreshing fails and since when (D149).
 */
import { openingText } from '~/features/menu'
import { useBranchPause } from '../composables/useBranchPause'
import type { CounterBoard } from '../composables/useCounterBoard'
import { useCounterSession } from '../composables/useCounterSession'
import { lastUpdatedText } from '../utils/counter'

const props = defineProps<{ branchId: string, board: CounterBoard }>()
const { query, queue, finishing, opening, longStale, updatedAt, localNow, muted, sound } = props.board

const { can } = useCounterSession()
const { isTablet } = useLayoutContext()
const closedNote = computed(() => (opening.value ? openingText(opening.value) : undefined))
// Part of the queue's answer, so another tablet's pause shows here too.
const { current: pause, pausedUntil, resume } = useBranchPause(() => props.branchId, { fromQueue: true })
const canResume = computed(() => can(props.branchId, 'branch:pause'))
const pauseDetail = computed(() => [pause.value?.pausedByName && `By ${pause.value.pausedByName}`, pause.value?.reason].filter(Boolean).join(' · ') || undefined)
</script>

<template>
  <div class="space-y-3 px-4 py-3 empty:hidden">
    <UAlert
      v-if="opening && !opening.openNow"
      id="closed-notice"
      color="warning"
      variant="subtle"
      icon="i-lucide-clock"
      :title="closedNote ? `Closed now · ${closedNote}` : 'Closed now'"
    />
    <!-- A status, announced politely: another tablet's pause appears here without a click. -->
    <UAlert
      v-if="!finishing && pausedUntil && opening?.openNow !== false"
      role="status"
      color="warning"
      variant="subtle"
      icon="i-lucide-pause"
      :title="`Online orders paused until ${formatTime(pausedUntil)}`"
      :description="pauseDetail ? `${pauseDetail}. Orders already placed carry on.` : 'Orders already placed carry on.'"
      :orientation="isTablet ? 'horizontal' : 'vertical'"
      :actions="canResume ? [{ label: 'Resume now', color: 'warning', variant: 'outline', loading: resume.isPending(branchId), onClick: () => void resume.execute(branchId) }] : undefined"
    />
    <UAlert
      v-if="!finishing && sound.blocked.value && !muted"
      color="info"
      variant="subtle"
      icon="i-lucide-volume-x"
      title="Sound is off until you tap the screen"
      description="The browser holds back the new-order chime after the page loads."
      orientation="horizontal"
      :actions="[{ label: 'Turn on sound', color: 'info', variant: 'outline', onClick: () => sound.unlock() }]"
    />
    <UAlert
      v-if="query.error.value && queue"
      :color="longStale ? 'error' : 'warning'"
      variant="subtle"
      icon="i-lucide-wifi-off"
      :title="longStale ? 'The queue isn\'t updating: check the connection' : 'The queue may be out of date'"
      :description="`${updatedAt ? `${lastUpdatedText(updatedAt, localNow)}. ` : ''}${finishing ? 'It' : 'New orders show up once it can refresh again; it'} keeps trying every 10 seconds.`"
    />
    <ApiErrorAlert
      v-if="query.error.value && !queue"
      :error="query.error.value"
      title="Couldn't load the queue"
      @retry="board.reload()"
    />
  </div>
</template>
