<script setup lang="ts">
/**
 * One line of the customer's order (D343, D345), the same on Your order and in the card beside the menu:
 * the photo, the name, the choices and the price; under them Edit, only for an item with something to
 * choose, and the quantity ("−" at 1 is a bin: it removes, with Undo). A line that can't be ordered says
 * so and offers Remove in place of the quantity.
 *
 * It only shows: where the price comes from (the server's quote or the menu) is the parent's.
 */
import type { OrderLineView } from '../utils/order-line'
import { MAX_LINE_QUANTITY } from '../utils/cart'

defineProps<{
  line: OrderLineView
  /** In the card beside the menu. */
  small?: boolean
  /** Its price is on its way: placeholders where the photo, the choices and the price go. */
  loading?: boolean
  disabled?: boolean
  /** Edit was tapped and the item's choices are on their way. */
  opening?: boolean
}>()
const emit = defineEmits<{ 'set-quantity': [quantity: number], 'edit': [] }>()
</script>

<template>
  <li
    class="grid items-start gap-x-3 gap-y-0.5 border-default"
    :class="small ? 'grid-cols-[2.75rem_minmax(0,1fr)_auto] py-3 not-last:border-b' : 'border-b grid-cols-[3.5rem_minmax(0,1fr)_auto] py-3.5'"
    :aria-label="line.name"
  >
    <USkeleton
      v-if="loading"
      class="row-span-2 rounded-xl"
      :class="small ? 'size-11' : 'size-14'"
    />
    <MenuItemImage
      v-else
      :image="line.image"
      :src="line.imageUrl"
      usage="card"
      :muted="Boolean(line.problem)"
      class="row-span-2 rounded-xl"
      :class="small ? 'size-11' : 'size-14'"
    />
    <div class="min-w-0">
      <p
        class="font-semibold wrap-break-word"
        :class="line.problem ? 'text-muted' : 'text-highlighted'"
      >
        {{ line.name }}
      </p>
      <USkeleton
        v-if="loading"
        class="mt-1.5 h-3.5 w-40 max-w-full"
      />
      <p
        v-else-if="line.detail"
        class="text-sm wrap-break-word text-muted"
      >
        {{ line.detail }}
      </p>
      <UBadge
        v-if="line.promotion"
        :label="line.promotion"
        icon="i-lucide-badge-percent"
        color="success"
        variant="soft"
        class="mt-1 whitespace-normal"
      />
      <UBadge
        v-if="line.problem"
        :label="line.problem"
        color="error"
        variant="soft"
        class="mt-1 whitespace-normal"
      />
      <!-- Only an order from before D345 that still waits for its answer -->
      <p
        v-if="line.note"
        class="text-sm wrap-break-word text-muted italic"
      >
        “{{ line.note }}”
      </p>
    </div>
    <USkeleton
      v-if="loading"
      class="h-5 w-12"
    />
    <p
      v-else
      class="text-end font-semibold text-highlighted tabular-nums"
    >
      <template v-if="line.totalMinor !== null">
        {{ formatMinor(line.totalMinor) }}
      </template>
      <s
        v-if="line.wasMinor !== null"
        class="block text-sm font-normal text-muted"
      ><span class="sr-only">was </span>{{ formatMinor(line.wasMinor) }}</s>
    </p>

    <div class="col-start-2 col-end-[-1] flex min-h-10 flex-wrap items-center justify-between gap-2">
      <UButton
        v-if="line.canEdit"
        label="Edit"
        icon="i-lucide-sliders-horizontal"
        color="neutral"
        variant="soft"
        :disabled="disabled"
        :loading="opening"
        :aria-label="`Edit ${line.name}`"
        @click="emit('edit')"
      />
      <UButton
        v-if="line.problem"
        label="Remove"
        color="neutral"
        variant="outline"
        :disabled="disabled"
        :aria-label="`Remove ${line.name}`"
        @click="emit('set-quantity', 0)"
      />
      <QuantityStepper
        v-else
        :model-value="line.quantity"
        :min="0"
        :max="MAX_LINE_QUANTITY"
        :disabled="disabled"
        :label="line.name"
        class="ms-auto"
        @update:model-value="value => emit('set-quantity', value)"
      />
    </div>
  </li>
</template>
