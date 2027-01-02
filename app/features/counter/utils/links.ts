/** One of the counter's main links (D342): the same words on the bar at the top and on a phone's at the bottom. */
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
