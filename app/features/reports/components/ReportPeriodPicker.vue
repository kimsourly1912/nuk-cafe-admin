<script setup lang="ts">
/**
 * The report's period (D111, reworked in D126): presets (Today, Yesterday, Last 7 days, This month)
 * and a calendar range, at most `REPORT_MAX_DAYS` days, never after today. Dates are business dates
 * in the branch's zone; `today` comes from the server.
 *
 * - From `sm`: a popover, presets beside the calendar (two months from `lg`). The first click starts the range, the hover
 *   highlights up to the pointer, the second click applies it. Days that would make the range too
 *   long are disabled while choosing (Reka's own `maximumDays` lit the whole allowed window instead).
 * - Phones: a bottom sheet. Presets as large rows (a tap applies); Custom range opens one month with
 *   a From / To line, and nothing applies until Apply, so a wrong tap is easy to fix.
 */
import type { DateValue } from '@internationalized/date'
import { parseDate } from '@internationalized/date'
import { REPORT_MAX_DAYS } from '#shared/contracts/report-values'
import type { Period } from '../utils/period'
import { beyondRangeLimit, dateLabel, freeDaysBack, periodButtonLabel, periodLabel, PRESETS, presetOf, presetPeriod, withinDaysBack } from '../utils/period'

const props = defineProps<{ period: Period, today: string, report: 'summary' | 'items' | 'orders' }>()
const emit = defineEmits<{ change: [period: Period] }>()

const { isCompact, isExpanded } = useLayoutContext()
const open = ref(false)
/** Phones: the presets, or the calendar for a custom range. */
const step = ref<'presets' | 'custom'>('presets')

type Range = { start: DateValue | undefined, end: DateValue | undefined }
/** The calendar's range while choosing: the first click sets `start`, the second `end`. */
const range = shallowRef<Range>({ start: undefined, end: undefined })
/** The month the calendar shows first: with two months, the one before the period's end, so today's month is on the right. */
const view = shallowRef<DateValue>(parseDate(props.today))
watch(open, (isOpen) => {
  if (!isOpen) return
  range.value = { start: parseDate(props.period.from), end: parseDate(props.period.to) }
  const end = parseDate(props.period.to)
  view.value = isExpanded.value ? end.subtract({ months: 1 }) : end
  step.value = 'presets'
})

const active = computed(() => presetOf(props.period, props.today))
// The button's name starts with what it shows ("Today"), then the dates: speech input says what it
// sees (axe: label-content-name-mismatch).
const buttonName = computed(() => {
  const shown = periodButtonLabel(props.period, props.today)
  const dates = periodLabel(props.period)
  return shown === dates ? `Period: ${dates}` : `${shown}, period: ${dates}`
})
const maxValue = computed(() => parseDate(props.today))
/** While a range is half chosen, days too far from its first day can't end it. */
const isDateDisabled = (day: DateValue) => {
  const { start, end } = range.value
  return !!start && !end && beyondRangeLimit(start.toString(), day.toString())
}

// Days that aren't in the cafe's plan (D328): shown faded, and choosing them opens the plan window.
const { needs } = usePlan()
const planWindow = usePlanWindow()
const needFor = (period: Period) => (withinDaysBack(period, props.today, freeDaysBack(props.report)) ? undefined : needs('fullReports'))
const presets = computed(() => PRESETS.map(preset => ({ ...preset, need: needFor(presetPeriod(preset.id, props.today)) })))
/** Its days outside the plan are faded; the hint (and this name) says why. */
const limited = computed(() => Boolean(needs('fullReports')))
const calendarName = computed(() => (limited.value ? 'Custom range, faded days are not in your plan' : 'Custom range'))
/** No other day at all: Custom range has nothing to choose from. */
const customNeed = computed(() => (freeDaysBack(props.report) ? undefined : needs('fullReports')))

function choose(next: Period) {
  open.value = false
  const need = needFor(next)
  if (need) return void planWindow.open(need)
  if (next.from !== props.period.from || next.to !== props.period.to) emit('change', next)
}

function chooseRange() {
  const { start, end } = range.value
  if (start && end) choose({ from: start.toString(), to: end.toString() })
}

// From `sm` the second click applies the range; on phones, Apply does. Opening the picker sets the
// range to the current period, which isn't a choice.
watch(range, (value) => {
  if (!open.value || isCompact.value || !value.start || !value.end) return
  if (value.start.toString() !== props.period.from || value.end.toString() !== props.period.to) chooseRange()
})

function startCustom() {
  if (customNeed.value) {
    open.value = false
    return void planWindow.open(customNeed.value)
  }
  range.value = { start: undefined, end: undefined }
  // The branch's month, not the browser's: the business date comes from the server.
  view.value = parseDate(props.today)
  step.value = 'custom'
}
</script>

