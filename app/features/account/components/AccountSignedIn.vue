<script setup lang="ts">
/** The account page's rows for a signed-in account (D341); the header's menu is `AccountMenuContent`. */
import type { CustomerAccount } from '#shared/contracts/account'
import { useAccountMenu, useDeleteAccountDialog } from '../composables/useAccountMenu'
import { CAFES_PATH } from '~/utils/account-cafes'
import { MY_REQUEST_STATUS } from '~/utils/cafe-requests'
import AccountRow from './AccountRow.vue'
import AccountSummary from './AccountSummary.vue'
import AppearanceChoice from './AppearanceChoice.vue'

const props = defineProps<{ account: CustomerAccount }>()
const { request, workspaces, signOutNow } = useAccountMenu(() => props.account)
const deleteAccount = useDeleteAccountDialog()
</script>

<template>
  <AccountSummary
    :account="account"
    class="py-4"
  />
  <!-- Your cafes is the platform's, not this cafe's: a full page load (D141). -->
  <AccountRow
    v-if="request"
    label="Your cafe request"
    icon="i-lucide-hourglass"
    :to="CAFES_PATH"
    external
  >
    <UBadge
      :label="MY_REQUEST_STATUS[request.status].label"
      :color="MY_REQUEST_STATUS[request.status].color"
      variant="subtle"
      size="sm"
    />
  </AccountRow>
  <AccountRow
    v-for="workspace in workspaces"
    :key="workspace.id"
    :label="workspace.label"
    :icon="workspace.icon"
    :to="workspace.to"
  />
  <div class="py-3">
    <!-- Its buttons are padded: lined up with the rows -->
    <AppearanceChoice class="-mx-2" />
  </div>
  <AccountRow
    label="Sign out"
    icon="i-lucide-log-out"
    @click="signOutNow()"
  />
  <!-- Apart from the rest: never tapped by mistake for Sign out -->
  <AccountRow
    label="Delete account"
    icon="i-lucide-user-x"
    danger
    class="mt-6"
    @click="deleteAccount(account)"
  />
</template>
