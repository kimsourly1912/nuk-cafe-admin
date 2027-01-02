import type { QuoteLineProblem } from '../contracts/orders'
import type { PublicMenuItem } from '../contracts/public-menu'

const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`

/**
 * An item with anything to choose opens its choices to add or edit: more than one version, or any
 * add-on group (optional ones too, so they can be picked). Everything else is added in one tap.
 */
export const hasChoices = (item: PublicMenuItem) => item.variations.length > 1 || item.modifierGroups.length > 0

/** What's wrong with the add-ons chosen for `item`, if anything. */
export function modifierChoiceProblem(item: PublicMenuItem, modifierIds: readonly string[]): QuoteLineProblem | null {
  const offered = new Map(item.modifierGroups.flatMap(group => group.modifiers.map(m => [m.id, group.id] as const)))
  const gone = modifierIds.filter(id => !offered.has(id))
  if (gone.length) {
    return { code: 'ADD_ON_UNAVAILABLE', message: gone.length === 1 ? 'An add-on you chose is no longer available.' : 'Some add-ons you chose are no longer available.', modifierIds: gone }
  }
  for (const group of item.modifierGroups) {
    const chosen = modifierIds.filter(id => offered.get(id) === group.id).length
    if (chosen < group.minSelect) {
      return { code: 'CHOICE_INVALID', message: `Choose ${group.maxSelect === group.minSelect ? '' : 'at least '}${plural(group.minSelect, 'option', 'options')} for ${group.name}.` }
    }
    if (group.maxSelect !== null && chosen > group.maxSelect) {
      return { code: 'CHOICE_INVALID', message: `Choose up to ${plural(group.maxSelect, 'option', 'options')} for ${group.name}.` }
    }
  }
  return null
}
