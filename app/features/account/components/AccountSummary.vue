<script setup lang="ts">
/**
 * Who is signed in (D97, D124): the name, the email and whether it's verified, with Resend, and the
 * member code to copy. In the header's account menu and on a phone's account page (D339).
 */
import { useClipboard } from '@vueuse/core'
import type { CustomerAccount } from '#shared/contracts/account'
import { useResendVerification } from '../composables/useCustomerAccount'

defineProps<{ account: CustomerAccount }>()

const { resend, sending, label: resendLabel, waiting } = useResendVerification()
const { copy, copied } = useClipboard({ copiedDuring: 2000, legacy: true })
</script>

<template>
  <div class="space-y-3">
    <div class="min-w-0">
      <p class="truncate font-medium text-highlighted">
        {{ account.name }}
      </p>
      <p class="truncate text-sm text-muted">
        {{ account.email }}
      </p>
      <UBadge
        :color="account.emailVerified ? 'success' : 'warning'"
        variant="subtle"
        :label="account.emailVerified ? 'Email verified' : 'Email not verified'"
        class="mt-2"
      />
    </div>
    <div
      v-if="!account.emailVerified"
      class="space-y-2"
    >
      <p class="text-sm text-muted">
        Verify your email so you can always get back into your account.
      </p>
      <UButton
        :label="resendLabel"
        color="neutral"
        variant="outline"
        block
        :loading="sending"
        :disabled="waiting"
        @click="resend"
      />
    </div>
    <USeparator />
    <div>
      <p class="text-xs text-muted">
        Member code
      </p>
      <div class="flex items-center justify-between gap-2">
        <span class="font-mono text-lg text-highlighted">{{ account.memberCode }}</span>
        <UButton
          :icon="copied ? 'i-lucide-check' : 'i-lucide-copy'"
          color="neutral"
          variant="ghost"
          :aria-label="copied ? 'Member code copied' : 'Copy member code'"
          @click="copy(account.memberCode)"
        />
      </div>
    </div>
  </div>
</template>
