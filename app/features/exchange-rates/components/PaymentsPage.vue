<script setup lang="ts">
/**
 * Payments (`/admin/payments`, D102, the owner's frames): KHQR payments to review for owners
 * (D266), KHQR at the counter (step 10.15, D130), and the riel rate cash payments in riel use.
 * The current rate and who set it when, beside a Change rate form; below, the history (the latest
 * 20, the current one marked). A new rate applies from now on; each payment keeps the rate it used.
 * An untouched field follows a rate someone else sets; a typed one is kept, and saved only after
 * Reload, since the server refuses a rate based on an older one (D315).
 */
import type { TableColumn } from '@nuxt/ui'
import type { ExchangeRate, ExchangeRates } from '#shared/contracts/orders'
import { KHR_PER_USD_MAX, KHR_PER_USD_MIN, setExchangeRateSchema } from '#shared/contracts/orders'
import { useAuth } from '~/features/auth'
import { useExchangeRateMutations, useExchangeRates } from '../composables/useExchangeRates'
import KhqrReviewsCard from './KhqrReviewsCard.vue'
import KhqrSettingsCard from './KhqrSettingsCard.vue'

const { data, error, loading, refresh } = useExchangeRates()
// KHQR payments to review (D266): the cafe's owners only; the server checks it again.
const { can } = useAuth()
const reviewsKhqr = computed(() => can('payment:review'))
const { set } = useExchangeRateMutations()

/** `version` and `base`: the current rate the field started from. */
const state = reactive<{ version: number, khrPerUsd: number | undefined }>({ version: 0, khrPerUsd: undefined })
const base = ref<number>()
const form = useTemplateRef('form')
useFormErrorRecheck(form)

function startFrom(rates: ExchangeRates) {
  if (state.khrPerUsd === base.value) state.khrPerUsd = rates.current?.khrPerUsd
  base.value = rates.current?.khrPerUsd
  state.version = rates.version
}
watch(data, (rates) => {
  if (rates && state.khrPerUsd === base.value) startFrom(rates)
}, { immediate: true })

const saving = computed(() => set.pending)
const unchanged = computed(() => state.khrPerUsd === data.value?.current?.khrPerUsd)
const refused = ref(false)
const reloading = ref(false)
/** Another rate is current than the one a typed rate was based on. */
const stale = computed(() => refused.value || (!saving.value && !unchanged.value && (data.value?.version ?? 0) > state.version))

async function save() {
  if (state.khrPerUsd === undefined || stale.value || reloading.value) return
  const result = await set.execute({ version: state.version, khrPerUsd: state.khrPerUsd })
  if (result.ok) {
    base.value = state.khrPerUsd
    startFrom(result.data)
  }
  else if (result.status === 'error' && result.error.code === 'VERSION_CONFLICT') {
    refused.value = true
  }
}

/** Shows the rate now current and keeps the typed one, so saving again sets it on purpose. */
async function reload() {
  reloading.value = true
  await refresh()
  reloading.value = false
  if (error.value || !data.value) return
  startFrom(data.value)
  refused.value = false
}

const columns: TableColumn<ExchangeRate>[] = [
  { accessorKey: 'effectiveFrom', header: 'Date' },
  { accessorKey: 'khrPerUsd', header: 'Rate' },
  { id: 'setBy', header: 'Set by' },
]
</script>

