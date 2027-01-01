import type { OutboxHandler } from '#server/features/platform'

/**
 * Account emails (docs/server/operations.md → Email, D51): verification and password reset.
 * Better Auth's callbacks only queue an outbox message; `platform:deliver-outbox` renders and sends
 * it, retrying on failure. Plain, short, one link, no tracking; English only (Q21).
 */

export const MAIL_KINDS = {
  verifyEmail: 'identity.verify-email',
  resetPassword: 'identity.reset-password',
  /** After an account deleted itself, to its verified address only (D237). */
  accountDeleted: 'identity.account-deleted',
} as const

export interface MailMessage {
  to: string
  subject: string
  text: string
  html: string
}

/**
 * Sends one email. Delivery is at least once (the outbox retries): Cloudflare Email Sending takes no
 * idempotency key, so a send whose answer was lost can arrive twice, with the same link (D212).
 */
export type MailSender = (message: MailMessage) => Promise<void>

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', '\'': '&#39;' })[c]!)

interface MailParts {
  to: string
  subject: string
  intro: string
  action: string
  url: string
  outro: string
  /** The platform's name (`NUXT_MAIL_APP_NAME`): account emails are the platform's, not a cafe's (D138, D213). */
  appName: string
}

function render(parts: MailParts): MailMessage {
  const { to, subject, intro, action, url, outro, appName } = parts
  return {
    to,
    subject,
    text: `${intro}\n\n${action}: ${url}\n\n${outro}\n\n${appName}`,
    html: `<p>${escapeHtml(intro)}</p><p><a href="${escapeHtml(url)}">${escapeHtml(action)}</a></p><p>${escapeHtml(outro)}</p><p>${escapeHtml(appName)}</p>`,
  }
}

export function verificationMail(to: string, url: string, appName: string): MailMessage {
  return render({ to, url, appName, subject: `Confirm your email for ${appName}`, intro: `Confirm that ${to} is your email address to finish setting up your account.`, action: 'Confirm my email', outro: 'If you didn\'t sign up, you can ignore this email.' })
}

export function resetPasswordMail(to: string, url: string, appName: string): MailMessage {
  return render({ to, url, appName, subject: `Reset your ${appName} password`, intro: 'Someone asked to reset the password of this account. The link works once and expires in 1 hour.', action: 'Choose a new password', outro: 'If it wasn\'t you, ignore this email: your password stays the same.' })
}

/** No link: there is nothing left to open. Tells the owner, in case it wasn't them (D237). */
export function accountDeletedMail(to: string, appName: string): MailMessage {
  const intro = `Your ${appName} account for ${to} was deleted. You're signed out everywhere, and your name, email and phone are removed. The cafes keep your past orders for their records, without your name.`
  const outro = 'If you didn\'t do this, someone may have known your password: use a new one wherever you used it. You can create a new account with this email at any time.'
  return {
    to,
    subject: `Your ${appName} account was deleted`,
    text: `${intro}\n\n${outro}\n\n${appName}`,
    html: `<p>${escapeHtml(intro)}</p><p>${escapeHtml(outro)}</p><p>${escapeHtml(appName)}</p>`,
  }
}

interface LinkPayload {
  to: string
  url: string
}

function linkPayload(payload: Record<string, unknown>): LinkPayload {
  if (typeof payload.to !== 'string' || typeof payload.url !== 'string') throw new Error('Mail payload needs "to" and "url"')
  return { to: payload.to, url: payload.url }
}

/** The outbox handlers for account emails, for the delivery task's registry. */
export function accountMailHandlers(send: MailSender, options: { appName: string }): Record<string, OutboxHandler> {
  const { appName } = options
  return {
    [MAIL_KINDS.verifyEmail]: async ({ payload }) => {
      const { to, url } = linkPayload(payload)
      await send(verificationMail(to, url, appName))
    },
    [MAIL_KINDS.resetPassword]: async ({ payload }) => {
      const { to, url } = linkPayload(payload)
      await send(resetPasswordMail(to, url, appName))
    },
    [MAIL_KINDS.accountDeleted]: async ({ payload }) => {
      if (typeof payload.to !== 'string') throw new Error('Mail payload needs "to"')
      await send(accountDeletedMail(payload.to, appName))
    },
  }
}

/** Cloudflare's `send_email` binding (Email Sending), as much of it as we use. */
export interface EmailBinding {
  send: (message: {
    to: string
    from: string | { email: string, name: string }
    subject: string
    text: string
    html: string
  }) => Promise<{ messageId: string }>
}

/**
 * Cloudflare Email Sending through the Worker's `EMAIL` binding (D212). A refusal throws, so the
 * outbox retries; the error names only Cloudflare's code (e.g. `E_RATE_LIMIT_EXCEEDED`), never the
 * address, since its message can carry it.
 */
export function cloudflareEmailSender(options: { binding: EmailBinding, from: string, fromName: string, timeoutMs?: number }): MailSender {
  const { binding, from, fromName, timeoutMs = 10_000 } = options
  return async (message) => {
    let timer: ReturnType<typeof setTimeout> | undefined
    // The binding takes no abort signal: the deadline keeps one stuck send from holding the
    // outbox run (docs/reference/server-reliability.md). A late success can still arrive.
    const deadline = new Promise<never>((_, reject) => {
      timer = setTimeout(() => reject(Object.assign(new Error('timed out'), { code: 'TIMEOUT' })), timeoutMs)
    })
    try {
      await Promise.race([
        binding.send({
          to: message.to,
          from: fromName ? { email: from, name: fromName } : from,
          subject: message.subject,
          text: message.text,
          html: message.html,
        }),
        deadline,
      ])
    }
    catch (error) {
      const code = (error as { code?: unknown } | null)?.code
      // No `cause`: the log prints it, and Cloudflare's message can carry the recipient's address.
      // eslint-disable-next-line preserve-caught-error
      throw new Error(`Email Sending refused the message: ${typeof code === 'string' ? code : 'unknown error'}`)
    }
    finally {
      clearTimeout(timer)
    }
  }
}

/** Local development: prints the email (with its link) instead of sending it. Never in production. */
export function consoleSender(print: (text: string) => void = console.info): MailSender {
  return async (message) => {
    print(`[mail] To: ${message.to}\n[mail] Subject: ${message.subject}\n${message.text}`)
  }
}
