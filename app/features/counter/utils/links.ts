import type { DropdownMenuItem } from '@nuxt/ui'

/** One of the counter's main links (D344): an icon over its word, on the rail and on a phone's bar. */
export interface CounterLink {
  label: string
  icon: string
  to: string
  /** The whole name for a screen reader, when it says more than the label. */
  name?: string
  /** Orders waiting for payment. */
  badge?: number
  disabled?: boolean
  /** Where the page says why it's off. */
  reasonId?: string
}

/** A part of More (D344): Cafe, This device, or the person's name. */
export interface MoreGroup {
  label: string
  items: DropdownMenuItem[]
}
