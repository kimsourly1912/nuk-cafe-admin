import type { ApiFetchOptions } from '~/utils/api-fetch'
import type { ChannelLink, MarketingChannel } from '#shared/contracts/marketing'

export const fetchChannelLink = (id: string, request?: ApiFetchOptions) => apiClient.admin.marketing.channels.links.get({ id }, request)

/** Connecting and disconnecting channels; promotions' dialogs list them, so they refresh too. */
export function useChannelMutations() {
  const createLink = useMutation(
    () => apiClient.admin.marketing.channels.links.create(),
    { id: 'marketing:create-link', successMessage: false, errorMessage: 'Could not make a connect code' },
  )
  const confirmLink = useMutation(
    (link: Pick<ChannelLink, 'id'>) => apiClient.admin.marketing.channels.links.confirm({ id: link.id }),
    {
      id: 'marketing:confirm-link',
      key: link => link.id,
      successMessage: channel => `${channel.title} is connected`,
      errorMessage: 'Could not connect the channel',
      invalidate: ['marketing', 'promotions'],
    },
  )
  const cancelLink = useMutation(
    (link: Pick<ChannelLink, 'id'>) => apiClient.admin.marketing.channels.links.cancel({ id: link.id }),
    { id: 'marketing:cancel-link', key: link => link.id, successMessage: false, errorMessage: 'Could not cancel the code' },
  )
  const disconnect = useMutation(
    (channel: MarketingChannel) => apiClient.admin.marketing.channels.disconnect({ channelId: channel.id, version: channel.version }),
    {
      id: 'marketing:disconnect',
      key: c => c.id,
      lock: c => `marketing-channel:${c.id}`,
      confirm: c => ({
        title: `Disconnect ${c.title}?`,
        description: 'Nothing more is posted there, and scheduled posts to it won\'t go out. Posts already in the channel stay. You can connect it again later.',
        confirmLabel: 'Disconnect',
        danger: true,
      }),
      successMessage: (_, c) => `${c.title} is disconnected`,
      errorMessage: c => `Could not disconnect ${c.title}`,
      removes: true,
      invalidate: ['marketing', 'promotions'],
    },
  )
  return { createLink, confirmLink, cancelLink, disconnect }
}
