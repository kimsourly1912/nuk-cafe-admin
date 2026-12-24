import type { ApiFetchOptions } from '~/utils/api-fetch'
import type { MenuItemSummary } from '#shared/contracts/menu-items'
import type { CreatePromotionInput, Promotion, UpdatePromotionInput } from '#shared/contracts/menu-promotions'
import { MAX_PAGE_SIZE } from '#shared/contracts/common'

/** Promotions change menu prices; nothing else in the admin shows them. */
const AFFECTED = ['promotions']

/** Every promotion: the library is small, so the page filters by phase and counts itself. */
export function usePromotionList() {
  return useApiQuery('promotions:list', request => apiClient.admin.promotions.list(undefined, request))
}

export const fetchPromotion = (id: string, request?: ApiFetchOptions) => apiClient.admin.promotions.get({ promotionId: id }, request)

export function usePromotion(id: string) {
  return useApiQuery(`promotions:promotion:${id}`, request => fetchPromotion(id, request))
}

export function usePromotionResults(id: string) {
  return useApiQuery(`promotions:results:${id}`, request => apiClient.admin.promotions.results({ promotionId: id }, request))
}

/**
 * Every menu item that sells or could (drafts and published, not archived), for choosing what a
 * promotion covers: a page at a time until all are read (a cafe's menu is a few hundred items at
 * most). Refreshed with Menu items' changes too.
 */
export function usePromotionMenuItems() {
  return useApiQuery('promotions:menu-items', async (request) => {
    const items: MenuItemSummary[] = []
    for (let page = 1; ; page++) {
      const result = await apiClient.admin.items.list({ page, pageSize: MAX_PAGE_SIZE, status: 'all' }, request)
      items.push(...result.items)
      if (page >= result.totalPages) break
    }
    return items.filter(item => item.status !== 'archived')
  })
}

export interface CreateRequest {
  body: CreatePromotionInput
  /** One `Idempotency-Key` for the editor's new promotion, whatever changes before it's saved. */
  key: string
  /** The bodies sent with this key whose answer never came: at most one of them was saved. */
  unanswered: CreatePromotionInput[]
}

export interface Created {
  promotion: Promotion
  /** The unanswered body the promotion was made from, when it isn't this request's. */
  earlier?: CreatePromotionInput
}

/**
 * Creates the promotion once. When an unanswered try with other values was saved after all, the key
 * already belongs to it (422): sending that same body again answers the promotion it made, and can't
 * make another.
 */
async function createOnce(request: CreateRequest): Promise<Created> {
  const send = (body: CreatePromotionInput) => apiClient.admin.promotions.create(body, { idempotencyKey: request.key })
  const isMismatch = (error: unknown) => ApiError.from(error).code === 'IDEMPOTENCY_MISMATCH'
  try {
    return { promotion: await send(request.body) }
  }
  catch (error) {
    if (!isMismatch(error)) throw error
    for (const earlier of request.unanswered) {
      try {
        return { promotion: await send(earlier), earlier }
      }
      catch (replayError) {
        if (!isMismatch(replayError)) throw replayError
      }
    }
    throw error
  }
}

const promotionKey = (id: string) => `promotion:${id}`

/**
 * Promotion mutations. Every change to one promotion shares its key and lock: they run one at a
 * time, each naming the version the last one returned.
 */
export function usePromotionMutations() {
  const create = useMutation(
    createOnce,
    {
      id: 'promotions:create',
      key: ({ key }) => key,
      // An earlier try's promotion doesn't have these values: the editor says so instead.
      successMessage: ({ earlier }, { body }) => (earlier ? false : body.publish ? `Promotion "${body.name}" published` : `Draft "${body.name}" saved`),
      errorMessage: ({ body }) => `Could not save "${body.name}"`,
      invalidate: AFFECTED,
    },
  )

  const update = useMutation(
    ({ id, body }: { id: string, body: UpdatePromotionInput, wasDraft: boolean }) => apiClient.admin.promotions.update({ promotionId: id, ...body }),
    {
      id: 'promotions:update',
      key: ({ id }) => promotionKey(id),
      lock: ({ id }) => promotionKey(id),
      successMessage: (_, { body, wasDraft }) => (wasDraft && body.publish ? `Promotion "${body.name}" published` : `"${body.name}" saved`),
      errorMessage: ({ body }) => `Could not save "${body.name}"`,
      invalidate: AFFECTED,
    },
  )

  const publish = useMutation(
    (promotion: Promotion) => apiClient.admin.promotions.publish({ promotionId: promotion.id, version: promotion.version }),
    {
      id: 'promotions:publish',
      key: p => promotionKey(p.id),
      lock: p => promotionKey(p.id),
      successMessage: (_, p) => `Promotion "${p.name}" published`,
      errorMessage: p => `Could not publish "${p.name}"`,
      invalidate: AFFECTED,
    },
  )

  const end = useMutation(
    (promotion: Promotion) => apiClient.admin.promotions.end({ promotionId: promotion.id, version: promotion.version }),
    {
      id: 'promotions:end',
      key: p => promotionKey(p.id),
      lock: p => promotionKey(p.id),
      confirm: p => ({
        title: `End “${p.name}” now?`,
        description: p.phase === 'live'
          ? 'Prices go back to normal on the menu at once. Orders already placed keep their discount. An ended promotion can\'t be restarted.'
          : 'It won\'t start. An ended promotion can\'t be restarted.',
        confirmLabel: 'End promotion',
        danger: true,
      }),
      successMessage: (_, p) => `Promotion "${p.name}" ended`,
      errorMessage: p => `Could not end "${p.name}"`,
      invalidate: AFFECTED,
    },
  )

  const remove = useMutation(
    (promotion: Promotion) => apiClient.admin.promotions.delete({ promotionId: promotion.id, version: promotion.version }),
    {
      id: 'promotions:delete',
      key: p => promotionKey(p.id),
      lock: p => promotionKey(p.id),
      removes: true,
      confirm: p => ({ title: `Delete the draft “${p.name}”?`, description: 'Customers never saw it. This can\'t be undone.', confirmLabel: 'Delete draft', danger: true }),
      successMessage: (_, p) => `Draft "${p.name}" deleted`,
      errorMessage: p => `Could not delete "${p.name}"`,
      invalidate: AFFECTED,
    },
  )

  const all = [update, publish, end, remove]
  return {
    create,
    update,
    publish,
    end,
    remove,
    /** Any change to this promotion in flight. */
    isBusy: (id: string) => all.some(m => m.isPending(promotionKey(id))),
  }
}
