/**
 * The shape of the Terms and Privacy texts (`terms.ts`, `privacy.ts`), shown by `LegalPage`.
 * The words are the owner's: change them only when the owner approves, with a new `updated` date.
 */

/** A paragraph or a list item. */
export type LegalText = string | {
  /** Bold words before the text: "Our team:". */
  label?: string
  text?: string
  /** The sentence that ends with our contact email, without the address: "You can write to us at". */
  contact?: string
  /** What follows that sentence. */
  after?: string
}

export type LegalBlock
  = | { type: 'text', text: LegalText }
    | { type: 'list', items: readonly LegalText[] }
    | { type: 'table', head: readonly [string, string], rows: readonly (readonly [string, string])[] }

export interface LegalDocument {
  title: string
  updated: string
  sections: readonly { heading: string, blocks: readonly LegalBlock[] }[]
}
