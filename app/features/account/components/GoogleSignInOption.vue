<script setup lang="ts">
/**
 * "Continue with Google" on the customer's sign-in and sign-up pages. In a browser built into another
 * app, where Google refuses to sign in, it says where to open the page instead (D338). Rendered only
 * in the browser: both pages wait for the session first.
 */
import { useClipboard } from '@vueuse/core'

defineProps<{ enabled: boolean, disabled: boolean, pending: boolean }>()
defineEmits<{ click: [], cancel: [] }>()

const inApp = import.meta.client && isInAppBrowser(navigator.userAgent)
// `legacy`: some of these browsers have no clipboard access of their own.
const link = useClipboard({ legacy: true, copiedDuring: 2000 })
const copyLink = () => link.copy(window.location.href)
</script>

<template>
  <UAlert
    v-if="enabled && inApp"
    color="neutral"
    variant="subtle"
    icon="i-lucide-info"
    description="Google sign-in doesn't work inside this app. Open this page in Chrome or Safari, or use your email."
    :actions="[{
      label: link.copied.value ? 'Copied' : 'Copy link',
      icon: link.copied.value ? 'i-lucide-check' : 'i-lucide-copy',
      color: 'neutral',
      variant: 'outline',
      onClick: copyLink,
    }]"
  />
  <GoogleSignInButton
    v-else
    :enabled="enabled"
    :disabled="disabled"
    :pending="pending"
    @click="$emit('click')"
    @cancel="$emit('cancel')"
  />
</template>
