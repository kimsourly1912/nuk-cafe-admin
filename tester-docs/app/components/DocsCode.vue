<script setup lang="ts">
import { ProseCode } from '#components'
</script>

<template>
  <ProseCode class="max-w-full wrap-anywhere in-[table]:max-w-none in-[table]:whitespace-nowrap">
    <slot />
  </ProseCode>
</template>
