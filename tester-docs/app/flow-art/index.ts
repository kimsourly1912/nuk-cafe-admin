import type { FlowArt } from './shapes'
import { tableQrArt } from './table-qr'

export type { FlowArt } from './shapes'

/** Every flow's pictures (D304), by the name a page gives in `flowMap.art`. */
export const flowArt: Record<string, FlowArt> = {
  'table-qr': tableQrArt,
}
