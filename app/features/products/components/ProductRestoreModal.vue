<script setup lang="ts">
/**
 * Restoring an item whose category can't hold items anymore (archived, or it got subcategories):
 * asks which category it goes to. Restores it itself, so a refusal shows here with the choice kept.
 *
 * @example
 * overlay.create(ProductRestoreModal, { destroyOnClose: true }).open({ item })
 */
import type { FormSubmitEvent } from '@nuxt/ui'
import type { MenuItemSummary } from '#shared/contracts/menu-items'
import * as v from 'valibot'
import { CategorySelect } from '~/features/categories'
import { useItemMutations } from '../composables/useItems'

const props = defineProps<{ item: MenuItemSummary }>()
const emit = defineEmits<{ close: [restored: boolean] }>()

const schema = v.object({ categoryId: v.string('Choose a category') })
type RestoreForm = v.InferOutput<typeof schema>

const state = reactive<Partial<RestoreForm>>({ categoryId: undefined })
const { restore } = useItemMutations()
const saving = ref(false)
const lastError = ref<string>()

async function onSubmit({ data }: FormSubmitEvent<RestoreForm>) {
  lastError.value = undefined
  saving.value = true
  const result = await restore.execute({ ...props.item, moveTo: data.categoryId })
  saving.value = false
  if (result.ok) return emit('close', true)
  if (result.status === 'error') lastError.value = result.error.message
}
</script>

<template>
  <AppModal
    :title="`Restore &quot;${item.name}&quot;?`"
    :description="`“${item.categoryName}” can't hold menu items now. Choose where this one goes: it comes back as a draft, at the end of that category.`"
    @update:open="open => !open && emit('close', false)"
  >
    <template #body>
      <UForm
        id="restore-item-form"
        :schema="schema"
        :state="state"
        :disabled="saving"
        class="space-y-4"
        @submit="onSubmit"
        @error="focusFirstInvalid"
      >
        <UAlert
          v-if="lastError"
          color="error"
          variant="subtle"
          icon="i-lucide-circle-alert"
          title="Not restored"
          :description="lastError"
        />
        <UFormField
          label="Category"
          name="categoryId"
          required
        >
          <CategorySelect
            v-model="state.categoryId"
            level="leaf"
            placeholder="Choose a category"
            aria-label="Category"
          />
        </UFormField>
      </UForm>
    </template>
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton
          label="Cancel"
          color="neutral"
          variant="outline"
          @click="emit('close', false)"
        />
        <UButton
          type="submit"
          form="restore-item-form"
          label="Restore"
          icon="i-lucide-archive-restore"
          :loading="saving"
        />
      </div>
    </template>
  </AppModal>
</template>
