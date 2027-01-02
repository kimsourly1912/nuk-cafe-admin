import type { BranchSettings } from '#shared/contracts/branches'
import type { DesignPalette, DesignSize, DesignTemplate, MenuDesignContent, PaperMenu } from '#shared/contracts/menu-designs'
import { hoursText } from '../utils/facts'
import { loadFonts } from '../utils/fonts'
import { withMeasure } from '../utils/measure'
import { fillTemplate } from '../utils/templates'

/**
 * Fills templates with this cafe's menu, in the page's real letters: nothing is filled before the
 * fonts are here (`ready`), or the text would be measured in others.
 */
export function useTemplateFiller(source: { menu: Ref<PaperMenu | undefined>, branch: Ref<BranchSettings | null | undefined> }) {
  const cafe = useCafe()
  const { appContext } = getCurrentInstance()!
  const fontsReady = ref(false)
  const fontsFailed = ref(false)

  async function prepare() {
    fontsFailed.value = false
    try {
      await loadFonts()
      fontsReady.value = true
    }
    catch {
      fontsFailed.value = true
    }
  }
  onMounted(prepare)

  const ready = computed(() => fontsReady.value && Boolean(source.menu.value && source.branch.value))

  function fill(options: { template: DesignTemplate, size: DesignSize, palette: DesignPalette }): MenuDesignContent | null {
    const menu = source.menu.value
    const branch = source.branch.value
    if (!fontsReady.value || !menu || !branch) return null
    const facts = { name: cafe.name.value, address: branch.address ?? '', hours: hoursText(branch.hours) }
    return withMeasure(menu, appContext, measure => fillTemplate({ ...options, facts, menu, measure }).design)
  }

  return { ready, fontsReady, fontsFailed, prepare, fill }
}
