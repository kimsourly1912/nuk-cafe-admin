import { isScreenStale, sendAndReadBack } from '../utils/read-back'
import type { AccountListQuery, AccountPasswordInput, BanAccountInput, PlatformAccountDetail, TurnOffTwoFactorInput } from '#shared/contracts/accounts'

/** The console's Accounts (step P1, D187). */
export const ACCOUNTS_PATH = '/platform/accounts'
export const accountPath = (id: string) => `${ACCOUNTS_PATH}/${id}`

/** Banning, unbanning, signing out, a temporary password and two-step sign-in for one account never overlap. */
const lockOf = (id: string) => `account:${id}`

/** Every registered account, a page at a time. Refetches whenever `query` changes. */
export function useAccountList(query: MaybeRefOrGetter<Partial<AccountListQuery>>) {
  return useApiQuery('platform:accounts', request => apiClient.platform.accounts.list(toValue(query), request), {
    watch: [() => ({ ...toValue(query) })],
  })
}

/** One account: its cafes, sessions and ban. */
export function useAccount(id: MaybeRefOrGetter<string>) {
  return useApiQuery(`platform:account:${toValue(id)}`, request => apiClient.platform.accounts.get({ userId: toValue(id) }, request))
}

/** One account, read only when asked: its current version, for a dialog opened with an older one. */
export function useAccountReview(id: string) {
  return useApiQuery(`account-review:${id}`, request => apiClient.platform.accounts.get({ userId: id }, request), { immediate: false })
}

/** The console's changes to accounts; state is shared app-wide by mutation id. */
export function useAccountMutations() {
  const nuxtApp = useNuxtApp()
  /** The answer was lost or refused as out of date: what's on screen is read again. */
  function refreshStale(error: ApiError) {
    if (isScreenStale(error)) void nuxtApp.runWithContext(() => invalidate('platform'))
  }
  /** One change: after a lost or conflicting answer the account says what happened (`sendAndReadBack`). */
  function change(account: PlatformAccountDetail, options: { send: () => Promise<PlatformAccountDetail>, isDone: (latest: PlatformAccountDetail) => boolean, states: { done: string, notDone: string } }) {
    return sendAndReadBack({ ...options, read: () => apiClient.platform.accounts.get({ userId: account.id }), toResult: latest => latest })
  }

  const ban = useMutation(
    ({ account, body }: { account: PlatformAccountDetail, body: BanAccountInput }) =>
      change(account, {
        send: () => apiClient.platform.accounts.ban({ userId: account.id, ...body }),
        isDone: latest => latest.ban !== null,
        states: { done: `${account.name} is banned`, notDone: `${account.name} isn't banned` },
      }),
    {
      id: 'platform:ban-account',
      onError: refreshStale,
      key: ({ account }) => account.id,
      lock: ({ account }) => lockOf(account.id),
      successMessage: (_, { account }) => `${account.name} is banned`,
      errorMessage: ({ account }) => `Could not ban ${account.name}`,
      invalidate: ['platform'],
    },
  )

  const unban = useMutation(
    (account: PlatformAccountDetail) => change(account, {
      send: () => apiClient.platform.accounts.unban({ userId: account.id, version: account.version }),
      isDone: latest => latest.ban === null,
      states: { done: `${account.name} isn't banned`, notDone: `${account.name} is still banned` },
    }),
    {
      id: 'platform:unban-account',
      onError: refreshStale,
      key: account => account.id,
      lock: account => lockOf(account.id),
      confirm: account => ({
        title: `Unban ${account.name}?`,
        description: 'They can sign in again with their current password.',
        confirmLabel: 'Unban',
      }),
      successMessage: (_, account) => `${account.name} can sign in again`,
      errorMessage: account => `Could not unban ${account.name}`,
      invalidate: ['platform'],
    },
  )

  const signOut = useMutation(
    (account: PlatformAccountDetail) => change(account, {
      send: () => apiClient.platform.accounts.signOut({ userId: account.id }),
      isDone: latest => latest.activeSessions === 0,
      states: { done: `${account.name} is signed out everywhere`, notDone: `${account.name} is still signed in somewhere` },
    }),
    {
      id: 'platform:sign-out-account',
      onError: refreshStale,
      key: account => account.id,
      lock: account => lockOf(account.id),
      confirm: account => ({
        title: `Sign ${account.name} out everywhere?`,
        description: 'Every device they use is signed out. They can sign in again with their password.',
        confirmLabel: 'Sign out everywhere',
      }),
      successMessage: (_, account) => `${account.name} is signed out everywhere`,
      errorMessage: account => `Could not sign ${account.name} out`,
      invalidate: ['platform'],
    },
  )

  const temporaryPassword = useMutation(
    ({ account, body }: { account: PlatformAccountDetail, body: AccountPasswordInput }) =>
      sendPasswordReset(() => apiClient.platform.accounts.temporaryPassword({ userId: account.id, ...body })),
    {
      id: 'platform:account-temporary-password',
      // It may have been saved: what's on screen is read again, so another try is accepted.
      onError: (error) => {
        if (isResetUncertain(error)) void nuxtApp.runWithContext(() => invalidate('platform'))
      },
      key: ({ account }) => account.id,
      lock: ({ account }) => lockOf(account.id),
      // The dialog shows the password: a toast would only repeat it.
      successMessage: false,
      errorMessage: ({ account }) => `Could not set a temporary password for ${account.name}`,
      invalidate: ['platform'],
    },
  )

  // A lost authenticator and backup codes (QA1, D247). The server asks the super admin to confirm
  // their own password first (D246): `apiFetch` shows "Confirm it's you" and sends it again.
  const turnOffTwoFactor = useMutation(
    ({ account, body }: { account: PlatformAccountDetail, body: TurnOffTwoFactorInput }) =>
      change(account, {
        send: () => apiClient.platform.accounts.turnOffTwoFactor({ userId: account.id, ...body }),
        isDone: latest => !latest.twoFactorEnabled,
        states: { done: `Two-step sign-in is off for ${account.name}`, notDone: `two-step sign-in is still on for ${account.name}` },
      }),
    {
      id: 'platform:account-two-factor-off',
      onError: refreshStale,
      key: ({ account }) => account.id,
      lock: ({ account }) => lockOf(account.id),
      successMessage: (_, { account }) => `Two-step sign-in is off for ${account.name}`,
      errorMessage: ({ account }) => `Could not turn off two-step sign-in for ${account.name}`,
      invalidate: ['platform'],
    },
  )

  return {
    ban,
    unban,
    signOut,
    temporaryPassword,
    turnOffTwoFactor,
    /** Any change in flight for this account: its actions wait. */
    isBusy: (id: string) => ban.isPending(id) || unban.isPending(id) || signOut.isPending(id) || temporaryPassword.isPending(id) || turnOffTwoFactor.isPending(id),
  }
}
