<script setup lang="ts">
import { useTimeoutFn } from '@vueuse/core'

/**
 * "A new version is ready" with Reload (D149), in the admin, the counter and the platform console,
 * whose tabs stay open all day. Later hides it for an hour (D338); the next page change updates
 * anyway (`plugins/new-version.client.ts`). Reload needs an answer from the server, and with unsaved
 * input gets the browser's own "Leave site?" first (the leave guard).
 */
const LATER_MS = 60 * 60_000
const available = useNewVersion()
const { isPending: later, start: remindLater } = useTimeoutFn(() => {}, LATER_MS, { immediate: false })

const { canReload } = usePageReload()
const checking = ref(false)
async function reload() {
  if (checking.value) return
  checking.value = true
  if (await canReload()) window.location.reload()
  checking.value = false
}
</script>

<template>
  <div
    v-if="available && !later"
    role="status"
    class="pointer-events-auto w-fit max-w-full"
  >
    <UAlert
      color="info"
      variant="solid"
      icon="i-lucide-refresh-cw"
      title="A new version of the app is ready"
      description="Reload to get it. It also updates when you open another page."
      orientation="horizontal"
      :actions="[
        { label: 'Later', color: 'neutral', variant: 'link', class: 'text-inverted', onClick: remindLater },
        { label: 'Reload', color: 'neutral', variant: 'solid', loading: checking, onClick: reload },
      ]"
    />
  </div>
</template>
