<script setup lang="ts">
/** A design's name (D346). */
import type { FormSubmitEvent } from '@nuxt/ui'
import * as v from 'valibot'
import type { MenuDesignSummary } from '#shared/contracts/menu-designs'
import { DESIGN_NAME_MAX, renameMenuDesignSchema } from '#shared/contracts/menu-designs'
import { useMenuDesignMutations } from '../composables/useMenuDesigns'

const props = defineProps<{ design: MenuDesignSummary }>()
const emit = defineEmits<{ close: [] }>()

const schema = v.pick(renameMenuDesignSchema, ['name'])
const state = reactive({ name: props.design.name })
const { rename } = useMenuDesignMutations()
const saving = ref(false)
const { isDirty, requestClose } = useModalUnsavedChanges(state, { paused: saving, close: () => emit('close') })

async function onSubmit({ data }: FormSubmitEvent<v.InferOutput<typeof schema>>) {
  saving.value = true
  const result = await rename.execute({ design: props.design, name: data.name })
  saving.value = false
  if (result.ok) emit('close')
}
</script>

<template>
  <AppModal
    title="Rename design"
    :dismissible="!saving"
    @update:open="open => !open && requestClose()"
  >
    <template #body>
      <UForm
        id="rename-design-form"
        :schema="schema"
        :state="state"
        :validate-on="['input', 'change']"
        :disabled="saving"
        @submit="onSubmit"
        @error="focusFirstInvalid"
      >
        <UFormField
          label="Name"
          name="name"
          required
        >
          <UInput
            v-model="state.name"
            :maxlength="DESIGN_NAME_MAX"
            autofocus
            class="w-full"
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
          :disabled="saving"
          @click="requestClose()"
        />
        <UButton
          type="submit"
          form="rename-design-form"
          label="Save name"
          :loading="saving"
          :disabled="!isDirty"
        />
      </div>
    </template>
  </AppModal>
</template>
