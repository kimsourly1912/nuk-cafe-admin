<script setup lang="ts">
/**
 * A task-flow page (`<TaskFrame>`) until the browser knows who is signed in (D238): someone already
 * signed in goes on, or is told the workspace refuses them, so the form must not show first. Shaped
 * like the form with `fields` fields and the submit button, so the form takes its place without
 * moving. `cafe`: a workspace sign-in's header (the cafe's logo and name); else an account page's
 * (a back link, the title and a line under it). An `aside` slot is passed on to the frame, so a page
 * with a picture panel keeps it while loading.
 */
withDefaults(defineProps<{ fields: number, cafe?: boolean, message?: boolean, actions?: number }>(), { actions: 1 })
</script>

<template>
  <TaskFrame>
    <template
      v-if="$slots.aside"
      #aside
    >
      <slot name="aside" />
    </template>
    <template #header>
      <div
        v-if="cafe"
        class="flex items-center gap-2"
      >
        <USkeleton class="size-6 rounded-full" />
        <USkeleton class="h-6 w-40" />
      </div>
      <template v-else>
        <!-- On a customer's phone the back link is an arrow beside the title (D339). -->
        <USkeleton class="mb-2 h-5 w-28 phone:hidden" />
        <div :class="message ? 'flex flex-col items-center phone:pt-11' : 'phone:ps-9 phone:pt-2'">
          <USkeleton
            v-if="message"
            class="mb-3 h-36 w-48 phone:h-27 phone:w-36"
          />
          <USkeleton class="h-7 w-32" />
          <USkeleton class="mt-2 h-4 w-full max-w-64" />
        </div>
      </template>
    </template>
    <div
      role="status"
      aria-label="Loading"
      class="space-y-4"
    >
      <template v-if="message">
        <USkeleton class="h-4 w-full" />
        <USkeleton class="h-4 w-3/4" />
      </template>
      <div
        v-for="field in fields"
        :key="field"
        class="space-y-2"
      >
        <USkeleton class="h-4 w-20" />
        <USkeleton class="h-8 w-full phone:h-12" />
      </div>
    </div>
    <template #footer>
      <USkeleton
        v-for="action in actions"
        :key="action"
        class="h-8 w-full phone:h-12"
      />
    </template>
  </TaskFrame>
</template>
