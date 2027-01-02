<script setup lang="ts">
/**
 * The editor (D346), full screen: the top bar, the tools, their panel and the canvas. On a phone
 * and a tablet the tools are at the bottom and the panel is the lower part, so the page stays in
 * view while it changes.
 */
import { useEventListener } from '@vueuse/core'
import type { BranchSettings } from '#shared/contracts/branches'
import type { DesignSize, MenuDesign, PaperMenu } from '#shared/contracts/menu-designs'
import { useAuth } from '~/features/auth'
import { SupportBanner } from '~/features/support'
import { useDesignEditor } from '../composables/useDesignEditor'
import { useDesignSaving } from '../composables/useDesignSaving'
import { useMenuQr } from '../composables/useMenuQr'
import { provideStudio } from '../composables/useStudioContext'
import { useTemplateFiller } from '../composables/useTemplateFiller'
import { round, SIZES } from '../utils/design'
import { indexMenu, missingFromMenu, notOnPage, withoutMissing } from '../utils/menu-view'
import { resized } from '../utils/resize'
import { templateSize } from '../utils/templates'
import DesignCanvas from './DesignCanvas.vue'
import DesignPanel from './DesignPanel.vue'
import ElementsPanel from './ElementsPanel.vue'
import LayersPanel from './LayersPanel.vue'
import MenuPanel from './MenuPanel.vue'
import TemplatesPanel from './TemplatesPanel.vue'
import TextPanel from './TextPanel.vue'
import ThingPanel from './ThingPanel.vue'

const props = defineProps<{ opened: MenuDesign, menu: PaperMenu, branches: { label: string, value: string }[], branch: BranchSettings | undefined }>()
/** The branch the design is for, chosen in the Design panel. */
const branchId = defineModel<string>('branchId', { required: true })

const tenantPath = useTenantPath()
/** A support visit looks and downloads. The server refuses its saves too. */
const mayWrite = useAuth().can('menu:write')
const editor = useDesignEditor(props.opened.design)
const { design, selected, selectedId } = editor
const saving = useDesignSaving(props.opened, editor)
const { isDirty, conflict, failure } = saving
watch(saving.branchId, id => branchId.value = id, { immediate: true })

const index = computed(() => indexMenu(props.menu))
const { qr } = useMenuQr(saving.branchId, () => props.branches.length > 1)
const lookingAt = ref<number>()
provideStudio({ editor, menu: computed(() => props.menu), index, qr, lookingAt })

// --- Leaving ---

const unsaved = useUnsavedChanges({}, { pending: isDirty })
const status = computed(() => {
  if (!mayWrite) return { text: 'View only', icon: 'i-lucide-eye' }
  if (conflict.value) return { text: 'Not saved', icon: 'i-lucide-triangle-alert' }
  if (saving.saving.value) return { text: 'Saving…', icon: 'i-lucide-loader-circle' }
  if (failure.value) return { text: 'Not saved', icon: 'i-lucide-triangle-alert' }
  return isDirty.value ? { text: 'Unsaved changes', icon: 'i-lucide-pencil' } : { text: 'Saved', icon: 'i-lucide-check' }
})

// --- Tools ---

const TOOLS = [
  { value: 'templates', label: 'Templates', icon: 'i-lucide-layout-template' },
  { value: 'menu', label: 'Menu', icon: 'i-lucide-list' },
  { value: 'text', label: 'Text', icon: 'i-lucide-type' },
  { value: 'elements', label: 'Elements', icon: 'i-lucide-shapes' },
  { value: 'design', label: 'Design', icon: 'i-lucide-palette' },
  { value: 'layers', label: 'Layers', icon: 'i-lucide-layers' },
] as const
const tool = ref<typeof TOOLS[number]['value']>('templates')
const toolLabel = computed(() => TOOLS.find(({ value }) => value === tool.value)!.label)
const panel = useTemplateRef('panel')
const thingPanel = useTemplateRef('thingPanel')
/** Another panel starts at its top. */
watch([tool, selectedId], () => panel.value?.scrollTo({ top: 0 }), { flush: 'post' })

function openTool(next: typeof tool.value) {
  tool.value = next
  selectedId.value = null
}
function editWords() {
  if (selected.value?.type === 'text') thingPanel.value?.editWords()
}