<template>
  <UDashboardPanel
    id="payments"
    class="page-narrow"
  >
    <template #header>
      <UDashboardNavbar title="Payments">
        <template #leading>
          <UDashboardSidebarCollapse />
        </template>
      </UDashboardNavbar>
    </template>

    <template #body>
      <div class="space-y-6">
        <KhqrReviewsCard v-if="reviewsKhqr" />
        <KhqrSettingsCard />
        <ApiErrorAlert
          v-if="error"
          :error="error"
          title="Could not load the riel rate"
          @retry="refresh()"
        />
        <template v-else>
          <UCard
            as="section"
            aria-labelledby="riel-rate"
          >
            <template #header>
              <h2
                id="riel-rate"
                class="font-semibold text-highlighted"
              >
                Riel exchange rate
              </h2>
              <p class="text-sm text-muted">
                Used for cash payments in riel at the counter, rounded up to ៛100.
              </p>
            </template>

            <div class="grid gap-6 md:grid-cols-2 md:items-start">
              <div class="space-y-1 rounded-md bg-elevated/50 p-4">
                <p class="text-sm text-muted">
                  Current rate
                </p>
                <USkeleton
                  v-if="loading"
                  class="h-10 w-40"
                />
                <template v-else-if="data?.current">
                  <p class="text-4xl font-semibold text-highlighted tabular-nums">
                    {{ formatRiel(data.current.khrPerUsd) }}
                    <span class="text-base font-normal text-muted">per $1</span>
                  </p>
                  <p class="text-sm text-muted">
                    Set by {{ data.current.setBy.name }} · {{ formatDateTime(data.current.effectiveFrom) }}
                  </p>
                </template>
                <UAlert
                  v-else
                  color="warning"
                  variant="subtle"
                  icon="i-lucide-triangle-alert"
                  title="No rate yet"
                  description="The counter can't take cash in riel until a rate is set."
                />
              </div>

              <!-- First load (D238): the field would show empty, then the current rate. -->
              <div
                v-if="loading"
                class="space-y-3"
              >
                <USkeleton class="h-4 w-24" />
                <USkeleton class="h-8 w-full" />
                <USkeleton class="h-4 w-full" />
                <USkeleton class="h-4 w-2/3" />
                <USkeleton class="h-8 w-24" />
              </div>
              <UForm
                v-else
                id="rate-form"
                ref="form"
                :schema="setExchangeRateSchema"
                :state="state"
                :validate-on="['input', 'change']"
                :disabled="saving"
                class="space-y-3"
                @submit="save"
                @error="focusFirstInvalid"
              >
                <UAlert
                  v-if="stale"
                  color="warning"
                  variant="subtle"
                  icon="i-lucide-triangle-alert"
                  title="Someone else changed the riel rate"
                  description="Reload to see the rate now in use; what you typed stays here. Check it, then save again."
                  :actions="[{ label: 'Reload', color: 'neutral', variant: 'outline', loading: reloading, onClick: reload }]"
                />
                <UFormField
                  label="Riel per $1"
                  name="khrPerUsd"
                  :help="`Between ${formatRiel(KHR_PER_USD_MIN)} and ${formatRiel(KHR_PER_USD_MAX)}. From now on; payments keep the rate they used.`"
                  required
                >
                  <UInputNumber
                    v-model="state.khrPerUsd"
                    :min="KHR_PER_USD_MIN"
                    :max="KHR_PER_USD_MAX"
                    :step="10"
                    :step-snapping="false"
                    class="w-full"
                  />
                </UFormField>
                <UButton
                  type="submit"
                  label="Save rate"
                  :loading="saving"
                  :disabled="unchanged || stale || reloading || state.khrPerUsd === undefined"
                />
              </UForm>
            </div>
          </UCard>

          <UCard
            as="section"
            aria-labelledby="rate-history"
            :ui="{ body: 'p-0 sm:p-0' }"
          >
            <template #header>
              <h2
                id="rate-history"
                class="font-semibold text-highlighted"
              >
                Rate history
              </h2>
            </template>
            <UTable
              :data="data?.history ?? []"
              :columns="columns"
              :loading="loading"
              empty="No rate has been set yet."
            >
              <template #effectiveFrom-cell="{ row }">
                {{ formatDateTime(row.original.effectiveFrom) }}
                <UBadge
                  v-if="row.index === 0"
                  label="Current"
                  color="success"
                  variant="subtle"
                  size="sm"
                  class="ms-2"
                />
              </template>
              <template #khrPerUsd-cell="{ row }">
                <span class="tabular-nums">{{ formatRiel(row.original.khrPerUsd) }}</span>
              </template>
              <template #setBy-cell="{ row }">
                {{ row.original.setBy.name }}
              </template>
            </UTable>
          </UCard>
        </template>
      </div>
    </template>
  </UDashboardPanel>
</template>
