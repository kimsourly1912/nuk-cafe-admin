import type { CustomerAccount } from '#shared/contracts/account'
import { shownRequest } from '~/utils/cafe-requests'
import { useAccountActions } from './useCustomerAccount'

/**
 * What a signed-in account can do on a cafe's pages: its menu in the header (`AccountMenuContent`) and
 * its page on a phone (`AccountPage`, D339) show the same.
 */
export function useAccountMenu(account: () => CustomerAccount) {
  const tenantPath = useTenantPath()
  const notify = useNotify()
  const { signOut } = useAccountActions()

  // A cafe request waiting or rejected (D288): its card is on Your cafes, outside this cafe. Read
  // when the menu opens; unreadable, the link just isn't offered.
  const { data: requests } = useMyCafeRequests()
  const request = computed(() => shownRequest(requests.value))

  // This cafe's workspaces (D124, D141), in this order, shown only when the server says this account
  // may open them.
  const workspaces = computed(() => WORKSPACE_LINKS
    .filter(link => account().workspaces.includes(link.id))
    .map(link => ({ ...link, to: tenantPath(link.page) })))

  async function signOutNow() {
    try {
      if (!await signOut()) return
      notify.success('Signed out')
    }
    catch (error) {
      notify.error('Couldn\'t sign out', error)
    }
  }

  return { request, workspaces, signOutNow }
}

const WORKSPACE_LINKS = [
  { id: 'counter', label: 'Counter', icon: 'i-lucide-store', page: '/counter' },
  { id: 'admin', label: 'Admin workspace', icon: 'i-lucide-layout-dashboard', page: '/admin' },
] as const

/** Opens Delete account (D237); once deleted, signed out everywhere, this cafe's menu. */
export function useDeleteAccountDialog() {
  const overlay = useOverlay()
  const tenantPath = useTenantPath()
  const withDialog = useDialogFile(() => import('../components/DeleteAccountModal.vue'), 'Could not open Delete account')
  return (account: Pick<CustomerAccount, 'email' | 'hasPassword'>) => withDialog(async (modal) => {
    const { email, hasPassword } = account
    if (await overlay.create(modal, { destroyOnClose: true }).open({ email, hasPassword }).result) await navigateTo(tenantPath('/'))
  })
}