// --- Templates and size ---

const filler = useTemplateFiller({ menu: computed(() => props.menu), branch: computed(() => props.branch) })
const { fontsReady, fontsFailed } = filler
const fillTemplate = (template: typeof design.value.template) => filler.fill({ template, size: design.value.size, palette: design.value.palette })

/** An unchanged template is filled again for the new size; a changed design keeps its things and their look. */
function setSize(size: DesignSize) {
  const { untouched, template, palette } = design.value
  if (size === design.value.size) return
  if (untouched && (template !== 'folded' || size === 'a4-wide')) {
    const filled = filler.fill({ template: size === 'a4-wide' ? 'folded' : template, size, palette })
    if (filled && templateSize(filled.template, size) === size) return editor.change(filled, true)
  }
  editor.change(resized(design.value, size))
}

// --- What the page says about the menu ---

const missing = computed(() => missingFromMenu(design.value, index.value))
const leftOff = computed(() => (design.value.untouched && design.value.template !== 'offer' && !missing.value ? notOnPage(design.value, props.menu) : 0))
const leftOffText = computed(() => (SIZES[design.value.size].social
  ? `A post shows one category in large letters. ${pluralize(leftOff.value, ['other item is', 'other items are'])} not on it.`
  : `${pluralize(leftOff.value, ['item doesn\'t', 'items don\'t'])} fit in letters people can read. Choose a larger size, or make a second design for the rest.`))

/** The Pictures template gives up its pictures when the menu is too long for them. */
const withoutPictures = computed(() => design.value.untouched && design.value.template === 'pictures' && !missing.value && !leftOff.value
  && props.menu.categories.some(category => category.items.some(item => item.image))
  && design.value.things.every(thing => thing.type !== 'menu' || !thing.showPhotos))

// --- Keyboard ---

/** Arrows and letters there belong to the control, or to the dialog. */
const isBusyTarget = (target: EventTarget | null) => target instanceof Element
  && Boolean(target.closest('input, textarea, select, [contenteditable=true], [role=slider], [role=spinbutton], [role=combobox], [role=listbox], [role=menu], [role=dialog], [role=alertdialog], [role=radio]'))
const ARROWS: Record<string, [number, number]> = { ArrowLeft: [-0.5, 0], ArrowRight: [0.5, 0], ArrowUp: [0, -0.5], ArrowDown: [0, 0.5] }

useEventListener(() => window, 'keydown', (event: KeyboardEvent) => {
  if (!mayWrite || event.defaultPrevented || isBusyTarget(event.target)) return
  const key = event.key.toLowerCase()
  const thing = selected.value
  if (event.ctrlKey || event.metaKey) {
    if (event.altKey) return
    if (key === 'z') (event.shiftKey ? editor.redo : editor.undo)()
    else if (key === 'd' && thing) editor.duplicate(thing.id)
    else if (key === 's') void saving.save()
    else return
    return event.preventDefault()
  }
  if (!thing) return
  const arrow = ARROWS[event.key]
  if (event.key === 'Escape') selectedId.value = null
  else if (arrow && !thing.locked) editor.changeThing(thing.id, current => ({ ...current, x: round(current.x + arrow[0]), y: round(current.y + arrow[1]) }))
  else if (event.key === 'Delete' || event.key === 'Backspace') editor.remove(thing.id)
  else return
  event.preventDefault()
})

// --- Someone else saved first ---

const choosing = ref(false)
async function saveAsCopy() {
  choosing.value = true
  const id = await saving.saveAsCopy()
  choosing.value = false
  if (id) await navigateTo(tenantPath(`/admin/menu-studio/${id}`))
}
async function loadNewest() {
  choosing.value = true
  if (!await saving.loadNewest()) useToast().add({ title: 'Could not load the newest version', description: 'Check your connection and try again.', color: 'error', icon: 'i-lucide-circle-alert' })
  choosing.value = false
}

// --- Download ---

const overlay = useOverlay()
const openWith = useDialogFile(() => import('./DownloadModal.vue'), 'Could not open Download')
const openDownload = () => {
  editor.commit()
  return openWith(DownloadModal => overlay.create(DownloadModal, { destroyOnClose: true }).open({ name: props.opened.name, design: design.value, index: index.value, qr: qr.value }))
}
</script>

