<script setup lang="ts">
/**
 * Send to Telegram (step 8.1c, D112, the owner's frames): a report as it's shown on the page, to
 * one connected chat. The preview is the message the server will send; a group shows who will see
 * it; Attach CSV adds the report's file. Retries and status checks reuse the request's key.
 */
import type { RadioGroupItem } from '@nuxt/ui'
import type { SendableReport } from '#shared/contracts/notifications'
import { REPORT_DELIVERY_IN_PROGRESS, REPORT_DELIVERY_UNCERTAIN, REPORT_DESTINATION_UNAVAILABLE, REPORT_PREVIEW_CHANGED } from '#shared/contracts/notifications'
import { useAuth } from '~/features/auth'
import { reportAttemptScope, useReportAttempts } from '../composables/useReportAttempts'
import { useReportDestinations, useSendReport, useTelegramPreview } from '../composables/useReports'

const tenantPath = useTenantPath()

const props = defineProps<{
  kind: SendableReport
  /** "Summary · Today (30 Sep)". */
  title: string
  /** The page's query, as text. */
  query: Record<string, string>
}>()
const emit = defineEmits<{ close: [sent: boolean] }>()

const { isCompact } = useLayoutContext()
const destinations = useReportDestinations()
const report = computed(() => ({ kind: props.kind, query: props.query }))
const attachCsv = ref(false)
const preview = useTelegramPreview(() => ({ ...report.value, attachCsv: attachCsv.value }))
const send = useSendReport()

const connected = computed(() => (destinations.data.value?.destinations ?? []))
const destinationId = ref<string>()
const { user } = useAuth()
const identity = useSessionIdentity()
const slug = useTenantSlug()
const attempts = useReportAttempts()
const scope = ref<string>()
const failure = ref<string>()
let open = true
onScopeDispose(() => {
  open = false
})

watch([slug, () => user.value?.userId, identity.generation, report], async ([cafe, userId, , request], _old, onCleanup) => {
  scope.value = undefined
  if (!userId) return
  let current = true
  onCleanup(() => (current = false))
  const next = await reportAttemptScope(cafe, userId, request).catch(() => undefined)
  if (current) scope.value = next
}, { immediate: true })
const attempt = computed(() => scope.value ? attempts.entries.value[scope.value] : undefined)
const recovering = computed(() => Boolean(attempt.value && attempt.value.state !== 'sent'))
watch([scope, attempt], ([key, saved], previous) => {
  if (saved && (saved.state !== 'sent' || key !== previous?.[0])) {
    destinationId.value = saved.destinationId
    attachCsv.value = saved.attachCsv
  }
  else if (key !== previous?.[0]) {
    failure.value = undefined
    destinationId.value = connected.value.find(d => d.status === 'connected')?.id
    attachCsv.value = false
  }
}, { immediate: true })

watch(connected, (list) => {
  if (!recovering.value && destinationId.value === undefined) {
    destinationId.value = list.find(d => d.status === 'connected')?.id
  }
}, { immediate: true })

const chosen = computed(() => connected.value.find(d => d.id === destinationId.value))
const currentPreview = computed(() => preview.status.value === 'success' ? preview.data.value : undefined)
const canSendNew = computed(() => destinations.status.value === 'success' && chosen.value?.status === 'connected' && Boolean(currentPreview.value?.receipt))
const items = computed<RadioGroupItem[]>(() => connected.value.map(d => ({
  value: d.id,
  label: d.title,
  description: d.status === 'blocked'
    ? 'Blocked: reconnect it on the Telegram page'
    : d.kind === 'group' ? 'Group' : 'Private chat',
  disabled: d.status === 'blocked',
})))

function close(sent: boolean) {
  open = false
  emit('close', sent)
}

const reviewing = ref(false)
const locked = computed(() => send.pending || reviewing.value || recovering.value)
const confirm = useConfirm()
const attemptTitle = computed(() => {
  const state = attempt.value?.state
  if (state === 'sent' && !failure.value) return 'Report sent'
  if (state === 'failed') return 'Delivery incomplete'
  if (state === 'checking' || state === 'uncertain') return 'Delivery unconfirmed'
  return undefined
})
const attemptMessage = computed(() => failure.value ?? {
  sent: 'The previous copy was sent to Telegram.',
  failed: 'Try again to finish the saved report.',
  checking: 'Check delivery to continue with the saved report.',
  uncertain: 'Check the Telegram chat before sending another copy.',
}[attempt.value?.state ?? 'checking'])
const submitLabel = computed(() => {
  const state = attempt.value?.state
  if (state === 'failed') return 'Try again'
  if (state === 'checking' || state === 'uncertain') return 'Check delivery'
  return state === 'sent' ? 'Send another copy' : 'Send'
})

