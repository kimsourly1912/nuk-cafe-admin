<script setup lang="ts">
/**
 * Nuxt UI's `UDrawer` whose content never drags it (owner, 2026-10-02; ui.md → Overlays), so
 * scrolling or tapping a stepper never moves or closes it. It closes with its X, a tap outside,
 * Escape or Back: a phone's Back or edge swipe closes it and stays on the page (D201). Use it for
 * every drawer and bottom sheet; `UDrawer` itself is a lint error outside this file.
 *
 * `handle` (D339, the customer's bottom sheets): on a phone, a small handle at the top that pulls
 * the sheet down; still only the handle. Off by default: the workspaces' drawers have none. While the
 * sheet isn't `dismissible` the handle stays but doesn't answer.
 *
 * Every prop, event and slot is `UDrawer`'s; `close` (the header's X) is on unless set to `false`.
 * `routed` and `@back` are `<AppModal>`'s.
 */
import type { DrawerProps } from '@nuxt/ui'
import { UDrawer } from '#components'

defineOptions({ inheritAttrs: false })
const attrs = useAttrs()
const { close = true, handle = false, ui, dismissible = true, routed = false, onBack } = defineProps<{
  handle?: boolean
  close?: DrawerProps['close']
  ui?: DrawerProps['ui']
  dismissible?: boolean
  routed?: boolean
  onBack?: () => void
}>()
const open = defineModel<boolean>('open', { default: false })

useOverlayBack(() => open.value && !routed, () => {
  if (onBack) onBack()
  else if (dismissible) open.value = false
})

// The header and footer get their own padding and rule, so a scrolling body never runs into them.
// A consumer's `ui.header` / `ui.footer` is merged in, not replaced. The body scrolls with a thin
// scrollbar unless a consumer sets its own `ui.body` (the layout hides it on purpose).
const drawerUi = computed<DrawerProps['ui']>(() => ({
  ...ui,
  // `!`: vaul's own stylesheet isn't in a layer. A finger on the handle pulls instead of scrolling,
  // and the strip that answers is wider than the handle.
  handle: ['mt-2! touch-none! sm:hidden [&>span]:w-40!', !dismissible && 'pointer-events-none', ui?.handle].filter(Boolean).join(' '),
  header: [handle && 'max-sm:pt-2', 'pb-3 border-b border-default', ui?.header].filter(Boolean).join(' '),
  footer: ['pt-3 border-t border-default', ui?.footer].filter(Boolean).join(' '),
}))
</script>

<template>
  <UDrawer
    v-bind="attrs"
    v-model:open="open"
    :dismissible="dismissible"
    :close="close"
    :handle="handle"
    handle-only
    :ui="drawerUi"
  >
    <template
      v-for="(_, name) in $slots"
      #[name]="slotProps"
    >
      <slot
        :name="name"
        v-bind="slotProps ?? {}"
      />
    </template>
  </UDrawer>
</template>
