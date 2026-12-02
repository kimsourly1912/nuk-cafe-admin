import type { ApiFetchOptions } from '~/utils/api-fetch'
import type { CreateTelegramLinkInput, NotificationDelivery, SetNotificationRuleInput, TelegramDestination, TelegramLink } from '#shared/contracts/notifications'

/** The Telegram page's data (`/api/admin/telegram`, D112): whether it's set up, and the chats. */
export function useTelegramOverview() {
  return useApiQuery('telegram:overview', request => apiClient.admin.telegram.overview(undefined, request))
}

export const fetchLink = (id: string, request?: ApiFetchOptions) => apiClient.admin.telegram.links.get({ id }, request)

export function useTelegramMutations() {
  const createLink = useMutation(
    (input: CreateTelegramLinkInput) => apiClient.admin.telegram.links.create(input),
    { id: 'telegram:create-link', key: input => input.kind, successMessage: false, errorMessage: 'Could not make a Telegram link' },
  )
  const confirmLink = useMutation(
    (link: Pick<TelegramLink, 'id'>) => apiClient.admin.telegram.links.confirm({ id: link.id }),
    {
      id: 'telegram:confirm-link',
      key: link => link.id,
      successMessage: destination => `${destination.title} is connected`,
      errorMessage: 'Could not connect the group',
      // The Send dialog lists the chats too.
      invalidate: ['telegram', 'reports'],
    },
  )
  const cancelLink = useMutation(
    (link: Pick<TelegramLink, 'id'>) => apiClient.admin.telegram.links.cancel({ id: link.id }),
    { id: 'telegram:cancel-link', key: link => link.id, successMessage: false, errorMessage: 'Could not cancel the link' },
  )
  const sendTest = useMutation(
    (destination: TelegramDestination) => apiClient.admin.telegram.destinations.test({ id: destination.id }),
    {
      id: 'telegram:test',
      key: d => d.id,
      lock: d => `telegram-destination:${d.id}`,
      successMessage: (_, d) => `Test sent to ${d.title}`,
      errorMessage: 'Could not send the test',
      invalidate: ['telegram'],
    },
  )
  const disconnect = useMutation(
    (destination: TelegramDestination) => apiClient.admin.telegram.destinations.disconnect({ id: destination.id, version: destination.version }),
    {
      id: 'telegram:disconnect',
      key: d => d.id,
      lock: d => `telegram-destination:${d.id}`,
      confirm: d => ({
        title: `Stop sending to ${d.title}?`,
        description: d.kind === 'group'
          ? 'Nothing more is sent there, and the bot leaves the group. You can connect it again later.'
          : 'Nothing more is sent there. You can connect it again later.',
        confirmLabel: 'Disconnect',
        danger: true,
      }),
      successMessage: (_, d) => `${d.title} is disconnected`,
      errorMessage: 'Could not disconnect',
      removes: true,
      invalidate: ['telegram', 'reports'],
    },
  )
  const isBusy = (id: string) => sendTest.isPending(id) || disconnect.isPending(id)
  return { createLink, confirmLink, cancelLink, sendTest, disconnect, isBusy }
}

// --- Notifications and their delivery (8.1d, D113) ---

/** The delivery history: the latest 50 messages. Refreshed every 30 seconds while shown. */
export function useDeliveries() {
  return useApiQuery('telegram:deliveries', request => apiClient.admin.telegram.deliveries.list(undefined, request))
}

export const fetchSnapshot = (id: string, request?: ApiFetchOptions) => apiClient.admin.telegram.deliveries.get({ id }, request)

export function useNotificationMutations() {
  const setRule = useMutation(
    (input: SetNotificationRuleInput) => apiClient.admin.telegram.setRule(input),
    {
      id: 'telegram:set-rule',
      // One switch at a time per chat and notification; different ones in parallel.
      key: input => `${input.kind}:${input.destinationId}`,
      successMessage: false,
      errorMessage: 'Could not change the notification',
      invalidate: ['telegram'],
    },
  )
  const retry = useMutation(
    (delivery: NotificationDelivery) => apiClient.admin.telegram.deliveries.retry({ id: delivery.id }),
    {
      id: 'telegram:retry',
      key: d => d.id,
      successMessage: (after, d) => (after.status === 'sent' ? `"${d.subject}" sent to ${d.destination.title}` : `"${d.subject}" will be tried again`),
      errorMessage: 'Could not retry',
      invalidate: ['telegram'],
    },
  )
  return { setRule, retry }
}