async function submit() {
  const reportScope = scope.value
  const startedIn = identity.generation.value
  const previous = attempt.value
  const recover = Boolean(previous && previous.state !== 'sent')
  if (!reportScope || send.pending || reviewing.value || (!recover && !canSendNew.value)) return
  const isCurrent = () => open && startedIn === identity.generation.value && scope.value === reportScope
  if (previous?.state === 'sent') {
    reviewing.value = true
    try {
      if (!await confirm({ title: 'Send another copy?', description: 'This sends a separate copy of the report to Telegram.', confirmLabel: 'Send copy' })) return
    }
    finally {
      reviewing.value = false
    }
    if (!isCurrent() || send.pending || attempt.value?.key !== previous.key || !canSendNew.value) return
  }

  const id = recover ? previous!.destinationId : destinationId.value
  if (!id) return
  const saved = {
    key: recover ? previous!.key : crypto.randomUUID(),
    destinationId: id,
    attachCsv: recover ? previous!.attachCsv : attachCsv.value,
    state: 'checking' as const,
  }
  failure.value = undefined
  if (!attempts.save(reportScope, saved)) {
    failure.value = 'Could not save the delivery attempt in this tab. Check your browser storage and try again.'
    return
  }
  const result = await send.execute({
    report: report.value, destinationId: id, attachCsv: saved.attachCsv, key: saved.key,
    ...(recover ? { recover: true } : { preview: currentPreview.value?.receipt }),
  })
  if (startedIn !== identity.generation.value || attempts.entries.value[reportScope]?.key !== saved.key) return
  if (result.ok) {
    attempts.save(reportScope, { ...saved, state: 'sent' })
    if (isCurrent()) close(true)
  }
  else if (result.status === 'error') {
    const error = result.error
    if (error.code === REPORT_DESTINATION_UNAVAILABLE || error.code === REPORT_PREVIEW_CHANGED) {
      const cleared = previous?.state === 'sent' ? attempts.save(reportScope, previous) : attempts.remove(reportScope)
      if (!isCurrent()) return
      failure.value = cleared ? error.message : 'Could not reset the delivery attempt in this tab. Check your browser storage and try again.'
      if (error.code === REPORT_DESTINATION_UNAVAILABLE) {
        // An empty selection keeps a refresh from silently picking another recipient.
        destinationId.value = ''
        await destinations.refresh()
      }
      else await preview.refresh()
      return
    }
    // Not in the plan: this press sent nothing, and the plan window says it (D328). An earlier try
    // whose answer was lost may still have been sent: it stays, to check later.
    if (error.plan) {
      if (previous) attempts.save(reportScope, previous)
      else attempts.remove(reportScope)
      return
    }
    const state = error.code === REPORT_DELIVERY_UNCERTAIN
      ? 'uncertain'
      : error.code === REPORT_DELIVERY_IN_PROGRESS || error.retryable ? 'checking' : 'failed'
    attempts.save(reportScope, { ...saved, state })
    if (!isCurrent()) return
    failure.value = error.retryable
      ? 'The send status is unavailable. Check delivery to continue with the same report.'
      : error.message
    if (error.code === 'TELEGRAM_BLOCKED') destinations.refresh()
  }
}
</script>

<template>
  <AppModal
    :title="`Send ${title}`"
    description="To a Telegram chat connected on the Telegram page."
    :fullscreen="isCompact"
    :ui="{ body: 'space-y-5' }"
    @update:open="(open: boolean) => { if (!open) close(false) }"
  >
    <template #body>
      <ApiErrorAlert
        v-if="destinations.error.value"
        :error="destinations.error.value"
        title="Could not load the chats"
        @retry="destinations.refresh()"
      />
      <USkeleton
        v-else-if="!destinations.data.value"
        class="h-20"
      />
      <UAlert
        v-else-if="!connected.length"
        color="neutral"
        variant="subtle"
        icon="i-lucide-send"
        title="No Telegram chat is connected yet."
        description="Connect your private chat or a group first."
        :actions="[{ label: 'Open Telegram settings', to: tenantPath('/admin/telegram'), color: 'neutral', variant: 'outline', onClick: () => close(false) }]"
      />
      <template v-else>
        <URadioGroup
          v-model="destinationId"
          legend="Send to"
          :items="items"
          :disabled="locked"
        />
        <UAlert
          v-if="chosen?.kind === 'group'"
          color="warning"
          variant="subtle"
          icon="i-lucide-users"
          :title="`Everyone in ${chosen.title} will see these figures.`"
        />
        <UCheckbox
          v-model="attachCsv"
          label="Attach CSV"
          description="The report's file, with every matching row."
          :disabled="locked"
        />
      </template>

      <section
        v-if="!recovering"
        aria-labelledby="telegram-preview"
      >
        <h3
          id="telegram-preview"
          class="mb-2 text-sm font-medium text-highlighted"
        >
          Preview
        </h3>
        <ApiErrorAlert
          v-if="preview.error.value"
          :error="preview.error.value"
          title="Could not build the message"
          @retry="preview.refresh()"
        />
        <USkeleton
          v-else-if="!currentPreview"
          class="h-40"
        />
        <pre
          v-else
          class="max-h-72 overflow-y-auto rounded-md bg-elevated/50 p-3 font-sans text-sm whitespace-pre-wrap text-default"
        >{{ currentPreview.text }}</pre>
      </section>

      <UAlert
        v-if="attemptTitle || failure"
        :color="attemptTitle === 'Report sent' ? 'success' : attempt?.state === 'failed' || !recovering ? 'error' : 'warning'"
        variant="subtle"
        icon="i-lucide-circle-alert"
        :title="attemptTitle ?? 'Could not start delivery'"
        :description="attemptMessage"
      />
    </template>

    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton
          :label="recovering ? 'Close' : 'Cancel'"
          color="neutral"
          variant="outline"
          @click="close(false)"
        />
        <UButton
          :label="submitLabel"
          icon="i-lucide-send"
          :loading="send.pending"
          :disabled="!scope || reviewing || (!recovering && !canSendNew)"
          @click="submit()"
        />
      </div>
    </template>
  </AppModal>
</template>
