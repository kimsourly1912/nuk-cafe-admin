import barlow500 from '../fonts/barlow-condensed-500.woff2?url'
import barlow700 from '../fonts/barlow-condensed-700.woff2?url'
import bricolage from '../fonts/bricolage-grotesque-700.woff2?url'
import caveat from '../fonts/caveat-brush.woff2?url'
import inter400 from '../fonts/inter-400.woff2?url'
import inter700 from '../fonts/inter-700.woff2?url'
import khmer400 from '../fonts/noto-sans-khmer-400.woff2?url'
import khmer700 from '../fonts/noto-sans-khmer-700.woff2?url'
import youngSerif from '../fonts/young-serif.woff2?url'

/**
 * Menu Studio's letters (D345), from our own origin and only on its pages: each file's license
 * (SIL OFL 1.1) is beside it in `fonts/`. They are loaded from here, not by a stylesheet, so the
 * page is measured and drawn with them, never with a stand-in.
 */
export const FONT_FILES: readonly { family: string, weight: string, url: string }[] = [
  { family: 'Menu Serif', weight: '400', url: youngSerif },
  { family: 'Menu Friendly', weight: '700', url: bricolage },
  { family: 'Menu Tall', weight: '500', url: barlow500 },
  { family: 'Menu Tall', weight: '700', url: barlow700 },
  { family: 'Menu Hand', weight: '400', url: caveat },
  { family: 'Menu Simple', weight: '400', url: inter400 },
  { family: 'Menu Simple', weight: '700', url: inter700 },
  { family: 'Menu Khmer', weight: '400', url: khmer400 },
  { family: 'Menu Khmer', weight: '700', url: khmer700 },
]

let loading: Promise<void> | undefined

/** Loads them once for the tab. Fails when one can't be downloaded; asking again tries again. */
export function loadFonts(): Promise<void> {
  loading ??= Promise.all(FONT_FILES.map(async ({ family, weight, url }) => {
    document.fonts.add(await new FontFace(family, `url("${url}")`, { weight }).load())
  })).then(() => undefined, (error: unknown) => {
    loading = undefined
    throw error
  })
  return loading
}
