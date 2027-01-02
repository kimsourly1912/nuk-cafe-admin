<script setup lang="ts">
/**
 * The stamp card (D348): the cafe's name, how many stamps, the stamps, one line and at most one button
 * (the default slot). Brown while it fills, green once a free drink waits. Its shape (two parts with a
 * notch on each side) is cut with CSS masks, like the voucher; its colors are steps of the palette, the
 * same in light and dark.
 *
 * `newStamps`: the last ones drop in, one after the other, once the card is on screen (`shown`); less
 * motion just shows them. It only draws: whose card it is and where the button goes is the parent's.
 *
 * @example
 * <StampCard :card="card">
 *   <StampCardButton label="Order now" :to="tenantPath('/')" />
 * </StampCard>
 */
import { useIntersectionObserver } from '@vueuse/core'
import type { StampCardState } from '../utils/stamp-view'
import { stampView } from '../utils/stamp-view'

const props = withDefaults(defineProps<{
  card: StampCardState
  /** No one's card: what the cafe offers. */
  guest?: boolean
  /** Given by the order on screen a moment ago. */
  newStamps?: number
}>(), { guest: false, newStamps: 0 })
const emit = defineEmits<{ shown: [] }>()

/** Each stamp a little crooked, as by hand. */
const TILT = [-12, 8, -5, 14, -9, 5, -14, 10, -4, 7, -11, 6]

const { name, logoUrl } = useCafe()
const view = computed(() => stampView(props.card, props.newStamps))
const freshFrom = computed(() => view.value.filled - view.value.fresh)
const more = computed(() => `${view.value.left} more for a free drink`)
const freeDrinks = computed(() => props.card.freeDrinks)

const title = computed(() => {
  if (props.guest) return `Buy ${props.card.goal} drinks, get 1 free`
  if (view.value.ready) return freeDrinks.value > 1 ? `${freeDrinks.value} free drinks` : 'Your next drink is free'
  if (props.newStamps) return pluralize(props.newStamps, ['new stamp', 'new stamps'])
  return view.value.filled ? more.value : `${props.card.goal} stamps, 1 free drink`
})
const detail = computed(() => {
  if (props.guest) return undefined
  if (view.value.ready) {
    const next = props.card.stamps ? ` · ${pluralize(props.card.stamps, ['stamp', 'stamps'])} on your next card` : ''
    return `Up to ${formatMinor(props.card.maxValueMinor)}${freeDrinks.value > 1 ? ' each' : ''}${next}`
  }
  return props.newStamps ? more.value : '1 stamp for each drink you buy'
})

// The new stamps wait until the card is on screen: on a phone it starts below the voucher.
const root = useTemplateRef<HTMLElement>('root')
const onScreen = ref(false)
const { stop } = useIntersectionObserver(root, ([entry]) => {
  if (!entry?.isIntersecting) return
  onScreen.value = true
  stop()
  emit('shown')
}, { threshold: 0.6 })

// The owner changes the number beside the card: its places come in again.
const redrawn = ref(false)
watch(() => props.card.goal, () => (redrawn.value = true))
</script>

<template>
  <section
    ref="root"
    class="stamp-card"
    :class="{ 'is-ready': view.ready, 'is-stamped': view.fresh, 'is-waiting': !onScreen }"
    :style="{ '--new': view.fresh }"
    aria-label="Stamp card"
  >
    <div class="card-top flex items-center gap-3 rounded-t-2xl px-4.5 py-4">
      <span class="card-tile grid size-8.5 shrink-0 place-items-center overflow-hidden rounded-lg">
        <img
          v-if="logoUrl"
          :src="logoUrl"
          alt=""
          class="size-full object-cover"
        >
        <UIcon
          v-else
          name="i-lucide-coffee"
          class="size-4.5"
        />
      </span>
      <p class="min-w-0 flex-1">
        <span class="block truncate font-semibold">{{ name }}</span>
        <span
          class="card-quiet block text-sm"
          aria-hidden="true"
        >Stamp card</span>
      </p>
      <p class="shrink-0 text-3xl/none font-bold tabular-nums">
        <span class="sr-only">{{ view.filled }} of {{ card.goal }} stamps</span>
        <UIcon
          v-if="view.ready"
          name="i-lucide-gift"
          class="block size-7.5"
        />
        <span
          v-else
          aria-hidden="true"
        >{{ view.filled }}<span class="text-base font-semibold"> / {{ card.goal }}</span></span>
      </p>
    </div>

    <div class="card-bottom relative rounded-b-2xl px-4.5 pt-4.5 pb-4">
      <div class="card-tear absolute inset-x-4.5 -top-px border-t-2 border-dashed" />
      <ol
        class="grid gap-2.5"
        :class="{ 8: 'grid-cols-4', 10: 'grid-cols-5', 12: 'grid-cols-6' }[card.goal]"
        aria-hidden="true"
      >
        <li
          v-for="(_, index) in card.goal"
          :key="`${card.goal}-${index}`"
          class="card-place relative grid aspect-square place-items-center rounded-full border-2 border-dashed font-semibold tabular-nums"
          :class="{ 'is-redrawn': redrawn }"
          :style="{ '--at': index }"
        >
          <UIcon
            v-if="index === card.goal - 1"
            name="i-lucide-gift"
            class="size-[46%]"
          />
          <template v-else>
            {{ index + 1 }}
          </template>
          <span
            v-if="index < view.filled"
            class="card-stamp absolute -inset-0.5 grid place-items-center rounded-full"
            :class="{ 'is-new': index >= freshFrom }"
            :style="{ '--tilt': `${TILT[index]}deg`, '--nth': index - freshFrom }"
          >
            <UIcon
              :name="index === card.goal - 1 ? 'i-lucide-gift' : 'i-lucide-coffee'"
              class="size-[48%]"
            />
          </span>
        </li>
      </ol>
      <p class="mt-3.5 text-center font-semibold text-balance">
        {{ title }}
        <span
          v-if="detail"
          class="card-quiet block text-sm font-normal"
        >{{ detail }}</span>
      </p>
      <slot />
    </div>
  </section>
