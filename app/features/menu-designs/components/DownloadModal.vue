<script setup lang="ts">
/** Download or print a design (D346). This file, and what draws the picture, load when Download is pressed. */
import type { MenuDesignContent } from '#shared/contracts/menu-designs'
import type { QrImage } from '~/utils/qr-code'
import { pageHeight, SIZES } from '../utils/design'
import type { FileKind } from '../utils/export'
import { fileName, makeFile, PhotosMissing, PictureTooLarge, saveFile } from '../utils/export'
import type { PaperIndex } from '../utils/menu-view'
import PrintSheet from './PrintSheet.vue'
import ScaledPage from './ScaledPage.vue'

const props = defineProps<{ name: string, design: MenuDesignContent, index: PaperIndex, qr: QrImage | null }>()
const emit = defineEmits<{ close: [] }>()

const KINDS: { value: FileKind, label: string, description: string }[] = [
  { value: 'pdf', label: 'PDF', description: 'To print' },
  { value: 'png', label: 'PNG', description: 'Best picture' },
  { value: 'jpg', label: 'JPG', description: 'Small, to send' },
]
const size = computed(() => SIZES[props.design.size])
const kind = ref<FileKind>(size.value.social ? 'png' : 'pdf')
/** The preview fits a phone's dialog with its buttons in view. */
const previewWidth = computed(() => Math.min(260, 260 * 100 / pageHeight(props.design.size)))

const { appContext } = getCurrentInstance()!
const working = ref(false)
const done = ref('')
const problem = ref<{ title: string, text: string, photos?: boolean } | null>(null)

async function download(withoutMissingPhotos = false) {
  if (working.value) return
  working.value = true
  done.value = ''
  problem.value = null
  try {
    const { blob, dpi } = await makeFile({ design: props.design, index: props.index, qr: props.qr, appContext, kind: kind.value, withoutMissingPhotos })
    saveFile(blob, fileName(props.name, props.design.size, kind.value))
    done.value = dpi
      ? `Done. Look in your downloads. This device could not make it at 300 dpi, so it is ${dpi} dpi.`
      : 'Done. Look in your downloads.'
  }
  catch (error) {
    if (error instanceof PhotosMissing) problem.value = { title: 'Some photos could not be loaded', text: `${previewList(error.names, 5)}. Try again, or download without them.`, photos: true }
    else if (error instanceof PictureTooLarge) problem.value = { title: 'This device can\'t make a picture this large', text: 'Try Print and choose "Save as PDF", or open the design on a computer.' }
    else problem.value = { title: 'The file was not made', text: 'Check your connection and try again.' }
  }
  working.value = false
}
watch(kind, () => {
  done.value = ''
  problem.value = null
})

const sheet = useTemplateRef('sheet')
</script>

<template>
  <AppModal
    title="Download"
    :description="`${size.label}, ${Math.round(size.widthMm)} × ${Math.round(size.heightMm)} mm`"
    :ui="{ description: 'text-default' }"
    :dismissible="!working"
  >
    <template #body>
      <div class="space-y-4">
        <div
          class="grid place-items-center"
          aria-hidden="true"
        >
          <ScaledPage
            :design="design"
            :index="index"
            :qr="qr"
            :width="previewWidth"
            class="shadow-sm ring ring-default"
          />
        </div>
        <URadioGroup
          v-model="kind"
          :items="KINDS"
          legend="File"
          orientation="horizontal"
          variant="card"
          :disabled="working"
          :ui="{ fieldset: 'grid grid-cols-3 gap-2', description: 'text-default' }"
        />
        <UAlert
          v-if="problem"
          color="error"
          variant="subtle"
          :ui="{ title: 'text-highlighted', description: 'text-default opacity-100' }"
          icon="i-lucide-circle-alert"
          :title="problem.title"
          :description="problem.text"
          :actions="problem.photos ? [{ label: 'Download without them', color: 'neutral', variant: 'outline', onClick: () => download(true) }] : undefined"
        />
        <p
          role="status"
          class="text-sm text-default"
        >
          {{ working ? 'Making the file…' : done }}
        </p>
      </div>
      <PrintSheet
        ref="sheet"
        :design="design"
        :index="index"
        :qr="qr"
      />
    </template>
    <template #footer>
      <div class="flex w-full flex-wrap justify-end gap-2">
        <UButton
          label="Close"
          color="neutral"
          variant="ghost"
          :disabled="working"
          class="me-auto"
          @click="emit('close')"
        />
        <UTooltip text="The browser's own print: the sharpest text">
          <UButton
            label="Print"
            icon="i-lucide-printer"
            color="neutral"
            variant="outline"
            :disabled="working"
            @click="sheet?.print()"
          />
        </UTooltip>
        <UButton
          label="Download"
          icon="i-lucide-download"
          :loading="working"
          @click="download()"
        />
      </div>
    </template>
  </AppModal>
</template>
