<script setup lang="ts">
/**
 * A `UButton` for something the cafe's plan may not include (D328). With `need`, it is faded, says so
 * to a screen reader, and opens the plan window instead of doing its work (its `to` and `@click`).
 * It stays a real button, never `disabled`: it still does something. Without `need`, a plain `UButton`.
 *
 * @example
 * <PlanButton :need="needs('promotions')" label="New promotion" icon="i-lucide-plus" @click="create()" />
 */
import type { PlanNeed } from '#shared/contracts/plan-values'

defineOptions({ inheritAttrs: false })
const props = defineProps<{ need?: PlanNeed, label?: string, ariaLabel?: string }>()

const attrs = useAttrs()
const { open } = usePlanWindow()

/** Its look and place stay; what it did, and its busy or primary state, don't. */
const LOOK = ['class', 'size', 'block', 'data-testid', 'ui']
const look = () => Object.fromEntries(Object.entries(attrs).filter(([name]) => LOOK.includes(name)))
</script>

<template>
  <UButton
    v-if="need"
    v-bind="look()"
    :label="label"
    :aria-label="`${ariaLabel ?? label}, ${planLockText(need)}`"
    aria-haspopup="dialog"
    icon="i-lucide-lock"
    color="neutral"
    variant="outline"
    :ui="{ base: 'text-muted' }"
    data-plan-locked
    @click="open(props.need)"
  />
  <UButton
    v-else
    v-bind="$attrs"
    :label="label"
    :aria-label="ariaLabel"
  />
</template>
