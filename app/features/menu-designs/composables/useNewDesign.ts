import type { DesignTemplate } from '#shared/contracts/menu-designs'
import { useBranchOptions } from '~/features/branches'
import { indexMenu } from '../utils/menu-view'
import { useDesignBranch, usePaperMenu } from './useMenuDesigns'
import { useMenuQr } from './useMenuQr'
import { useTemplateFiller } from './useTemplateFiller'

/** A new design's templates, filled with the menu and a branch's address and hours (the first branch until another is chosen). */
export function useNewDesign() {
  const menu = usePaperMenu()
  const options = useBranchOptions()
  const branches = computed(() => (options.data.value ?? []).map(({ id, name }) => ({ label: name, value: id })))
  const chosen = ref<string>()
  const branchId = computed({ get: () => chosen.value ?? branches.value[0]?.value, set: value => chosen.value = value })
  const branch = useDesignBranch(branchId)
  const filler = useTemplateFiller({ menu: menu.data, branch: branch.data })
  const index = computed(() => indexMenu(menu.data.value ?? { categories: [] }))
  const { qr } = useMenuQr(branchId, () => branches.value.length > 1)
  const queries = [menu, options, branch]

  return {
    branches,
    branchId,
    index,
    qr,
    filler,
    fill: (template: DesignTemplate) => filler.fill({ template, size: 'a4', palette: 'coffee' }),
    /** Filled again when this changes. */
    refill: computed(() => `${branchId.value} ${filler.ready.value}`),
    error: computed(() => queries.map(query => query.error.value).find(Boolean)),
    /** The cafe has no branch to print an address or a QR code for. */
    noBranch: computed(() => options.data.value?.length === 0),
    retry: () => {
      for (const query of queries) if (query.error.value) void query.refresh()
    },
  }
}
