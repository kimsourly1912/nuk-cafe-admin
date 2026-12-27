/**
 * Keyboard shortcuts on top of Nuxt UI's `defineShortcuts` (`meta` = Cmd on macOS, Ctrl elsewhere;
 * ignored while typing in an input unless `usingInput`). The full list is in `SHORTCUTS`, shown by
 * `<ShortcutsHelp>` (press `?`). Cases: docs/reference/app-behavior.md → "Keyboard shortcuts".
 */

/** Listed only where the assistant is on (D324). */
export const ASSISTANT_SHORTCUT = { kbds: ['meta', '/'], label: 'Open or close the assistant' } as const

/** Every shortcut in the app, for the help dialog. Keep it in sync when adding one. */
export const SHORTCUTS = [
  { kbds: ['meta', 'k'], label: 'Search menu items, categories and pages' },
  { kbds: ['/'], label: 'Search the list' },
  { kbds: ['n'], label: 'New item (on list pages)' },
  { kbds: ['s'], label: 'Select categories (Categories)' },
  { kbds: ['r'], label: 'Reorder (Categories, Menu items)' },
  { kbds: ['meta', 'enter'], label: 'Save the open form' },
  { kbds: ['escape'], label: 'Close the dialog (asks first if there are unsaved changes)' },
  { kbds: ['escape'], label: 'Leave Select or Reorder (Categories; an unsaved order stays until saved or discarded)' },
  ASSISTANT_SHORTCUT,
  { kbds: ['meta', 'b'], label: 'Collapse or expand the sidebar' },
  { kbds: ['?'], label: 'Show keyboard shortcuts' },
] as const

/** The platform console's shortcuts, for its help dialog. Keep it in sync when adding one. */
export const PLATFORM_SHORTCUTS = [
  { kbds: ['n'], label: 'New cafe (on the Cafes list)' },
  { kbds: ['meta', 'enter'], label: 'Save the open form' },
  { kbds: ['escape'], label: 'Close the dialog (asks first if there are unsaved changes)' },
  { kbds: ['meta', 'b'], label: 'Collapse or expand the sidebar' },
  { kbds: ['?'], label: 'Show keyboard shortcuts' },
] as const

/** A dialog, alert, menu or open select is on screen: page shortcuts must not act behind it. */
function somethingOnTop() {
  return !!document.querySelector('[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]')
}

/**
 * Page-level shortcuts (list pages, the shell). Skipped while a dialog, menu or select is open,
 * so `n` behind an open form doesn't open a second one.
 *
 * @example
 * usePageShortcuts({ n: () => openForm() })
 */
export function usePageShortcuts(config: Record<string, () => void>) {
  defineShortcuts(Object.fromEntries(Object.entries(config).map(([key, handler]) => [key, () => {
    if (!somethingOnTop()) handler()
  }])))
}

/**
 * Ctrl/⌘+B for a shell's sidebar: collapses the desktop sidebar; below `lg` it opens or closes the
 * phone menu. Bind the returned refs to `UDashboardSidebar`'s `v-model:collapsed` and `v-model:open`.
 * Extra page shortcuts go in `extra`, so a layout has one `usePageShortcuts` call.
 *
 * @example
 * const { open, collapsed } = useSidebarShortcut({ '?': showShortcuts })
 */
export function useSidebarShortcut(extra: Record<string, () => void> = {}) {
  const open = ref(false)
  const collapsed = ref(false)
  function toggle() {
    if (matchMedia('(min-width: 1024px)').matches) collapsed.value = !collapsed.value
    else open.value = !open.value
  }
  usePageShortcuts({ ...extra, meta_b: toggle })
  return { open, collapsed }
}

/**
 * Ctrl/Cmd+Enter submits a form, also while typing in it. Skipped when another dialog is on top
 * (e.g. "Discard unsaved changes?" over the form).
 *
 * @example
 * const form = useTemplateRef('form')
 * useSubmitShortcut(() => form.value?.submit())
 */
export function useSubmitShortcut(submit: () => void) {
  defineShortcuts({
    meta_enter: {
      usingInput: true,
      handler: () => {
        if (document.querySelectorAll('[role="dialog"], [role="alertdialog"]').length <= 1) submit()
      },
    },
  })
}
