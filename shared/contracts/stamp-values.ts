/**
 * The stamp card's values (D348), apart from the schemas in `stamps.ts` (D309): the customer pages
 * read these without the validation library.
 */

/** The numbers of stamps the owner can choose for one free drink. */
export const STAMP_GOALS = [8, 10, 12] as const
export type StampGoal = typeof STAMP_GOALS[number]

/** Categories one card names. */
export const STAMP_CATEGORIES_MAX = 200
/** At most $100 off for a free drink. */
export const STAMP_VALUE_MAX_MINOR = 10_000

/** What the owner's page starts from: off until they turn it on. */
export const STAMP_DEFAULTS = { enabled: false, goal: 10, maxValueMinor: 350 } as const satisfies { enabled: boolean, goal: StampGoal, maxValueMinor: number }

export const STAMP_REWARD_STATES = ['available', 'reserved', 'used', 'taken_back'] as const

/**
 * What changed: stamps earned or taken back with an order; a full card made a free drink (`reward`)
 * or one turned back into stamps (`return`); a free drink held, used or given back; an account deleted.
 */
export const STAMP_ENTRY_KINDS = ['earn', 'take_back', 'reward', 'return', 'reserve', 'use', 'release', 'erase'] as const

/** The customer's free drink can't be used in this order any more (409): gone, or the card is off. */
export const FREE_DRINK_GONE = 'FREE_DRINK_GONE'
