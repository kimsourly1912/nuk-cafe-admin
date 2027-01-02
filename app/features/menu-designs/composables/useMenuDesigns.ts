import type { CopyMenuDesignInput, CreateMenuDesignInput, MenuDesignSummary } from '#shared/contracts/menu-designs'
import { DESIGN_NAME_MAX } from '#shared/contracts/menu-designs'
import type { ApiFetchOptions } from '~/utils/api-fetch'
import type { CreateOnceRequest } from '~/utils/create-once'

/** Designs are seen only in Menu Studio. */
const AFFECTED = ['menu-designs']

export function useMenuDesignList() {
  return useApiQuery('menu-designs:list', request => apiClient.admin.menuDesigns.list(undefined, request))
}

export const fetchMenuDesign = (designId: string, request?: ApiFetchOptions) => apiClient.admin.menuDesigns.get({ designId }, request)

export function useMenuDesign(designId: string) {
  return useApiQuery(`menu-designs:design:${designId}`, request => fetchMenuDesign(designId, request))
}

/** The menu as paper shows it: every price before promotions, whatever the time of day. */
export function usePaperMenu() {
  return useApiQuery('menu-designs:menu', request => apiClient.admin.menuDesigns.menu(undefined, request))
}

/** The branch a design is for: the templates print its address and hours. */
export function useDesignBranch(branchId: Ref<string | undefined>) {
  return useApiQuery(
    () => `menu-designs:branch:${branchId.value ?? 'none'}`,
    async request => (branchId.value ? await apiClient.admin.branches.get({ branchId: branchId.value }, request) : null),
  )
}

export const designKey = (id: string) => `menu-design:${id}`

/** "Menu" → "Menu copy", within the name's length. */
export const copyName = (name: string) => `${name.slice(0, DESIGN_NAME_MAX - 5).trim()} copy`

/** Every change to one design shares its key and lock: they run one at a time. */
export function useMenuDesignMutations() {
  const create = useMutation(
    (request: CreateOnceRequest<CreateMenuDesignInput>) => createOnce(request, (body, idempotencyKey) => apiClient.admin.menuDesigns.create(body, { idempotencyKey })),
    {
      id: 'menu-designs:create',
      key: ({ key }) => key,
      successMessage: false,
      errorMessage: ({ body }) => `Could not save "${body.name}"`,
      invalidate: AFFECTED,
    },
  )

  const rename = useMutation(
    ({ design, name }: { design: MenuDesignSummary, name: string }) => apiClient.admin.menuDesigns.rename({ designId: design.id, name, version: design.version }),
    {
      id: 'menu-designs:rename',
      key: ({ design }) => designKey(design.id),
      lock: ({ design }) => designKey(design.id),
      successMessage: ({ name }) => `Renamed to "${name}"`,
      errorMessage: ({ design }) => `Could not rename "${design.name}"`,
      invalidate: AFFECTED,
    },
  )

  const copy = useMutation(
    ({ design, body, key }: { design: MenuDesignSummary, body: CopyMenuDesignInput, key: string }) => apiClient.admin.menuDesigns.copy({ designId: design.id, ...body }, { idempotencyKey: key }),
    {
      id: 'menu-designs:copy',
      key: ({ design }) => designKey(design.id),
      lock: ({ design }) => designKey(design.id),
      successMessage: ({ name }) => `"${name}" added`,
      errorMessage: ({ design }) => `Could not copy "${design.name}"`,
      invalidate: AFFECTED,
    },
  )

  const remove = useMutation(
    (design: MenuDesignSummary) => apiClient.admin.menuDesigns.delete({ designId: design.id, version: design.version }),
    {
      id: 'menu-designs:delete',
      key: design => designKey(design.id),
      lock: design => designKey(design.id),
      removes: true,
      confirm: design => ({ title: `Delete “${design.name}”?`, description: 'Files you downloaded stay yours. The design itself can\'t be brought back.', confirmLabel: 'Delete design', danger: true }),
      successMessage: (_, design) => `"${design.name}" deleted`,
      errorMessage: design => `Could not delete "${design.name}"`,
      invalidate: AFFECTED,
    },
  )

  return {
    create,
    rename,
    copy,
    remove,
    isBusy: (id: string) => [rename, copy, remove].some(mutation => mutation.isPending(designKey(id))),
    isRemoved: (id: string) => remove.isRemoved(designKey(id)),
  }
}
