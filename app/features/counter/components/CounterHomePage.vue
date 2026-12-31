<script setup lang="ts">
/**
 * The counter's home (`/counter`, D102): someone who works at one branch goes straight to its
 * queue; someone at several (or an admin) picks one.
 */
import { useDocumentVisibility, useOnline } from '@vueuse/core'
import { useCounterSession } from '../composables/useCounterSession'

const tenantPath = useTenantPath()

const { user, fetchSession, sessionError, signingOut, signOut } = useCounterSession()
const { paused: cafePaused } = useCafePause()
const branches = computed(() => user.value?.branches ?? [])

// The picker reads session state, so refreshing mounted API queries alone misses it.
const online = useOnline()
const visibility = useDocumentVisibility()
const checking = ref(false)
let check = 0
async function recheck() {
  if (!user.value || signingOut.value) return
  const started = ++check
  checking.value = true
  // fetchSession handles failures and discards obsolete responses. Keep the picker
  // hidden until the latest check finishes, even when tab return and reconnect overlap.
  await fetchSession()
  if (started === check) checking.value = false
}

watch([online, visibility], ([connected, state], [wasOnline, previous]) => {
  if (connected && (!wasOnline || (state === 'visible' && previous === 'hidden'))) void recheck()
})

watchEffect(() => {
  if (branches.value.length === 1) void navigateTo(tenantPath(`/counter/${branches.value[0]!.id}`), { replace: true })
})
</script>

<template>
  <TaskFrameSkeleton
    v-if="checking || branches.length === 1"
    :fields="0"
  />
  <TaskFrame v-else>
    <template #header>
      <div class="space-y-1">
        <h1 class="text-lg font-semibold">
          Choose a branch
        </h1>
        <p
          v-if="!sessionError"
          class="text-sm text-muted"
        >
          {{ user?.email }}
        </p>
      </div>
    </template>

    <UAlert
      v-if="cafePaused"
      role="status"
      color="warning"
      variant="subtle"
      icon="i-lucide-circle-pause"
      title="This cafe is paused: no new orders"
      description="Choose a branch to finish the orders it already has."
      class="mb-4"
    />
    <ApiErrorAlert
      v-if="sessionError"
      :error="sessionError"
      title="Could not check branch access"
      @retry="recheck"
    />
    <ul
      v-else
      class="space-y-2"
      aria-label="Branches"
    >
      <li
        v-for="branch in branches"
        :key="branch.id"
      >
        <UButton
          :to="tenantPath(`/counter/${branch.id}`)"
          :label="branch.name"
          :trailing-icon="'i-lucide-chevron-right'"
          :icon="branch.locked ? 'i-lucide-lock' : undefined"
          color="neutral"
          variant="outline"
          size="lg"
          block
          class="justify-between"
          :aria-describedby="branch.locked ? `locked-${branch.id}` : undefined"
        />
        <p
          v-if="branch.locked"
          :id="`locked-${branch.id}`"
          class="mt-1 text-sm text-muted"
        >
          Locked by the cafe's plan: finish its orders only.
        </p>
      </li>
    </ul>

    <template #footer>
      <div class="flex justify-center">
        <UButton
          label="Sign out"
          color="neutral"
          variant="ghost"
          block
          @click="signOut()"
        />
      </div>
    </template>
  </TaskFrame>
</template>
