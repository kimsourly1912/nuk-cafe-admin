<script setup lang="ts">
/** One design's editor (`/admin/menu-studio/<id>`, D346): reads the design, the menu and the branch, then opens it. */
import { useBranchOptions } from '~/features/branches'
import { useDesignBranch, useMenuDesign, usePaperMenu } from '../composables/useMenuDesigns'
import DesignEditor from './DesignEditor.vue'

const { id } = defineProps<{ id: string }>()
const tenantPath = useTenantPath()

const design = useMenuDesign(id)
const menu = usePaperMenu()
const options = useBranchOptions()
const branchId = ref<string>()
watch(design.data, data => branchId.value ??= data?.branchId, { immediate: true })
const { data: branch } = useDesignBranch(branchId)

/** As first read: a later refresh of the tab doesn't touch the work on screen. */
const opened = shallowRef(design.data.value)
watch(design.data, data => opened.value ??= data)

/** The design's own branch too, when it was archived since. */
const branches = computed(() => {
  const active = (options.data.value ?? []).map(({ id: value, name: label }) => ({ label, value }))
  const own = opened.value
  return own && !active.some(({ value }) => value === own.branchId) ? [...active, { label: own.branchName, value: own.branchId }] : active
})
const error = computed(() => design.error.value ?? menu.error.value ?? options.error.value)
const ready = computed(() => Boolean(opened.value && menu.data.value && options.data.value))
function retry() {
  for (const query of [design, menu, options]) if (query.error.value) void query.refresh()
}
</script>

<template>
  <DesignEditor
    v-if="ready"
    :branch-id="branchId!"
    :opened="opened!"
    :menu="menu.data.value!"
    :branches="branches"
    :branch="branch ?? undefined"
    @update:branch-id="branchId = $event"
  />
  <div
    v-else
    class="flex min-h-dvh flex-col gap-4 bg-default p-4"
  >
    <UButton
      label="Back to your designs"
      icon="i-lucide-arrow-left"
      color="neutral"
      variant="ghost"
      class="self-start"
      :to="tenantPath('/admin/menu-studio')"
    />
    <ApiErrorAlert
      v-if="error"
      :error="error"
      title="Could not open the design"
      @retry="retry()"
    />
    <div
      v-else
      role="status"
      aria-busy="true"
      aria-label="Loading the design…"
      class="grid flex-1 place-items-center"
    >
      <USkeleton class="aspect-[210/297] h-[70dvh] max-w-full" />
    </div>
  </div>
</template>
