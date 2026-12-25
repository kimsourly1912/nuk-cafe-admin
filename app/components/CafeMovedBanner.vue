<script setup lang="ts">
/**
 * "This cafe has moved" (D319): its web address changed while this page has something typed or
 * unpaid. The page goes on working and moves once that's done (`plugins/cafe-moved.client.ts`); the
 * button moves now, after the usual question about unsaved changes.
 */
const waiting = useCafeMoveWaiting()
const moved = useCafeMoved()
const { confirmLeave } = useLeaveGuard()

async function open() {
  const { pathname, search, hash } = window.location
  const target = moved.newAddress(`${pathname}${search}${hash}`)
  if (!target || !await confirmLeave()) return
  moved.carryDrafts()
  window.location.replace(target)
}
</script>

<template>
  <div
    v-if="waiting"
    role="status"
    class="pointer-events-auto w-fit max-w-full"
  >
    <UAlert
      color="info"
      variant="solid"
      icon="i-lucide-map-pin"
      title="This cafe has moved"
      :description="`Its web address is now /c/${moved.movedTo.value}. Finish what you're doing: this page then opens there by itself.`"
      orientation="horizontal"
      :actions="[{ label: 'Open it now', color: 'neutral', variant: 'solid', onClick: open }]"
    />
  </div>
</template>
