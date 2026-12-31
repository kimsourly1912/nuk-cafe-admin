<script setup lang="ts">
/**
 * The account in the customer site's header (step 5.2, D97; revised in D124).
 * - Signed out: from `lg`, "Sign in", coming back to this page afterwards; below `lg` an icon
 *   opening Sign in, Create account and Appearance (the header has no light/dark button there).
 *   A guest (D156, signed in by Place order) is signed out here, with **Your orders** and **Not you?** (clears this device, D317) added.
 * - Signed in: the initials, opening the account menu (AccountMenuContent). Its Delete account
 *   opens DeleteAccountModal from here: the menu's content unmounts as it closes (D237).
 *
 * Which signed-out button shows is CSS (both are rendered).
 *
 * The account is read in the browser only, so server-rendered pages stay the same for everyone:
 * until it's known, a placeholder the size of the button (D97).
 */
import { useCustomerAccount } from '../composables/useCustomerAccount'
import { useClearDevice } from '../composables/useGuestOrders'
import { ACCOUNT_PATHS, accountLink, initialsOf } from '../utils/account'
import AccountMenuContent from './AccountMenuContent.vue'
import AppearanceChoice from './AppearanceChoice.vue'
import LegalLinks from './LegalLinks.vue'

const route = useRoute()
const tenantPath = useTenantPath()
const { account, guest, known, error, refresh } = useCustomerAccount()
const open = ref(false)
const signedOutOpen = ref(false)

const signInLink = computed(() => accountLink(ACCOUNT_PATHS.signIn, route.fullPath))
/** The signed-out menu below `lg`. */
const signedOutLinks = computed(() => [
  ...(guest.value ? [{ label: 'Your orders', icon: 'i-lucide-receipt', to: tenantPath('/orders') }] : []),
  { label: 'Sign in', icon: 'i-lucide-log-in', to: signInLink.value },
  { label: 'Create account', icon: 'i-lucide-user-plus', to: accountLink(ACCOUNT_PATHS.signUp, route.fullPath) },
])
const clearDevice = useClearDevice()
const initials = computed(() => (account.value ? initialsOf(account.value.name, account.value.email) : ''))

const overlay = useOverlay()
const withDeleteAccount = useDialogFile(() => import('./DeleteAccountModal.vue'), 'Could not open Delete account')
function deleteAccount(props: { email: string, hasPassword: boolean }) {
  return withDeleteAccount(async (modal) => {
    // Deleted: signed out everywhere, so back to this cafe's menu, signed out.
    if (await overlay.create(modal, { destroyOnClose: true }).open(props).result) await navigateTo(tenantPath('/'))
  })
}
</script>

<template>
  <UButton
    v-if="error && !known"
    label="Retry account check"
    color="neutral"
    variant="outline"
    @click="refresh()"
  />
  <USkeleton
    v-else-if="!known"
    class="size-8 shrink-0 rounded-full"
  />

  <template v-else-if="!account">
    <!-- A guest (D156) has orders on this device: they stay reachable without an account -->
    <UButton
      v-if="guest"
      :to="tenantPath('/orders')"
      icon="i-lucide-receipt"
      label="Your orders"
      color="neutral"
      variant="ghost"
      class="shrink-0 max-lg:hidden"
    />
    <UButton
      :to="signInLink"
      icon="i-lucide-circle-user"
      label="Sign in"
      color="neutral"
      variant="outline"
      class="shrink-0 max-lg:hidden"
    />
    <UPopover
      v-model:open="signedOutOpen"
      :content="{ align: 'end' }"
    >
      <UButton
        icon="i-lucide-circle-user"
        color="neutral"
        variant="ghost"
        class="shrink-0 lg:hidden"
        aria-label="Account"
      />
      <template #content>
        <div class="w-60 space-y-1 p-2">
          <UButton
            v-for="link in signedOutLinks"
            :key="link.label"
            :label="link.label"
            :icon="link.icon"
            :to="link.to"
            color="neutral"
            variant="ghost"
            block
            class="justify-start"
            @click="signedOutOpen = false"
          />
          <UButton
            v-if="guest"
            label="Not you? Clear this device"
            icon="i-lucide-user-x"
            color="neutral"
            variant="ghost"
            block
            class="justify-start"
            @click="signedOutOpen = false; clearDevice()"
          />
          <USeparator class="my-1" />
          <AppearanceChoice />
          <USeparator class="my-2" />
          <LegalLinks class="pb-1" />
        </div>
      </template>
    </UPopover>
  </template>

  <UPopover
    v-else
    v-model:open="open"
    :content="{ align: 'end' }"
  >
    <UButton
      color="neutral"
      variant="ghost"
      class="shrink-0 rounded-full p-0.5"
      :aria-label="`${initials}, account: ${account.name}`"
    >
      <UAvatar
        :text="initials"
        size="sm"
        :ui="{ fallback: 'text-xs' }"
      />
    </UButton>
    <template #content>
      <AccountMenuContent
        :account="account"
        @close="open = false"
        @delete="deleteAccount({ email: account.email, hasPassword: account.hasPassword })"
      />
    </template>
  </UPopover>
</template>
