/**
 * How a report's `UDashboardPanel` scrolls (D347). From `sm` the header stays and the body scrolls, as
 * on every page. Below it the whole panel scrolls and only the title row sticks (`ReportHeader`): the
 * period, the line under it and the search took half a phone's screen. CSS alone, so nothing is
 * mounted twice or again when the width changes. On paper nothing scrolls (D111).
 */
export const REPORT_PANEL_UI = {
  root: 'max-sm:overflow-y-auto max-sm:scroll-pt-(--ui-header-height) print:min-h-0 print:overflow-visible',
  body: 'max-sm:flex-none max-sm:overflow-visible print:overflow-visible print:p-0',
}
/** The refresh bar stays on the title's edge, so an update is seen from anywhere in the list. */
export const REPORT_REFRESH_BAR_CLASS = 'max-sm:sticky max-sm:top-(--ui-header-height) max-sm:z-20'

/**
 * On a phone, another page or filter starts at the top of the list, right under the title. Someone
 * who is above the list already (typing in the search) isn't moved.
 */
export function useReportListTop(panelId: string, query: () => unknown) {
  const { isCompact } = useLayoutContext()
  watch(() => JSON.stringify(query()), (_, before) => {
    if (!isCompact.value || before === undefined) return
    const panel = document.querySelector(`[id$="-panel-${panelId}"]`)
    const title = panel?.firstElementChild
    const list = panel?.querySelector(':scope > [data-slot="body"]')
    if (!panel || !title || !list) return
    const past = title.getBoundingClientRect().bottom - list.getBoundingClientRect().top
    if (past > 0) panel.scrollBy({ top: -past, behavior: 'instant' })
  }, { flush: 'post' })
}
