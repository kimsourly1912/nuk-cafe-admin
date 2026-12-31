<script setup lang="ts">
/** One paragraph or list item of `LegalPage`: its bold label, its text and the contact sentence. */
import type { LegalText } from '../content/legal'
import ContactSentence from './ContactSentence.vue'

const props = defineProps<{ value: LegalText }>()
const parts = computed(() => (typeof props.value === 'string' ? { text: props.value } : props.value))
</script>

<template>
  <strong
    v-if="parts.label"
    class="font-semibold text-highlighted"
  >{{ parts.label }}{{ ' ' }}</strong>
  <template v-if="parts.text">
    {{ parts.text }}
  </template>
  <template v-if="parts.contact">
    {{ parts.text ? ' ' : '' }}<ContactSentence :before="parts.contact" />
  </template>
  <template v-if="parts.after">
    {{ ' ' }}{{ parts.after }}
  </template>
</template>
