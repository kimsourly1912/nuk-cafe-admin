<template>
  <TaskFrame>
    <template #header>
      <h1 class="text-xl font-semibold">
        Two-step sign-in status unknown
      </h1>
    </template>
    <p>Check your connection and reload to see whether two-step sign-in is on. You may need to sign in again.</p>
    <template #footer>
      <UButton
        label="Check status"
        block
        @click="reloadNuxtApp({ force: true })"
      />
    </template>
  </TaskFrame>
</template>
