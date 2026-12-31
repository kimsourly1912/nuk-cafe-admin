<script setup lang="ts">
/**
 * The platform's public pages (`/`, `/terms`, `/privacy`): Angder's header with the visitor's account
 * (`HomeAccount`, read in the browser) and the footer. One server render serves every visitor.
 */
import HomeAccount from './HomeAccount.vue'

const links = [
  { label: 'Terms', to: TERMS_PATH },
  { label: 'Privacy', to: PRIVACY_PATH },
]
const year = new Date().getFullYear()
</script>

<template>
  <div class="flex min-h-dvh flex-col">
    <UHeader
      title="Angder"
      :to="SITE_HOME_PATH"
      :toggle="false"
      :ui="{ title: 'items-center', container: 'gap-2', right: 'gap-2' }"
    >
      <template #title>
        <UIcon
          name="i-lucide-coffee"
          class="size-5 text-primary"
        />
        Angder
      </template>
      <template #right>
        <HomeAccount />
      </template>
    </UHeader>

    <main class="flex-1">
      <slot />
    </main>

    <UFooter class="border-t border-default">
      <template #left>
        <p class="text-sm text-muted">
          Copyright © {{ year }} Angder
        </p>
      </template>
      <UNavigationMenu
        :items="links"
        aria-label="Footer"
        color="neutral"
        variant="pill"
        :ui="{ list: 'flex-wrap justify-center' }"
      />
      <template #right>
        <UColorModeButton class="sm:hidden" />
      </template>
    </UFooter>
  </div>
</template>
