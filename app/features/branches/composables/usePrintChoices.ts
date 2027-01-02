import { useLocalStorage } from '@vueuse/core'
import * as v from 'valibot'
import { CARDS_PER_PAGE, PRINT_LOOKS } from '../utils/print-sheets'

// Each choice falls back alone: one that an older or newer version saved doesn't lose the others.
const choicesSchema = v.object({
  look: v.fallback(v.picklist(PRINT_LOOKS), 'color'),
  khmer: v.fallback(v.boolean(), true),
  /** Cards on a page of tables, and copies of the menu's card on its page. */
  tablesPerPage: v.fallback(v.picklist(CARDS_PER_PAGE), 6),
  menuPerPage: v.fallback(v.picklist(CARDS_PER_PAGE), 1),
})
export type PrintChoices = v.InferOutput<typeof choicesSchema>

/** What the device saved, or the first choices for whatever is missing or unreadable. */
export function readPrintChoices(saved: string): PrintChoices {
  let value: unknown
  try {
    value = JSON.parse(saved)
  }
  catch {
    value = undefined
  }
  const result = v.safeParse(choicesSchema, value)
  return result.success ? result.output : v.parse(choicesSchema, {})
}

/** How QR cards look on paper, remembered on this device (D347). Never which tables: those change. */
export const usePrintChoices = () => useLocalStorage<PrintChoices>('print-qr:choices', readPrintChoices('{}'), {
  serializer: { read: readPrintChoices, write: JSON.stringify },
})