<template>
  <AppDrawer
    v-if="isCompact"
    v-model:open="open"
    :title="step === 'presets' ? 'Period' : 'Custom range'"
    :description="step === 'presets' ? 'Choose the days to report on.' : limited ? 'Faded days are not in your plan.' : `Choose the first and last day, at most ${REPORT_MAX_DAYS} days.`"
    :ui="{ footer: 'flex-row gap-2' }"
  >
    <UButton
      color="neutral"
      variant="outline"
      icon="i-lucide-calendar"
      trailing-icon="i-lucide-chevron-down"
      :label="periodButtonLabel(period, today)"
      :aria-label="buttonName"
    />

    <template #body>
      <ul
        v-if="step === 'presets'"
        aria-label="Quick periods"
        class="divide-y divide-default"
      >
        <li
          v-for="preset in presets"
          :key="preset.id"
        >
          <UButton
            :label="preset.label"
            color="neutral"
            variant="ghost"
            size="lg"
            block
            :trailing-icon="preset.need ? 'i-lucide-lock' : active === preset.id ? 'i-lucide-check' : undefined"
            :aria-label="preset.need && `${preset.label}, ${planLockText(preset.need)}`"
            :ui="preset.need && { label: 'text-muted', trailingIcon: 'text-dimmed' }"
            :aria-pressed="active === preset.id"
            class="justify-between rounded-none px-1 py-3"
            @click="choose(presetPeriod(preset.id, today))"
          />
        </li>
        <li>
          <UButton
            label="Custom range"
            color="neutral"
            variant="ghost"
            size="lg"
            block
            :trailing-icon="customNeed ? 'i-lucide-lock' : 'i-lucide-chevron-right'"
            :aria-label="customNeed && `Custom range, ${planLockText(customNeed)}`"
            :ui="customNeed && { label: 'text-muted', trailingIcon: 'text-dimmed' }"
            :aria-pressed="!active"
            class="justify-between rounded-none px-1 py-3"
            @click="startCustom"
          />
        </li>
      </ul>

      <div
        v-else
        class="space-y-3"
      >
        <p
          class="flex gap-2 rounded-md bg-elevated/50 px-3 py-2 text-sm"
          aria-live="polite"
        >
          <span><span class="text-muted">From</span> {{ range.start ? dateLabel(range.start.toString()) : 'choose a day' }}</span>
          <span
            v-if="range.start"
            class="text-muted"
          >·</span>
          <span v-if="range.start"><span class="text-muted">To</span> {{ range.end ? dateLabel(range.end.toString()) : 'choose a day' }}</span>
        </p>
        <UCalendar
          v-model="range"
          v-model:placeholder="view"
          range
          size="lg"
          :max-value="maxValue"
          :is-date-disabled="isDateDisabled"
          :aria-label="calendarName"
          class="w-full"
        >
          <template #day="{ day }">
            <span :class="needFor({ from: day.toString(), to: day.toString() }) && 'text-muted'">{{ day.day }}</span>
          </template>
        </UCalendar>
      </div>
    </template>

    <template
      v-if="step === 'custom'"
      #footer
    >
      <UButton
        label="Back"
        color="neutral"
        variant="outline"
        icon="i-lucide-chevron-left"
        @click="step = 'presets'"
      />
      <UButton
        label="Apply"
        class="flex-1 justify-center"
        :disabled="!range.start || !range.end"
        @click="chooseRange"
      />
    </template>
  </AppDrawer>

  <UPopover
    v-else
    v-model:open="open"
    :content="{ align: 'start' }"
  >
    <UButton
      color="neutral"
      variant="outline"
      icon="i-lucide-calendar"
      trailing-icon="i-lucide-chevron-down"
      :label="periodButtonLabel(period, today)"
      :aria-label="buttonName"
    />

    <template #content>
      <div class="flex">
        <ul
          aria-label="Quick periods"
          class="flex w-40 flex-col gap-1 border-e border-default p-2"
        >
          <li
            v-for="preset in presets"
            :key="preset.id"
          >
            <UButton
              :label="preset.label"
              color="neutral"
              :variant="active === preset.id ? 'soft' : 'ghost'"
              :trailing-icon="preset.need && 'i-lucide-lock'"
              :aria-label="preset.need && `${preset.label}, ${planLockText(preset.need)}`"
              :ui="preset.need && { label: 'text-muted', trailingIcon: 'ms-auto text-dimmed' }"
              :aria-pressed="active === preset.id"
              class="w-full"
              @click="choose(presetPeriod(preset.id, today))"
            />
          </li>
        </ul>
        <div class="p-2">
          <UCalendar
            v-model="range"
            v-model:placeholder="view"
            range
            :number-of-months="isExpanded ? 2 : 1"
            :max-value="maxValue"
            :is-date-disabled="isDateDisabled"
            :aria-label="calendarName"
          >
            <template #day="{ day }">
              <span :class="needFor({ from: day.toString(), to: day.toString() }) && 'text-muted'">{{ day.day }}</span>
            </template>
          </UCalendar>
          <p class="px-2 pt-1 text-xs text-muted">
            {{ limited ? 'Faded days are not in your plan' : `Choose the first and last day · at most ${REPORT_MAX_DAYS} days` }}
          </p>
        </div>
      </div>
    </template>
  </UPopover>
</template>
