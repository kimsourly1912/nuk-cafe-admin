import { useIntervalFn } from '@vueuse/core'
import { ofetch } from 'ofetch'
import type { CustomerAccount, DeleteAccountInput, GuestCustomer, ShopMe } from '#shared/contracts/account'
import type { ChangePasswordTarget } from '~/utils/account-cafes'
import type { ApiFetchOptions, ApiQueryRequest } from '~/utils/api-fetch'
import type { ForgotPasswordForm, SignInForm, SignUpForm } from '../schemas/account-form'
import { ACCOUNT_PATHS, accountLink, passwordPageLink, TemporaryPasswordError } from '../utils/account'

/**
 * The customer's account on the customer site (step 5.2, D97): who is signed in, from
 * `GET /api/shop/me`, and the Better Auth calls behind the account pages. The admin has its own
 * (`useAuth`, D52); both read the same browser session (one sign-in per browser, D97).
 *
 * Read in the browser only (`server: false`): server-rendered pages are the same for everyone, and
 * the header shows a placeholder until the browser knows (D97). Signed out is `null`, not an error.
 * A session change (sign-out, another account) clears it like every query (D29).
 *
 * `account` is a real account; a guest (D156: signed in by Place order, no email or password) is
 * `guest` instead, so everything account-shaped (the initials, the member code, the verify banner)
 * treats a guest as signed out.
 */
export function useCustomerAccount() {
  const identity = useSessionIdentity()
  // Kept between pages (D173): back from a workspace without the header, it shows the account at
  // once instead of "Sign in" until a reload answers. Its own changes refresh it (`invalidate`).
  const query = useApiQuery('account:me', request => loadAccount(identity, request), { server: false, default: () => null, staleTime: REFERENCE_STALE_TIME })
  const account = computed<CustomerAccount | null>(() => (query.data.value?.account && !query.data.value.account.guest ? query.data.value.account : null))
  const guest = computed<GuestCustomer | null>(() => (query.data.value?.account?.guest ? query.data.value.account : null))
  const userId = computed(() => query.data.value?.userId ?? null)
  /** The first answer arrived (signed in or not); stays true while it's refetched. */
  const known = computed(() => query.data.value != null)
  return { account, guest, userId, known, error: query.error, refresh: query.refresh }
}

/** Who is signed in, without any cafe's profile: what the platform's account pages show. */
export interface AccountIdentity {
  name: string
  email: string
  emailVerified: boolean
}

/**
 * The signed-in account on the platform's account pages (`/sign-in`, `/sign-up`, `/verify-email`,
 * `/email-verified`; D221). Their address names no cafe, so they read Better Auth's session only,
 * never a cafe's `/shop/me`: reading that would make the person a member of a cafe they didn't
 * open. `null` when signed out, for a guest (D156) and on a temporary password, as on the store.
 */
export function useAccountSession(options: { fresh?: boolean } = {}) {
  const identity = useSessionIdentity()
  const query = useApiQuery('account:session', async request => ({ account: await loadIdentity(identity, request) }), { server: false, default: () => null, staleTime: REFERENCE_STALE_TIME })
  const ready = ref(!options.fresh)
  if (options.fresh) {
    const hadAnswer = query.data.value != null
    onMounted(async () => {
      if (hadAnswer) query.clear()
      if (query.data.value == null) await query.refresh({ dedupe: 'defer' })
      ready.value = true
    })
  }
  const known = computed(() => ready.value && query.data.value != null)
  return { account: computed(() => query.data.value?.account ?? null), known, error: computed(() => ready.value ? query.error.value : undefined), refresh: query.refresh }
}

async function loadIdentity(identity: ReturnType<typeof useSessionIdentity>, request: ApiQueryRequest): Promise<AccountIdentity | null> {
  const user = (await fetchSession(request))?.user
  if (request.isCurrent()) identity.observe(user?.isAnonymous ? null : user?.id ?? user?.email ?? null, 'account')
  if (!user || user.mustChangePassword || user.isAnonymous) return null
  return { name: user.name, email: user.email, emailVerified: Boolean(user.emailVerified) }
}

