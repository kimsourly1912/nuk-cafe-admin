import type { PlanNeed } from '#shared/contracts/plan-values'

/**
 * The plan window (D328): why something isn't available and, for the cafe's owner, the plans. One at a
 * time: what asks for it while it's open or opening shares it. Its file isn't part of the page (D313);
 * when it can't be downloaded, a message still gives the reason.
 */
export function usePlanWindow() {
  const isOpen = useState('plan-window:open', () => false)
  const overlay = useOverlay()
  const toast = useToast()
  const identity = useSessionIdentity()

  /** Without `need`: only the plans, to compare. */
  async function open(need?: PlanNeed) {
    if (isOpen.value) return
    isOpen.value = true
    const startedIn = identity.generation.value
    try {
      const { default: PlanWindowModal } = await import('~/components/PlanWindowModal.vue')
      if (identity.generation.value !== startedIn) return
      await overlay.create(PlanWindowModal, { destroyOnClose: true }).open({ need }).result
    }
    catch {
      toast.add({ title: need ? 'Not in your plan' : 'Could not open the plans', description: need ? planNeedText(need) : 'Check your connection and try again.', color: 'warning', icon: 'i-lucide-lock' })
    }
    finally {
      isOpen.value = false
    }
  }

  /** A menu entry that isn't in the plan: it opens the window instead, and says so. */
  function lockedItem<T extends object>(item: T, need: PlanNeed | undefined) {
    if (!need) return item
    return { ...item, to: undefined, icon: 'i-lucide-lock', description: capitalize(planLockText(need)), onSelect: () => void open(need) }
  }

  return { isOpen, open, lockedItem }
}

const capitalize = (text: string) => `${text[0]!.toUpperCase()}${text.slice(1)}`
