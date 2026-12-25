<script setup lang="ts">
/** The header of the customer's order pages: the cafe (back to the menu; to Your orders while it is paused, D323), color mode and the account. */
import { AccountButton } from '~/features/account'

const tenantPath = useTenantPath()
const { paused } = useCafePause()
const { name, logoUrl } = useCafe()
</script>

<template>
  <header class="border-b border-default bg-default">
    <div class="mx-auto flex h-14 max-w-5xl items-center gap-3 px-4">
      <NuxtLink
        :to="tenantPath(paused ? '/orders' : '/')"
        class="flex items-center gap-2 font-semibold text-highlighted"
      >
        <CafeLogo
          :url="logoUrl"
          class="size-5"
        />
        {{ name }}
      </NuxtLink>
      <div class="ms-auto flex items-center gap-2">
        <UColorModeButton class="max-lg:hidden" />
        <AccountButton />
      </div>
    </div>
  </header>
</template>
