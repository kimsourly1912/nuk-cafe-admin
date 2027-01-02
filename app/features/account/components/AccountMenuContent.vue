<script setup lang="ts">
/**
 * The open account menu of a signed-in account (D97, D124): name, email, verification, member
 * code, Your orders, the account's cafe request while it waits or was rejected (D288), the staff workspaces, Appearance below `lg`, Sign out, and Delete account (D237).
 *
 * On phones the same things are a page (`AccountPage`, D341): what both show lives in `AccountSummary`
 * and `useAccountMenu`.
 *
 * Rendered only while the menu is open (the popover's content), so the resend-email countdown and
 * its timer exist only then.
 */
import type { CustomerAccount } from '#shared/contracts/account'
import { useAccountMenu } from '../composables/useAccountMenu'
import { CAFES_PATH } from '~/utils/account-cafes'
import { MY_REQUEST_STATUS } from '~/utils/cafe-requests'
import AccountSummary from './AccountSummary.vue'
import AppearanceChoice from './AppearanceChoice.vue'
import LegalLinks from './LegalLinks.vue'

const props = defineProps<{ account: CustomerAccount }>()
const emit = defineEmits<{ close: [], delete: [] }>()

const tenantPath = useTenantPath()
const { isExpanded } = useLayoutContext()
const { request, workspaces, signOutNow } = useAccountMenu(() => props.account)
</script>

<template>
  <div class="w-72 space-y-3 p-4">
    <AccountSummary :account="account" />
    <USeparator />
    <UButton
      label="Your orders"
      icon="i-lucide-receipt"
      :to="tenantPath('/orders')"
      color="neutral"
      variant="ghost"
      block
      class="justify-start"
      @click="emit('close')"
    />
    <!-- Your cafes is the platform's, not this cafe's: a full page load (D141). -->
    <UButton
      v-if="request"
      icon="i-lucide-hourglass"
      :to="CAFES_PATH"
      external
      color="neutral"
      variant="ghost"
      block
      class="items-start justify-start"
      :aria-label="`Your cafe request: ${MY_REQUEST_STATUS[request.status].label}`"
      @click="emit('close')"
    >
      <!-- The status on its own line: beside the label, a 288px menu cut both. -->
      <span class="flex min-w-0 flex-col items-start gap-1 text-start">
        <span>Your cafe request</span>
        <UBadge
          :label="MY_REQUEST_STATUS[request.status].label"
          :color="MY_REQUEST_STATUS[request.status].color"
          variant="subtle"
          size="sm"
        />
      </span>
    </UButton>
    <template v-if="workspaces.length">
      <USeparator />
      <div>
        <p class="px-2 pb-1 text-xs text-muted">
          Workspaces
        </p>
        <UButton
          v-for="workspace in workspaces"
          :key="workspace.id"
          :label="workspace.label"
          :icon="workspace.icon"
          :to="workspace.to"
          color="neutral"
          variant="ghost"
          block
          class="justify-start"
          @click="emit('close')"
        />
      </div>
    </template>
    <div v-if="!isExpanded">
      <USeparator class="mb-3" />
      <AppearanceChoice />
    </div>
    <USeparator />
    <UButton
      label="Sign out"
      icon="i-lucide-log-out"
      color="neutral"
      variant="ghost"
      block
      class="justify-start"
      @click="emit('close'); signOutNow()"
    />
    <UButton
      label="Delete account"
      icon="i-lucide-user-x"
      color="error"
      variant="ghost"
      block
      class="justify-start"
      @click="emit('close'); emit('delete')"
    />
    <USeparator />
    <LegalLinks />
  </div>
</template>
