<script setup lang="ts">
import { ProseSteps } from '#components'
</script>

<template>
  <ProseSteps
    data-slot="docs-steps"
    :class="[
      'max-sm:ms-0 max-sm:border-s-0 max-sm:ps-0',
      'max-sm:[&>:is(h2,h3,h4)]:flex max-sm:[&>:is(h2,h3,h4)]:items-start max-sm:[&>:is(h2,h3,h4)]:gap-2',
      'max-sm:[&>:is(h2,h3,h4)]:before:static! max-sm:[&>:is(h2,h3,h4)]:before:ms-0! max-sm:[&>:is(h2,h3,h4)]:before:shrink-0 max-sm:[&>:is(h2,h3,h4)]:before:ring-0!',
    ]"
  >
    <slot />
  </ProseSteps>
</template>