<template>
  <div class="flex h-dvh flex-col overflow-hidden bg-default">
    <SupportBanner />
    <header class="flex shrink-0 items-center gap-1 border-b border-default px-2 py-2 sm:gap-2 sm:px-4">
      <UTooltip text="Back to your designs">
        <UButton
          icon="i-lucide-arrow-left"
          color="neutral"
          variant="ghost"
          aria-label="Back to your designs"
          :to="tenantPath('/admin/menu-studio')"
        />
      </UTooltip>
      <div class="me-auto min-w-0">
        <h1 class="truncate text-sm font-semibold text-highlighted">
          {{ opened.name }}
        </h1>
        <p
          role="status"
          class="flex items-center gap-1 truncate text-xs text-default"
          data-testid="save-state"
        >
          <UIcon
            :name="status.icon"
            class="size-3.5 shrink-0"
            :class="{ 'motion-safe:animate-spin': saving.saving.value }"
          />
          {{ status.text }}
        </p>
      </div>
      <UTooltip
        v-if="mayWrite"
        text="Undo"
        :kbds="['meta', 'z']"
      >
        <UButton
          icon="i-lucide-undo-2"
          color="neutral"
          variant="ghost"
          aria-label="Undo"
          :disabled="!editor.canUndo.value"
          @click="editor.undo()"
        />
      </UTooltip>
      <UTooltip
        v-if="mayWrite"
        text="Redo"
        :kbds="['meta', 'shift', 'z']"
      >
        <UButton
          icon="i-lucide-redo-2"
          color="neutral"
          variant="ghost"
          aria-label="Redo"
          :disabled="!editor.canRedo.value"
          @click="editor.redo()"
        />
      </UTooltip>
      <UColorModeButton class="max-sm:hidden" />
      <UButton
        v-if="mayWrite"
        label="Save"
        color="neutral"
        variant="outline"
        :disabled="!unsaved.isDirty.value || saving.saving.value || conflict"
        @click="saving.save()"
      />
      <UButton
        icon="i-lucide-download"
        aria-label="Download"
        :disabled="!fontsReady"
        @click="openDownload()"
      >
        <span class="max-sm:hidden">Download</span>
      </UButton>
    </header>

    <UAlert
      v-if="conflict"
      color="warning"
      variant="subtle"
      :ui="{ title: 'text-highlighted', description: 'text-default opacity-100' }"
      icon="i-lucide-triangle-alert"
      class="shrink-0 rounded-none"
      title="Someone else saved this design"
      description="Your work is still on the page, but it isn't saved."
      :actions="[
        { label: 'Save as a copy', color: 'neutral', variant: 'solid', loading: choosing, onClick: saveAsCopy },
        { label: 'Load the newest', color: 'neutral', variant: 'outline', disabled: choosing, onClick: loadNewest },
      ]"
    />
    <UAlert
      v-else-if="failure"
      color="error"
      variant="subtle"
      :ui="{ title: 'text-highlighted', description: 'text-default opacity-100' }"
      icon="i-lucide-circle-alert"
      class="shrink-0 rounded-none"
      title="The design was not saved"
      :description="`${failure} It tries again when you change something.`"
      :actions="[{ label: 'Try now', color: 'neutral', variant: 'outline', disabled: saving.saving.value, onClick: () => { saving.save() } }]"
    />
    <UAlert
      v-if="missing"
      color="warning"
      variant="subtle"
      :ui="{ title: 'text-highlighted', description: 'text-default opacity-100' }"
      icon="i-lucide-triangle-alert"
      class="shrink-0 rounded-none"
      :title="`${pluralize(missing, ['item is', 'items are'])} no longer on your menu`"
      description="The page leaves out what was hidden or deleted. Shown again on the menu, it comes back here."
      :actions="!mayWrite ? undefined : [{ label: 'Remove from this design', color: 'neutral', variant: 'outline', onClick: () => editor.change(withoutMissing(design, index)) }]"
    />
    <UAlert
      v-else-if="leftOff"
      color="info"
      variant="subtle"
      :ui="{ title: 'text-highlighted', description: 'text-default opacity-100' }"
      icon="i-lucide-info"
      class="shrink-0 rounded-none"
      :title="leftOffText"
    />
    <UAlert
      v-else-if="withoutPictures"
      color="info"
      variant="subtle"
      :ui="{ title: 'text-highlighted', description: 'text-default opacity-100' }"
      icon="i-lucide-info"
      class="shrink-0 rounded-none"
      title="Your menu is too long for pictures on one page. Choose a larger size, or make a design for each part of the menu."
    />

    <div class="flex min-h-0 flex-1 flex-col-reverse lg:flex-row">
      <nav
        v-if="mayWrite"
        aria-label="Tools"
        class="grid shrink-0 auto-cols-fr grid-flow-col gap-1 border-default bg-default p-1 pb-[max(--spacing(1),env(safe-area-inset-bottom))] max-lg:border-t lg:w-22 lg:auto-rows-min lg:grid-flow-row lg:content-start lg:border-e lg:p-2"
      >
        <UButton
          v-for="item in TOOLS"
          :key="item.value"
          color="neutral"
          :variant="!selected && item.value === tool ? 'soft' : 'ghost'"
          class="min-w-0 flex-col gap-1 px-0 text-xs"
          :aria-pressed="!selected && item.value === tool"
          @click="openTool(item.value)"
        >
          <UIcon
            :name="item.icon"
            class="size-5"
          />
          <span class="max-w-full truncate">{{ item.label }}</span>
        </UButton>
      </nav>

      <section
        v-if="mayWrite"
        ref="panel"
        :aria-label="selected ? 'The selected thing' : toolLabel"
        class="shrink-0 overflow-y-auto border-default bg-default max-lg:h-[42%] max-lg:rounded-t-xl max-lg:border-t lg:w-80 lg:border-e"
        data-testid="design-panel"
      >
        <div
          :key="selected?.id ?? tool"
          class="panel-in space-y-5 p-4"
        >
          <ThingPanel
            v-if="selected"
            ref="thingPanel"
            :thing="selected"
            @done="selectedId = null"
          />
          <template v-else>
            <h2 class="font-semibold text-highlighted">
              {{ toolLabel }}
            </h2>
            <TemplatesPanel
              v-if="tool === 'templates'"
              :fill="fillTemplate"
              :ready="filler.ready.value"
            />
            <MenuPanel v-else-if="tool === 'menu'" />
            <TextPanel v-else-if="tool === 'text'" />
            <ElementsPanel v-else-if="tool === 'elements'" />
            <DesignPanel
              v-else-if="tool === 'design'"
              v-model:branch-id="saving.branchId.value"
              :branches="branches"
              @size="setSize"
            />
            <LayersPanel v-else />
          </template>
        </div>
      </section>

      <main class="flex min-h-0 min-w-0 flex-1">
        <DesignCanvas
          v-if="fontsReady"
          :read-only="!mayWrite"
          @edit-words="editWords()"
        />
        <div
          v-else-if="fontsFailed"
          class="grid flex-1 place-items-center bg-elevated p-4"
        >
          <UAlert
            color="error"
            variant="subtle"
            :ui="{ title: 'text-highlighted', description: 'text-default opacity-100' }"
            icon="i-lucide-circle-alert"
            title="The page's letters could not be loaded"
            description="Check your connection and try again."
            class="max-w-md"
            :actions="[{ label: 'Try again', color: 'neutral', variant: 'outline', onClick: () => { filler.prepare() } }]"
          />
        </div>
        <div
          v-else
          role="status"
          aria-busy="true"
          aria-label="Loading the page…"
          class="grid flex-1 place-items-center bg-elevated p-8"
        >
          <USkeleton class="aspect-[210/297] h-full max-h-full max-w-full" />
        </div>
      </main>
    </div>
  </div>
</template>

<style scoped>
.panel-in {
  animation: panel-in 220ms cubic-bezier(0.22, 1, 0.36, 1);
}

@keyframes panel-in {
  from {
    opacity: 0;
    transform: translateY(10px);
  }
}

@media (prefers-reduced-motion: reduce) {
  .panel-in {
    animation: none;
  }
}
</style>
