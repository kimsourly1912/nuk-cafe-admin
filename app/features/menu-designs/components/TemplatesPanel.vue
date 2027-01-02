<script setup lang="ts">
/** The templates (D345), each drawn with the cafe's own menu, for the page's size and colors. */
import type { DesignTemplate, MenuDesignContent } from '#shared/contracts/menu-designs'
import { DESIGN_TEMPLATES } from '#shared/contracts/menu-designs'
import { TEMPLATES } from '../utils/design'
import { useStudio } from '../composables/useStudioContext'
import TemplatePreviews from './TemplatePreviews.vue'

const { fill, ready } = defineProps<{
  fill: (template: DesignTemplate) => MenuDesignContent | null
  /** The letters, the menu and the branch are here. */
  ready: boolean
}>()
const { editor, index, qr } = useStudio()
const confirm = useConfirm()

async function use(template: DesignTemplate) {
  const { design } = editor
  if (!design.value.untouched && !await confirm({
    title: `Use the ${TEMPLATES[template].label} template?`,
    description: 'It takes the place of what is on the page now. You can undo it.',
    confirmLabel: 'Use template',
  })) return
  const filled = fill(template)
  if (filled) editor.change(filled, true)
}
</script>

<template>
  <TemplatePreviews
    :templates="DESIGN_TEMPLATES"
    :chosen="editor.design.value.template"
    :refill="`${editor.design.value.size} ${editor.design.value.palette} ${ready}`"
    :fill="fill"
    :index="index"
    :qr="qr"
    @choose="use"
  />
</template>
