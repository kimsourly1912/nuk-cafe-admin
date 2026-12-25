<script setup lang="ts">
/**
 * The person was added by a try whose answer never arrived. A new account's temporary password was
 * in that answer and isn't kept anywhere, so this leads to Reset password for a new one.
 */
import type { StaffMember } from '#shared/contracts/staff'
import { useStaffMutations, useStaffReview } from '../composables/useStaff'
import { describeAccess } from '../schemas/staff-form'
import TemporaryPasswordModal from './TemporaryPasswordModal.vue'

const props = defineProps<{
  staff: StaffMember
  passwordLost: boolean
  /** Saved from an earlier try with other values than the form's last ones. */
  earlier: boolean
}>()
const emit = defineEmits<{ close: [] }>()

const { resetPassword } = useStaffMutations()
const passwordModal = useOverlay().create(TemporaryPasswordModal)
/** Shown here too: the toast is out of reach while the modal is open. */
const resetError = computed(() => resetPassword.errorOf(props.staff.id))
/** The person as last read: an uncertain reset may have moved their version. */
const member = shallowRef(props.staff)
const latest = useStaffReview(props.staff.id)
async function reset() {
  const result = await resetPassword.execute(member.value)
  if (!result.ok) {
    if (result.status !== 'error' || !isResetUncertain(result.error)) return
    await latest.refresh()
    if (!latest.error.value && latest.data.value) member.value = latest.data.value
    return
  }
  emit('close')
  void passwordModal.open({ name: result.data.staff.name, email: result.data.staff.email, password: result.data.temporaryPassword, reset: true })
}
</script>

<template>
  <AppModal :title="earlier ? 'Your first try was saved' : `${staff.name} was added`">
    <template #body>
      <div class="space-y-4 text-sm">
        <p>
          <span class="font-medium">{{ staff.name }}</span> ({{ staff.email }}) has access: {{ describeAccess(staff).join(' · ') }}.
          <template v-if="earlier">
            Your later changes weren't saved, and nobody else was added.
          </template>
        </p>
        <UAlert
          v-if="passwordLost"
          color="warning"
          variant="subtle"
          icon="i-lucide-triangle-alert"
          title="The temporary password can't be shown"
          description="The connection dropped before it arrived. Reset the password to get a new one to give them."
        />
        <UAlert
          v-if="resetError"
          color="error"
          variant="subtle"
          icon="i-lucide-circle-alert"
          title="Could not reset the password"
          :description="resetError.message"
        />
      </div>
    </template>
    <template #footer>
      <div class="flex w-full flex-wrap justify-end gap-2">
        <UButton
          :label="passwordLost ? 'Later' : 'Done'"
          color="neutral"
          variant="outline"
          @click="emit('close')"
        />
        <UButton
          v-if="passwordLost"
          label="Reset password"
          icon="i-lucide-key-round"
          :loading="resetPassword.isPending(staff.id) || latest.pending.value"
          @click="reset()"
        />
      </div>
    </template>
  </AppModal>
</template>
