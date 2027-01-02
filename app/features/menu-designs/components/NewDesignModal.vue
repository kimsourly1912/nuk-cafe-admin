<script setup lang="ts">
/** A new design (D346): its name, a template filled with the cafe's own menu, and the branch it is for. */
import type { FormSubmitEvent } from '@nuxt/ui'
import * as v from 'valibot'
import type { CreateMenuDesignInput, DesignTemplate } from '#shared/contracts/menu-designs'
import { createMenuDesignSchema, DESIGN_NAME_MAX, DESIGN_TEMPLATES } from '#shared/contracts/menu-designs'
import { newCreateAttempt } from '~/utils/create-once'
import { useMenuDesignMutations } from '../composables/useMenuDesigns'
import { useNewDesign } from '../composables/useNewDesign'
import TemplatePreviews from './TemplatePreviews.vue'

const props = defineProps<{ template?: DesignTemplate }>()
/** The new design's id, or nothing when it was closed. */
const emit = defineEmits<{ close: [id?: string] }>()

const schema = v.object({ name: createMenuDesignSchema.entries.name })
const state = reactive({ name: 'Menu' })
const template = ref<DesignTemplate>(props.template ?? 'classic')
const { branches, branchId, index, qr, filler, fill, refill, error, noBranch, retry } = useNewDesign()
const { ready, fontsFailed } = filler

const { create } = useMenuDesignMutations()
const attempt = newCreateAttempt<CreateMenuDesignInput>()
const saving = ref(false)

async function onSubmit({ data }: FormSubmitEvent<v.InferOutput<typeof schema>>) {
  const design = fill(template.value)
  if (!design || !branchId.value) return
  const body = { name: data.name, branchId: branchId.value, design }
  saving.value = true
  const result = await create.execute({ body, key: attempt.key, unanswered: attempt.unanswered })
  saving.value = false
  if (result.ok) emit('close', result.data.record.id)
  else if (result.status === 'error' && result.error.retryable) attempt.unanswered.push(body)
}
</script>

<template>
  <AppModal
    title="New design"
    description="Start with a template. You can change everything on it."
    :ui="{ description: 'text-default' }"
  >
    <template #body>
      <UForm
        id="new-design-form"
        :schema="schema"
        :state="state"
        :validate-on="['input', 'change']"
        :disabled="saving"
        class="space-y-4"
        @submit="onSubmit"
        @error="focusFirstInvalid"
      >
        <ApiErrorAlert
          v-if="error"
          :error="error"
          title="Could not load your menu"
          @retry="retry()"
        />
        <UAlert
          v-else-if="fontsFailed"
          color="error"
          variant="subtle"
          :ui="{ title: 'text-highlighted', description: 'text-default opacity-100' }"
          icon="i-lucide-circle-alert"
          title="The page's letters could not be loaded"
          :actions="[{ label: 'Try again', color: 'neutral', variant: 'outline', onClick: () => { filler.prepare() } }]"
        />
        <UAlert
          v-else-if="noBranch"
          color="warning"
          variant="subtle"
          :ui="{ title: 'text-highlighted', description: 'text-default opacity-100' }"
          icon="i-lucide-triangle-alert"
          title="Add a branch first"
          description="A design prints a branch's address and hours."
        />
        <UFormField
          label="Name"
          name="name"
          help="Only your team sees it."
          :ui="{ help: 'text-default' }"
          required
        >
          <UInput
            v-model="state.name"
            :maxlength="DESIGN_NAME_MAX"
            class="w-full"
          />
        </UFormField>
        <UFormField
          v-if="branches.length > 1"
          label="Branch"
          help="Its address and hours are printed."
          :ui="{ help: 'text-default' }"
        >
          <RecordSelect
            v-model="branchId"
            :items="branches"
            noun="branches"
            class="w-full"
          />
        </UFormField>
        <TemplatePreviews
          :templates="DESIGN_TEMPLATES"
          :chosen="template"
          :refill="refill"
          :fill="fill"
          :index="index"
          :qr="qr"
          class="lg:grid-cols-3"
          @choose="template = $event"
        />
      </UForm>
    </template>
    <template #footer>
      <div class="flex w-full justify-end gap-2">
        <UButton
          label="Cancel"
          color="neutral"
          variant="outline"
          :disabled="saving"
          @click="emit('close')"
        />
        <UButton
          type="submit"
          form="new-design-form"
          label="Create design"
          :loading="saving"
          :disabled="!ready"
        />
      </div>
    </template>
  </AppModal>
</template>