/** The server's code for an account that must replace its temporary password first. */
const PASSWORD_CHANGE_REQUIRED = 'PASSWORD_CHANGE_REQUIRED'

/** The part of Better Auth's user (sign-in, `get-session`) the store reads. */
interface AuthUser {
  id?: string
  name: string
  email: string
  emailVerified?: boolean | null
  /** A guest (D156): signed in by Place order, no email or password of their own. */
  isAnonymous?: boolean | null
  /** A staff account on its temporary password (security.md → Staff onboarding). */
  mustChangePassword?: boolean | null
}

/**
 * Signed out is Better Auth's `get-session` answering `null` (no failed request in the console on
 * every visit); only a session reads the account itself.
 *
 * A staff account still on its temporary password counts as signed out on the store: every route
 * but `/api/auth` refuses it (PASSWORD_CHANGE_REQUIRED) and only its workspace can change the
 * password. It isn't signed out, since the same session may be on the change-password page in
 * another tab (one sign-in per browser, D97).
 */
async function loadAccount(identity: ReturnType<typeof useSessionIdentity>, request: ApiQueryRequest): Promise<{ account: ShopMe | null, userId: string | null }> {
  const session = await fetchSession(request)
  if (request.isCurrent()) identity.observe(session?.user.isAnonymous ? null : session?.user.id ?? session?.user.email ?? null, 'account')
  if (!session?.user || session.user.mustChangePassword) return { account: null, userId: null }
  try {
    return { account: await apiClient.shop.me.get(undefined, request), userId: session.user.id ?? null }
  }
  catch (error) {
    // Signed out, or given a temporary password, between the two requests.
    const apiError = ApiError.from(error)
    if (apiError.kind === 'unauthorized' || apiError.code === PASSWORD_CHANGE_REQUIRED) return { account: null, userId: null }
    throw error
  }
}

/** This browser's Better Auth session, `null` when signed out. */
async function fetchSession(request?: ApiFetchOptions) {
  try {
    return await apiFetch<{ user: AuthUser } | null>('/auth/get-session', request)
  }
  catch (error) {
    throw ApiError.from(error)
  }
}

/**
 * Where the verification link lands (`?error=` when it doesn't work), carrying the cafe page the
 * person came from (`?redirect=`, checked again on arrival): "Back to the menu" there goes back to
 * that cafe, never to a guessed one (D221).
 */
function verifyCallback(from?: unknown): string {
  const link = accountLink(ACCOUNT_PATHS.emailVerified, from)
  return typeof link === 'string' ? link : `${link.path}?${new URLSearchParams(link.query)}`
}
/** Where the reset link lands (`?token=`, or `?error=INVALID_TOKEN`). */

/** Refetch the account here and in the site's other tabs. */
const accountChanged = () => invalidate('account')

/**
 * The account actions. Each throws `ApiError`; the pages turn it into words
 * (`accountFormError`) and keep their own `saving` state, like the admin's sign-in (D84).
 */
