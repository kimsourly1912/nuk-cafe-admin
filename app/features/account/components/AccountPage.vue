<script setup lang="ts">
/**
 * `/account` in a cafe (D341): the page behind a phone's bottom bar, with what the header's account
 * menu has on wider screens, as flat rows; the same page at every width. Signed in: who, Your cafe request, the
 * workspaces, Appearance, Sign out, and Delete account apart at the end. Signed
 * out: Sign in, Create account, Appearance; for a guest (D156) also "Not you?".
 * Browser only (`routeRules`): it's one person's.
 */
import { useCustomerAccount } from '../composables/useCustomerAccount'
import { useClearDevice } from '../composables/useGuestOrders'
import { ACCOUNT_PATHS, accountLink } from '../utils/account'
import AccountRow from './AccountRow.vue'
import AccountSignedIn from './AccountSignedIn.vue'
import AppearanceChoice from './AppearanceChoice.vue'

const route = useRoute()
const tenantPath = useTenantPath()
const { paused } = useCafePause()
const { account, guest, known, error, refresh } = useCustomerAccount()
const clearDevice = useClearDevice()

useSeoMeta({ robots: 'noindex' })
</script>

<template>
  <div class="min-h-dvh bg-muted">
    <CustomerHeader
      title="Account"
      :back="paused ? undefined : { label: 'Back to the menu', to: tenantPath('/') }"
    />
    <main class="mx-auto max-w-140 px-4 py-4">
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
        class="divide-y divide-default rounded-2xl bg-default px-4 shadow-sm ring ring-default"
      >
        <AccountSignedIn
          v-if="account"
          :account="account"
        />
        <template v-else>
          <section
            class="flex flex-col items-center gap-2.5 px-1 py-7 text-center"
            aria-labelledby="sign-in"
          >
            <span class="grid size-18 place-items-center rounded-3xl bg-primary/10 text-primary">
              <UIcon
                name="i-lucide-circle-user"
                class="size-8.5"
              />
            </span>
            <h2
              id="sign-in"
              class="mb-1.5 text-lg font-semibold text-balance text-highlighted"
            >
              See your orders on any device
            </h2>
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
          <div class="py-3">
            <!-- Its buttons are padded: lined up with the rows -->
            <AppearanceChoice class="-mx-2" />
          </div>
        </template>
      </div>
    </main>
  </div>
</template>
