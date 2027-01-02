<script setup lang="ts">
/** Everything about the selected thing (D346): each gesture on the canvas is here too, for a keyboard. */
import type { DesignThing, MenuThing, ShapeThing, TextThing } from '#shared/contracts/menu-designs'
import { DESIGN_BLOCK_ITEMS_MAX, DESIGN_TEXT_MAX } from '#shared/contracts/menu-designs'
import { LIMITS, pageHeight } from '../utils/design'
import { turned } from '../utils/gestures'
import { thingName } from '../utils/menu-view'
import { useStudio } from '../composables/useStudioContext'
import ChoiceField from './ChoiceField.vue'
import ColorField from './ColorField.vue'
import FontField from './FontField.vue'
import RangeField from './RangeField.vue'

const { thing } = defineProps<{ thing: DesignThing }>()
const emit = defineEmits<{ done: [] }>()

const { editor, index } = useStudio()
const { design } = editor
const at = computed(() => design.value.things.findIndex(candidate => candidate.id === thing.id))
const name = computed(() => thingName(thing, index.value))

/** Shown while it is chosen; `editor.commit()` makes it one step to undo. */
const show = (change: Partial<DesignThing>) => editor.previewThing(thing.id, current => ({ ...current, ...change }) as DesignThing)
const set = (change: Partial<DesignThing>) => editor.changeThing(thing.id, current => ({ ...current, ...change }) as DesignThing)

const text = computed(() => (thing.type === 'text' ? thing : null))
const shape = computed(() => (thing.type === 'shape' ? thing : null))
const block = computed(() => (thing.type === 'menu' ? thing : null))

const showText = (change: Partial<TextThing>) => show(change as Partial<DesignThing>)
const setText = (change: Partial<TextThing>) => set(change as Partial<DesignThing>)
const showShape = (change: Partial<ShapeThing>) => show(change as Partial<DesignThing>)
const showBlock = (change: Partial<MenuThing>) => show(change as Partial<DesignThing>)
const setBlock = (change: Partial<MenuThing>) => set(change as Partial<DesignThing>)

const words = useTemplateRef('words')
function editWords() {
  const field = words.value?.textareaRef
  field?.focus()
  field?.select()
}
defineExpose({ editWords })

const ALIGNS = [
  { value: 'left' as const, icon: 'i-lucide-align-left', name: 'Left' },
  { value: 'center' as const, icon: 'i-lucide-align-center', name: 'Center' },
  { value: 'right' as const, icon: 'i-lucide-align-right', name: 'Right' },
]
const LAYOUTS = [{ value: 'list' as const, label: 'List' }, { value: 'pictures' as const, label: 'Pictures' }]
const columnChoices = computed(() => (block.value?.layout === 'pictures'
  ? [1, 2, 3, 4, 5, 6, 7, 8].map(value => ({ value, label: String(value), name: `${value} across` }))
  : [{ value: 1, label: '1 column' }, { value: 2, label: '2 columns' }]))

// --- The block's items: the ones shown, in order, then the rest of its category ---

const items = computed(() => {
  const current = block.value
  if (!current) return []
  const shown = current.itemIds.flatMap(id => index.value.items.get(id) ?? [])
  const rest = (index.value.categories.get(current.categoryId)?.items ?? []).filter(item => !current.itemIds.includes(item.id))
  return [...shown.map(item => ({ item, shown: true })), ...rest.map(item => ({ item, shown: false }))]
})
const toggled = (ids: readonly string[], id: string) => (ids.includes(id) ? ids.filter(candidate => candidate !== id) : [...ids, id])
const toggleBest = (id: string) => block.value && setBlock({ bestItemIds: toggled(block.value.bestItemIds, id) })
const toggleShown = (id: string) => block.value && setBlock({ itemIds: toggled(block.value.itemIds, id) })
/** Before or after its neighbor that is on the menu. */
function move(id: string, by: -1 | 1) {
  if (!block.value) return
  const ids = [...block.value.itemIds]
  const from = ids.indexOf(id)
  let to = from + by
  while (ids[to] && !index.value.items.has(ids[to]!)) to += by
  if (from < 0 || !ids[to]) return
  ids.splice(to, 0, ...ids.splice(from, 1))
  setBlock({ itemIds: ids })
}
const shownItems = computed(() => items.value.filter(entry => entry.shown))
const full = computed(() => (block.value?.itemIds.length ?? 0) >= DESIGN_BLOCK_ITEMS_MAX)
</script>