export function useAccountActions() {
  const authFetch = useAuthRequest()
  const identity = useSessionIdentity()
  /**
   * Signs in: the password step. `two-factor` (D188): the page asks for the code, then calls
   * `finishSignIn`. A staff account on its temporary password can't use the store (see
   * `loadAccount`): it stays signed in and the page links to its workspace's change-password page
   * (`TemporaryPasswordError`, Q3, D241). With no workspace to send it to, or when that can't be
   * checked, it's signed out again, so the menu isn't left with a session it can't use.
   */
  async function signIn(form: SignInForm): Promise<PasswordStep> {
    const response = await authFetch<{ user?: AuthUser, twoFactorRedirect?: boolean }>('/sign-in/email', { email: form.email, password: form.password })
    if (passwordStepOf(response) === 'two-factor') return 'two-factor'
    await signedIn(response.user!)
    return 'signed-in'
  }

  /** Signed in by the code after the password: the same checks as a password-only sign-in. */
  async function finishSignIn() {
    const session = await fetchSession()
    if (!session || session.user.isAnonymous) throw new ApiError('Sign in to continue.', { kind: 'unauthorized', status: 401 })
    await signedIn(session.user)
  }

  async function signedIn(user: AuthUser) {
    if (user.mustChangePassword) {
      const startedIn = identity.generation.value
      let target: ChangePasswordTarget | null
      try {
        target = await changePasswordTarget()
      }
      catch {
        target = null
      }
      identity.assertCurrent(startedIn)
      if (target) {
        throw new TemporaryPasswordError(target)
      }
      // Not the person's choice: what they have in the cart stays.
      if (!await confirmSignOut(() => authFetch('/sign-out'))) {
        identity.assertCurrent(startedIn)
        throw new ApiError('Your session may still be active. Retry sign-out before leaving this device.', {
          kind: 'business', status: 0, code: 'SIGN_OUT_UNCONFIRMED',
        })
      }
      throw new ApiError('Change your temporary password to continue.', { kind: 'forbidden', status: 403, code: PASSWORD_CHANGE_REQUIRED })
    }
  }

  /**
   * Creates the account and signs in; Better Auth sends the verification email (via the outbox).
   * `from`: the cafe page the email's link comes back to.
   */
  async function signUp(form: SignUpForm, from?: unknown) {
    await authFetch('/sign-up/email', { name: form.name, email: form.email, password: form.password, callbackURL: verifyCallback(from) })
  }

  /**
   * Signs this browser in as a guest (D156), for Place order without an account. The orders it
   * places are the guest's; signing in or up later asks whether they join the account (D317).
   */
  async function signInAsGuest() {
    await authFetch('/sign-in/anonymous')
    await accountChanged()
  }

  const confirmSignOut = useConfirmedSignOut()
  /** The person's own choice: their carts leave this browser too (D317). */
  async function signOut() {
    if (!await confirmSignOut(() => authFetch('/sign-out'))) return false
    await identity.forgetVisitor()
    return true
  }

  async function resendVerification(email: string, from?: unknown) {
    await authFetch('/send-verification-email', { email, callbackURL: verifyCallback(from) })
  }

  /** Confirms the email with the link's token, as the signed-in account (D316): refused for anyone else. */
  async function confirmEmail(token: string) {
    const startedIn = identity.generation.value
    try {
      // Not `apiFetch`: Better Auth answers 401 for an expired link, which isn't a lost session.
      await ofetch('/api/auth/verify-email', { query: { token }, retry: 0, timeout: 30_000 })
    }
    catch (error) {
      identity.assertCurrent(startedIn)
      throw ApiError.from(error)
    }
    identity.assertCurrent(startedIn)
  }

  /** Answers the same whether or not the email has an account. */
  async function requestPasswordReset(form: ForgotPasswordForm, from?: unknown) {
    const link = passwordPageLink(ACCOUNT_PATHS.resetPassword, from)
    const redirectTo = typeof link === 'string' ? link : `${link.path}?${new URLSearchParams(link.query)}`
    await authFetch('/request-password-reset', { email: form.email, redirectTo })
  }

  /** Sets the new password; Better Auth signs the account out everywhere (D51). */
  async function resetPassword(token: string, newPassword: string) {
    await authFetch('/reset-password', { token, newPassword })
    await identity.change('logout')
  }

  return { signIn, finishSignIn, signUp, signInAsGuest, signOut, resendVerification, confirmEmail, requestPasswordReset, resetPassword }
}

/** The deletion's answer never came, and the account may or may not be gone. */
export const DELETION_UNCONFIRMED = 'DELETION_UNCONFIRMED'

/**
 * The account deletes itself, in every cafe (D237): `POST /api/me/delete-account` with its password.
 * The server ends every session, so on success the site forgets the account like a sign-out does.
 * A refusal (wrong password, still working at a cafe, an order in progress) is the dialog's to show.
 *
 * A lost answer is never called a failure: the deletion may have been saved. The session tells
 * (deleting ends it): gone, the deletion is confirmed; still there or unreadable, the dialog offers
 * to try again. `checking` is on while it is asked.
 */
