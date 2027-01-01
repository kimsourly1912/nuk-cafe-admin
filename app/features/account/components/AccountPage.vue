<script setup lang="ts">
/**
 * `/account` in a cafe (D341): on a phone, the page behind the bottom bar's Account, with what the
 * header's account menu has on wider screens, as flat rows. Signed in: who, Your cafe request, the
 * workspaces, Appearance, the legal pages, Sign out, and Delete account apart at the end. Signed
 * out: Sign in, Create account, Appearance, the legal pages; for a guest (D156) also "Not you?".
 * Browser only (`routeRules`): it's one person's.
 */
import { useCustomerAccount } from '../composables/useCustomerAccount'
import { useClearDevice } from '../composables/useGuestOrders'
import { ACCOUNT_PATHS, accountLink } from '../utils/account'
import AccountRow from './AccountRow.vue'
import AccountSettingRows from './AccountSettingRows.vue'
import AccountSignedIn from './AccountSignedIn.vue'

const route = useRoute()
const tenantPath = useTenantPath()
const { paused } = useCafePause()
const { account, guest, known, error, refresh } = useCustomerAccount()
const clearDevice = useClearDevice()

useSeoMeta({ robots: 'noindex' })
</script>

<template>
  <div class="min-h-dvh">
    <PhoneTopBar title="Account" />
    <main class="mx-auto max-w-lg px-4 py-4 sm:py-10">
      <div class="mb-4 max-sm:hidden">
        <UButton
          v-if="!paused"
          :to="tenantPath('/')"
          label="Back to the menu"
          icon="i-lucide-arrow-left"
          color="neutral"
          variant="link"
          class="-ms-2.5"
        />
        <h1 class="mt-1 text-2xl font-semibold text-highlighted">
          Account
        </h1>
      </div>

      <ApiErrorAlert
        v-if="error && !known"
        :error="error"
        title="Couldn't load your account"
        @retry="refresh()"
      />
      <div
        v-else-if="!known"
        role="status"
        aria-busy="true"
        aria-label="Loading your account"
        class="space-y-4"
      >
        <USkeleton class="h-6 w-40" />
        <USkeleton class="h-4 w-56" />
        <USkeleton
          v-for="i in 4"
          :key="i"
          class="h-10 w-full"
        />
      </div>

      <div
        v-else
        class="divide-y divide-default"
      >
        <AccountSignedIn
          v-if="account"
          :account="account"
        />
        <template v-else>
          <section
            class="space-y-3 pb-5"
            aria-label="Sign in"
          >
            <p class="text-muted">
              {{ guest
                ? 'Your orders are kept on this device. Create an account to see them anywhere.'
                : 'Sign in to see your orders on any device. You can order without an account.' }}
            </p>
            <UButton
              :to="accountLink(ACCOUNT_PATHS.signIn, route.fullPath)"
              label="Sign in"
              block
            />
            <UButton
              :to="accountLink(ACCOUNT_PATHS.signUp, route.fullPath)"
              label="Create account"
              color="neutral"
              variant="outline"
              block
            />
          </section>
          <AccountRow
            v-if="guest"
            label="Not you? Clear this device"
            icon="i-lucide-user-x"
            @click="clearDevice()"
          />
          <AccountSettingRows />
        </template>
      </div>
    </main>
  </div>
</template>
