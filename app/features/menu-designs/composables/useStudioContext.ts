import type { InjectionKey } from 'vue'
import type { PaperMenu } from '#shared/contracts/menu-designs'
import type { QrImage } from '~/utils/qr-code'
import type { PaperIndex } from '../utils/menu-view'
import type { DesignEditor } from './useDesignEditor'

/** What the editor's canvas and panels share: the design, the cafe's menu and the QR code. */
export interface StudioContext {
  editor: DesignEditor
  menu: ComputedRef<PaperMenu>
  index: ComputedRef<PaperIndex>
  qr: ComputedRef<QrImage | null>
  /** Where the canvas is looking, down the page: a new thing lands there. `undefined`: the middle. */
  lookingAt: Ref<number | undefined>
}

const KEY: InjectionKey<StudioContext> = Symbol('menu-studio')

export function provideStudio(context: StudioContext) {
  provide(KEY, context)
}

export function useStudio(): StudioContext {
  const context = inject(KEY)
  if (!context) throw new Error('useStudio() needs the editor above it')
  return context
}