<template>
  <div class="flex items-center gap-2">
    <h2 class="min-w-0 flex-1 truncate font-semibold text-highlighted">
      {{ name }}
    </h2>
    <UButton
      label="Done"
      color="neutral"
      variant="outline"
      @click="emit('done')"
    />
  </div>

  <div class="flex gap-2">
    <UTooltip text="Copy">
      <UButton
        icon="i-lucide-copy"
        color="neutral"
        variant="soft"
        class="flex-1 justify-center"
        aria-label="Copy"
        @click="editor.duplicate(thing.id)"
      />
    </UTooltip>
    <UTooltip text="Move to the front">
      <UButton
        icon="i-lucide-arrow-up-to-line"
        color="neutral"
        variant="soft"
        class="flex-1 justify-center"
        aria-label="Move to the front"
        :disabled="at === design.things.length - 1"
        @click="editor.restack(thing.id, 'front')"
      />
    </UTooltip>
    <UTooltip text="Move to the back">
      <UButton
        icon="i-lucide-arrow-down-to-line"
        color="neutral"
        variant="soft"
        class="flex-1 justify-center"
        aria-label="Move to the back"
        :disabled="at === 0"
        @click="editor.restack(thing.id, 'back')"
      />
    </UTooltip>
    <UTooltip :text="thing.locked ? 'Unlock' : 'Lock'">
      <UButton
        :icon="thing.locked ? 'i-lucide-lock' : 'i-lucide-lock-open'"
        color="neutral"
        variant="soft"
        class="flex-1 justify-center"
        :aria-label="thing.locked ? 'Unlock' : 'Lock'"
        @click="set({ locked: !thing.locked })"
      />
    </UTooltip>
    <UTooltip text="Delete">
      <UButton
        icon="i-lucide-trash-2"
        color="error"
        variant="soft"
        class="flex-1 justify-center"
        aria-label="Delete"
        @click="editor.remove(thing.id)"
      />
    </UTooltip>
  </div>
  <p
    v-if="thing.locked"
    class="text-sm text-default"
  >
    It is locked: it stays in its place on the page. Choose it again in Layers.
  </p>

  <template v-if="text">
    <UFormField label="Words">
      <UTextarea
        ref="words"
        :model-value="text.text"
        :rows="2"
        :maxlength="DESIGN_TEXT_MAX"
        autoresize
        class="w-full"
        @update:model-value="showText({ text: String($event) })"
        @blur="editor.commit()"
      />
    </UFormField>
    <RangeField
      :model-value="text.fontSize"
      label="Size"
      :min="1"
      :max="24"
      :step="0.1"
      @update:model-value="showText({ fontSize: $event })"
      @commit="editor.commit()"
    />
    <ChoiceField
      :model-value="text.align"
      label="Align"
      :items="ALIGNS"
      @update:model-value="setText({ align: $event })"
    />
    <FontField
      :model-value="text.font"
      @update:model-value="setText({ font: $event })"
    />
    <USwitch
      :model-value="text.bold"
      label="Bold"
      @update:model-value="setText({ bold: $event })"
    />
    <ColorField
      :model-value="text.color"
      label="Color"
      :palette="design.palette"
      @update:model-value="showText({ color: $event })"
      @commit="editor.commit()"
    />
  </template>

  <template v-else-if="block">
    <ChoiceField
      :model-value="block.layout"
      label="Show as"
      :items="LAYOUTS"
      @update:model-value="setBlock({ layout: $event, columns: $event === 'pictures' ? 3 : 1 })"
    />
    <ChoiceField
      :model-value="block.layout === 'pictures' ? block.columns : Math.min(block.columns, 2)"
      label="Columns"
      :items="columnChoices"
      @update:model-value="setBlock({ columns: $event })"
    />
    <RangeField
      :model-value="block.fontSize"
      label="Text size"
      :min="0.7"
      :max="8"
      :step="0.05"
      @update:model-value="showBlock({ fontSize: $event })"
      @commit="editor.commit()"
    />
    <div class="space-y-3">
      <USwitch
        :model-value="block.showTitle"
        label="Title"
        description="The category's name, from your menu."
        :ui="{ description: 'text-default' }"
        @update:model-value="setBlock({ showTitle: $event })"
      />
      <USwitch
        :model-value="block.showPhotos"
        label="Pictures"
        @update:model-value="setBlock({ showPhotos: $event })"
      />
      <USwitch
        :model-value="block.showSizes"
        label="Every size and its price"
        @update:model-value="setBlock({ showSizes: $event })"
      />
      <USwitch
        v-if="block.layout === 'list'"
        :model-value="block.showDots"
        label="Dots before the price"
        @update:model-value="setBlock({ showDots: $event })"
      />
    </div>
    <UCollapsible>
      <UButton
        :label="`Items (${shownItems.length})`"
        color="neutral"
        variant="outline"
        block
        trailing-icon="i-lucide-chevron-down"
        :ui="{ label: 'flex-1 text-start' }"
      />
      <template #content>
        <ul class="divide-y divide-default pt-2">
          <li
            v-for="({ item, shown }, i) in items"
            :key="item.id"
            class="flex items-center gap-1 py-1"
          >
            <span
              class="min-w-0 flex-1 text-sm wrap-anywhere"
              :class="shown ? 'text-highlighted' : 'text-default line-through'"
            >{{ item.name }}</span>
            <template v-if="shown">
              <UButton
                icon="i-lucide-chevron-up"
                color="neutral"
                variant="ghost"
                size="sm"
                :aria-label="`Move ${item.name} up`"
                :disabled="i === 0"
                @click="move(item.id, -1)"
              />
              <UButton
                icon="i-lucide-chevron-down"
                color="neutral"
                variant="ghost"
                size="sm"
                :aria-label="`Move ${item.name} down`"
                :disabled="i === shownItems.length - 1"
                @click="move(item.id, 1)"
              />
              <UButton
                icon="i-lucide-star"
                :color="block.bestItemIds.includes(item.id) ? 'primary' : 'neutral'"
                :variant="block.bestItemIds.includes(item.id) ? 'soft' : 'ghost'"
                size="sm"
                :aria-label="`Best seller label on ${item.name}`"
                :aria-pressed="block.bestItemIds.includes(item.id)"
                @click="toggleBest(item.id)"
              />
            </template>
            <UButton
              :icon="shown ? 'i-lucide-eye' : 'i-lucide-eye-off'"
              color="neutral"
              variant="ghost"
              size="sm"
              :aria-label="`${shown ? 'Hide' : 'Show'} ${item.name}`"
              :disabled="!shown && full"
              @click="toggleShown(item.id)"
            />
          </li>
        </ul>
      </template>
    </UCollapsible>
    <FontField
      v-if="block.showTitle"
      :model-value="block.titleFont"
      label="Title letters"
      @update:model-value="setBlock({ titleFont: $event })"
    />
    <FontField
      :model-value="block.itemFont"
      label="Item letters"
      @update:model-value="setBlock({ itemFont: $event })"
    />
    <ColorField
      v-if="block.showTitle"
      :model-value="block.titleColor"
      label="Title color"
      :palette="design.palette"
      @update:model-value="showBlock({ titleColor: $event })"
      @commit="editor.commit()"
    />
    <ColorField
      :model-value="block.nameColor"
      label="Name color"
      :palette="design.palette"
      @update:model-value="showBlock({ nameColor: $event })"
      @commit="editor.commit()"
    />
    <ColorField
      :model-value="block.priceColor"
      label="Price color"
      :palette="design.palette"
      @update:model-value="showBlock({ priceColor: $event })"
      @commit="editor.commit()"
    />
  </template>

  <template v-else-if="shape">
    <ColorField
      :model-value="shape.fill"
      label="Fill"
      none
      :palette="design.palette"
      @update:model-value="showShape({ fill: $event })"
      @commit="editor.commit()"
    />
    <ColorField
      :model-value="shape.border"
      label="Border"
      none
      :palette="design.palette"
      @update:model-value="showShape({ border: $event })"
      @commit="editor.commit()"
    />
    <RangeField
      v-if="shape.border !== 'none'"
      :model-value="shape.borderWidth"
      label="Border size"
      :min="0.1"
      :max="4"
      :step="0.1"
      @update:model-value="showShape({ borderWidth: $event })"
      @commit="editor.commit()"
    />
    <RangeField
      v-if="shape.shape === 'box'"
      :model-value="shape.radius"
      label="Round corners"
      :min="0"
      :max="20"
      :step="0.5"
      @update:model-value="showShape({ radius: $event })"
      @commit="editor.commit()"
    />
  </template>

  <RangeField
    v-else-if="thing.type === 'photo'"
    :model-value="thing.radius"
    label="Round corners"
    :min="0"
    :max="50"
    @update:model-value="show({ radius: $event } as Partial<DesignThing>)"
    @commit="editor.commit()"
  />

  <p
    v-else-if="thing.type === 'qr'"
    class="text-sm text-default"
  >
    It opens your menu on the customer's phone. Print it at least 2 cm wide.
  </p>

  <RangeField
    :model-value="thing.turn"
    label="Turn"
    :min="-180"
    :max="180"
    @update:model-value="show({ turn: turned($event) })"
    @commit="editor.commit()"
  />
  <RangeField
    :model-value="thing.opacity"
    label="Visible"
    :min="0.1"
    :max="1"
    :step="0.05"
    @update:model-value="show({ opacity: $event })"
    @commit="editor.commit()"
  />
  <template v-if="!thing.locked">
    <RangeField
      :model-value="thing.x"
      label="From the left"
      :min="Math.floor(-thing.w * 0.7)"
      :max="Math.ceil(100 - thing.w * 0.3)"
      :step="0.5"
      @update:model-value="show({ x: $event })"
      @commit="editor.commit()"
    />
    <RangeField
      :model-value="thing.y"
      label="From the top"
      :min="-20"
      :max="Math.floor(pageHeight(design.size) - 2)"
      :step="0.5"
      @update:model-value="show({ y: $event })"
      @commit="editor.commit()"
    />
    <RangeField
      :model-value="thing.w"
      label="Width"
      :min="LIMITS.w[0]"
      :max="Math.max(150, Math.ceil(thing.w))"
      :step="0.5"
      @update:model-value="show({ w: $event })"
      @commit="editor.commit()"
    />
    <RangeField
      v-if="shape"
      :model-value="shape.h"
      label="Height"
      :min="LIMITS.h[0]"
      :max="Math.max(200, Math.ceil(shape.h))"
      :step="0.1"
      @update:model-value="showShape({ h: $event })"
      @commit="editor.commit()"
    />
  </template>
</template>