export function useDeleteAccount(onDeleted: () => void) {
  const identity = useSessionIdentity()
  const checking = ref(false)
  let unconfirmed = false

  /** `undefined`: the server couldn't be asked. */
  async function hasSession(): Promise<boolean | undefined> {
    const startedIn = identity.generation.value
    checking.value = true
    const session = await fetchSession({ cache: 'no-store', timeout: 10_000 }).catch(() => undefined)
    checking.value = false
    identity.assertCurrent(startedIn)
    return session === undefined ? undefined : session !== null
  }

  async function send(input: DeleteAccountInput) {
    // Trying again: the first request may have finished since.
    if (unconfirmed && await hasSession() === false) return
    unconfirmed = false
    try {
      await apiClient.account.deleteAccount(input)
    }
    catch (cause) {
      if (!ApiError.from(cause).retryable) throw cause
      unconfirmed = true
      const signedIn = await hasSession()
      if (signedIn === false) return
      throw new ApiError(signedIn
        ? 'The connection was lost before the answer came. Your account is still here. Try again.'
        : 'The connection was lost before the answer came, and we can\'t check yet. Your account may already be deleted. Try again when you\'re back online.', { kind: 'business', status: 0, code: DELETION_UNCONFIRMED, cause })
    }
  }

  const remove = useMutation(
    async (input: DeleteAccountInput) => {
      await send(input)
      // Resolve this modal's successful result before the boundary closes remaining overlays.
      onDeleted()
      await identity.change('logout')
      await identity.forgetVisitor()
    },
    {
      id: 'account:delete',
      successMessage: 'Your account was deleted',
      errorMessage: () => (unconfirmed ? 'Deletion not confirmed' : 'Couldn\'t delete your account'),
    },
  )
  return { remove, checking }
}

/** Seconds between two emails of the same kind (the server allows about 3 per 10 minutes). */
export const RESEND_COOLDOWN_SECONDS = 60

/**
 * A wait before the same email can be sent again, shared by every place that offers it (the banner,
 * the account menu, the pages) so one countdown is shown. Kept for this tab only.
 *
 * The clock ticks only while a wait runs: the banner is on every menu page, so an always-on timer
 * would run for every visitor.
 */
export function useResendCooldown(kind: 'verify' | 'reset') {
  const until = useState(`account:cooldown:${kind}`, () => 0)
  const now = shallowRef(Date.now())
  const clock = useIntervalFn(() => {
    now.value = Date.now()
    if (now.value >= until.value) clock.pause()
  }, 1000, { immediate: false })
  watch(until, (value) => {
    now.value = Date.now()
    if (value > now.value) clock.resume()
  }, { immediate: true })

  const secondsLeft = computed(() => Math.max(0, Math.ceil((until.value - now.value) / 1000)))
  const waiting = computed(() => secondsLeft.value > 0)

  function start() {
    until.value = Date.now() + RESEND_COOLDOWN_SECONDS * 1000
  }

  /** The send button's label: "Resend email", or "Resend email in 42 s" while waiting. */
  function waitLabel(action: string) {
    return waiting.value ? `${action} in ${secondsLeft.value} s` : action
  }

  return { waiting, start, waitLabel }
}

/**
 * "Resend email" for the signed-in account's verification, where no form shows the outcome (the
 * header's banner and account menu, Request a cafe): a toast, and the shared 60 s wait. The link
 * comes back to this page. A platform page passes `useAccountSession`'s account (D221).
 */
export function useResendVerification(account: Ref<Pick<AccountIdentity, 'email'> | null> = useCustomerAccount().account) {
  const route = useRoute()
  const { resendVerification } = useAccountActions()
  const cooldown = useResendCooldown('verify')
  const notify = useNotify()
  const sending = ref(false)

  async function resend() {
    const email = account.value?.email
    if (!email || sending.value || cooldown.waiting.value) return
    sending.value = true
    try {
      await resendVerification(email, route.fullPath)
      cooldown.start()
      notify.success('Verification email sent', `We sent a new link to ${email}.`)
    }
    catch (error) {
      notify.error('Couldn\'t send the email', error)
    }
    finally {
      sending.value = false
    }
  }

  const label = computed(() => cooldown.waitLabel('Resend email'))
  return { resend, sending, label, waiting: cooldown.waiting }
}
