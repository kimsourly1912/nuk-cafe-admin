import type { PlatformOwner } from '#shared/contracts/tenants'
import type { OwnerForm } from '../schemas/owner-form'

/** Shared by New cafe, Add owner and Transfer ownership. */
export function useOwnerChoice(owner: OwnerForm['owner']) {
  const account = ref<PlatformOwner>()
  const emailHasAccount = ref<string>()
  const seed = ref<{ email: string }>()

  // The picker validates on the same tick as the selection.
  watch(account, (chosen) => {
    owner.userId = chosen?.id ?? ''
  }, { flush: 'sync' })

  watch(() => owner.email, () => {
    emailHasAccount.value = undefined
  })

  // A later return to the picker must keep the last manual choice.
  watch(() => owner.kind, (kind) => {
    if (kind === 'new') seed.value = undefined
  }, { flush: 'sync' })

  function chooseExistingAccount() {
    const email = emailHasAccount.value
    if (!email) return
    // Clear both the display and any initial id still loading from the server.
    account.value = undefined
    owner.userId = ''
    seed.value = { email }
    owner.kind = 'existing'
    emailHasAccount.value = undefined
  }

  return { account, emailHasAccount, seed, chooseExistingAccount }
}
