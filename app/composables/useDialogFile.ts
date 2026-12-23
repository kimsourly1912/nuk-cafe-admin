/**
 * A dialog whose file is loaded apart from its page (D313). `open` loads it, then shows it: a file
 * that can't be downloaded is an error message and nothing opened, so the next tap tries again.
 * Of several taps while it loads, the last one counts; none does once the page is gone.
 *
 * @param load the dialog's `import()`
 * @param failure what couldn't be opened, the message's title
 * @param options `warm`: also fetch the file ahead, so the first tap needn't wait: once the page is quiet,
 *   this holds (a list that loads in the browser: that it has) and the photos on screen are there
 * @example
 * const openWith = useDialogFile(() => import('./ReorderModal.vue'), 'Could not open Reorder', { warm: true })
 * openWith(ReorderModal => overlay.create(ReorderModal, { destroyOnClose: true }).open())
 */
export function useDialogFile<T>(load: () => Promise<{ default: T }>, failure: string, options: { warm?: MaybeRefOrGetter<boolean> } = {}) {
  const toast = useToast()
  let latest = 0

  if (options.warm !== undefined) {
    const quiet = ref(false)
    onNuxtReady(() => quiet.value = true)
    // After the render, so the photos the content brought are on the page to wait for.
    watch(() => quiet.value && toValue(options.warm), ready => ready && void photosOnScreen().then(load).catch(() => {}), { flush: 'post' })
  }
  onScopeDispose(() => latest++)

  /** `show` gets the component. `failed`: undo what the page set for the dialog (its address). */
  return async function open(show: (dialog: T) => unknown, failed?: () => void) {
    const mine = ++latest
    let dialog: T
    try {
      dialog = (await load()).default
    }
    catch {
      if (mine !== latest) return
      // Some browsers remember a failed file until the page is loaded again, so it says that too.
      toast.add({ title: failure, description: 'Check your connection and try again. If it still fails, reload the page.', color: 'error', icon: 'i-lucide-circle-alert' })
      failed?.()
      return
    }
    if (mine === latest) await show(dialog)
  }
}