</template>

<style scoped>
/* What utilities can't say: one card in the cafe's brown whatever the page's mode, its cut and its motion (ui.md §11). */
.stamp-card {
  --notch: 0.625rem;
  --card: var(--ui-color-primary-900);
  --card-text: var(--ui-color-primary-50);
  --card-quiet: var(--ui-color-primary-200);
  --card-line: var(--ui-color-primary-700);
  --card-place: var(--ui-color-primary-500);
  --card-stamp: var(--ui-color-primary-100);
  --card-ring: var(--ui-color-primary-800);
  color: var(--card-text);
  filter: drop-shadow(0 6px 14px rgb(0 0 0 / 25%));
}

.stamp-card.is-ready {
  --card: var(--ui-color-success-900);
  --card-text: var(--ui-color-success-50);
  --card-quiet: var(--ui-color-success-200);
  --card-line: var(--ui-color-success-400);
  --card-place: var(--ui-color-success-400);
  --card-stamp: var(--ui-color-success-100);
  --card-ring: var(--ui-color-success-800);
}

.card-top,
.card-bottom {
  background: var(--card);
}

.card-top {
  mask:
    radial-gradient(circle at 0 100%, transparent var(--notch), black calc(var(--notch) + 0.5px)) left / 51% 100%
      no-repeat,
    radial-gradient(circle at 100% 100%, transparent var(--notch), black calc(var(--notch) + 0.5px)) right / 51% 100%
      no-repeat;
}

.card-bottom {
  mask:
    radial-gradient(circle at 0 0, transparent var(--notch), black calc(var(--notch) + 0.5px)) left / 51% 100% no-repeat,
    radial-gradient(circle at 100% 0, transparent var(--notch), black calc(var(--notch) + 0.5px)) right / 51% 100%
      no-repeat;
}

.card-tile {
  background: var(--card-stamp);
  color: var(--card);
}

.card-quiet {
  color: var(--card-quiet);
}

.card-tear {
  border-color: var(--card-line);
}

.card-place {
  border-color: var(--card-place);
  color: var(--card-quiet);
}

.card-stamp {
  rotate: var(--tilt);
  background: var(--card-stamp);
  color: var(--card);
  box-shadow:
    inset 0 0 0 3px var(--card-stamp),
    inset 0 0 0 4.5px var(--card-ring);
}

@media (prefers-reduced-motion: no-preference) {
  .card-stamp.is-new {
    animation: stamp-in 360ms var(--ease-glide) calc(350ms + var(--nth) * 380ms) backwards;
  }

  /* The card gives a little under each one. */
  .stamp-card.is-stamped {
    animation: stamp-hit 380ms linear 560ms var(--new);
  }

  .stamp-card.is-ready:not(.is-stamped) .card-stamp {
    animation: stamp-pulse 420ms var(--ease-glide) calc(var(--at) * 60ms);
  }

  .card-place.is-redrawn {
    animation: place-in 240ms var(--ease-glide) calc(var(--at) * 18ms) backwards;
  }

  .stamp-card.is-waiting,
  .stamp-card.is-waiting .card-stamp {
    animation-play-state: paused;
  }
}

@keyframes stamp-in {
  from {
    opacity: 0;
    transform: scale(2.4);
  }

  60% {
    opacity: 1;
    transform: scale(0.9);
  }
}

@keyframes stamp-hit {
  0%,
  42%,
  100% {
    transform: none;
  }

  21% {
    transform: translateY(3px) rotate(0.4deg);
  }
}

@keyframes stamp-pulse {
  50% {
    transform: scale(1.14);
  }
}

@keyframes place-in {
  from {
    opacity: 0;
    transform: scale(0.7);
  }
}
</style>
