/** One answer is enough for the checks of one page change: before the leave question and after it. */
const ANSWER_KEPT_MS = 3_000
let answeredAt = 0

/**
 * Before the app loads a page again by itself (D338): without an answer from the server the browser
 * would replace the counter or the admin with its own offline page. `canReload()` asks the server
 * and, when it doesn't answer, says that this page stays. Browser only.
 */
export function usePageReload() {
  const toast = useToast()

  async function canReload(): Promise<boolean> {
    if (navigator.onLine && Date.now() - answeredAt < ANSWER_KEPT_MS) return true
    if (await serverAnswers()) {
      answeredAt = Date.now()
      return true
    }
    toast.add({
      id: 'page-reload',
      title: 'Can\'t reach the server',
      description: 'You\'re still on this page. Try again when the connection is back.',
      color: 'warning',
      icon: 'i-lucide-wifi-off',
    })
    return false
  }

  return { canReload }
}
