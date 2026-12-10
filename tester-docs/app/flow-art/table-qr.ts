import type { FlowArt } from './shapes'
import { qrImage } from '../../../app/utils/qr-code'
import { arrow, box, C, database, qr, text } from './shapes'

/**
 * Table QR's pictures (D304), for `tester-docs/content/3.screens/2.customer-site/2.table-qr.md`.
 * The step ids are the page's `flowMap.steps[].id`. The QR images encode example text.
 */

const DATABASE_TABLES = ['dining_tables', 'branches', 'organization']
const SAMPLE_QR = qrImage('Example T7')
const REPLACEMENT_QR = qrImage('Example T7 v2')

function scene(pin: (x: number, y: number, stepId: string) => string) {
  const heading = { size: 23, weight: 700 }
  const caption = { size: 15, fill: C.ink2 }
  const connectorLabel = { size: 17, anchor: 'middle' } as const

  const scan = `<rect x="24" y="24" width="256" height="288" rx="16" fill="${C.bg}" stroke="${C.line}"/>`
    + text(44, 64, 'Scan Table T7', heading)
    + `<rect x="44" y="84" width="216" height="164" rx="12" fill="${C.amberBg}"/>`
    + `<path d="M116 160L176 128V208L116 188Z" fill="${C.amberBg}" stroke="${C.amber}" stroke-width="1.5" stroke-dasharray="4 5"/>`
    + `<path d="M62 219L72 137Q73 132 78 132H117Q122 132 123 137L133 219Z" fill="${C.bg}" stroke="${C.ink2}" stroke-width="1.5"/>`
    + qr(74, 145, 48, SAMPLE_QR)
    + text(98, 207, 'T7', { size: 16, weight: 700, anchor: 'middle' })
    + `<path d="M56 220H140M68 225V239M128 225V239" stroke="${C.wood}" stroke-width="5" stroke-linecap="round"/>`
    + `<rect x="160" y="96" width="84" height="140" rx="14" fill="${C.bg}" stroke="${C.ink2}" stroke-width="2"/>`
    + `<path d="M194 105H210M192 226H212" stroke="${C.ink2}" stroke-width="2" stroke-linecap="round"/>`
    + `<rect x="168" y="114" width="68" height="103" rx="6" fill="${C.soft}"/>`
    + `<path d="M172 138v-8h8m44 0h8v8m0 44v8h-8m-44 0h-8v-8" fill="none" stroke="${C.amber}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`
    + qr(176, 134, 52, SAMPLE_QR)
    + text(202, 205, 'Opening…', { size: 11.5, anchor: 'middle' })
    + text(44, 285, 'angder.app/table/code', { size: 16, mono: true })

  const worker = `<rect x="452" y="24" width="236" height="288" rx="16" fill="${C.bg}" stroke="${C.line}"/>`
    + text(472, 64, 'Server', heading)
    + text(668, 64, 'One Worker', { ...caption, anchor: 'end' })
    + ['Rate limit', 'Check 22 characters', 'Hash the code', 'Check active records'].map((label, index) => {
      const y = 104 + index * 50
      return `<rect x="472" y="${y}" width="196" height="42" rx="8" fill="${C.blueBg}"/>${text(515, y + 27, label, { size: 16 })}`
    }).join('')

  const data = `<rect x="840" y="24" width="176" height="288" rx="16" fill="${C.bg}" stroke="${C.line}"/>`
    + text(856, 64, 'D1', heading)
    + text(856, 87, 'Database', caption)
    + database(965, 42, 34, 44)
    + DATABASE_TABLES.map((name, index) => {
      const y = 104 + index * 50
      return `<rect x="856" y="${y}" width="144" height="42" rx="8" fill="${C.amberBg}"/>${text(928, y + 26, name, { size: 14, mono: true, anchor: 'middle' })}`
    }).join('')

  const requests = text(366, 140, 'GET', connectorLabel)
    + text(366, 161, '/api/tables/code', { ...connectorLabel, size: 15, mono: true })
    + arrow(292, 176, 440, 176, C.blue)
    + arrow(440, 218, 292, 218, C.ink2, true)
    + `<rect x="340" y="233" width="98" height="26" rx="13" fill="${C.bg}" stroke="${C.green}"/>`
    + text(389, 251, '200 OK', { ...connectorLabel, size: 15 })
    + `<rect x="340" y="267" width="98" height="26" rx="13" fill="${C.redBg}" stroke="${C.red}"/>`
    + text(389, 285, '429 or 404', { ...connectorLabel, size: 15 })
    + text(764, 157, 'Find by hash', connectorLabel)
    + arrow(700, 176, 828, 176, C.blue)
    + arrow(828, 218, 700, 218, C.ink2, true)
    + text(764, 254, 'One row or none', { ...connectorLabel, size: 16, fill: C.ink2 })

  const outcome = `<rect x="24" y="332" width="992" height="84" rx="16" fill="${C.bg}" stroke="${C.line}"/>`
    + `<circle cx="60" cy="374" r="15" fill="${C.green}"/><path d="M54 374l4 4 8-9" fill="none" stroke="${C.bg}" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>`
    + text(86, 369, 'Table found', { size: 19, weight: 700 })
    + text(86, 392, 'Returns cafe, branch and table', caption)
    + `<path d="M342 352v44m320-44v44" stroke="${C.line}" stroke-width="1.5"/>`
    + text(411, 369, 'Remember the table', { size: 19, weight: 700 })
    + text(411, 392, 'Stored in this tab', caption)
    + text(731, 369, 'Dine-in · T7', { size: 19, weight: 700 })
    + text(731, 392, 'On the menu and Review order', caption)

  const pins = pin(62, 107, 'camera') + pin(366, 107, 'ask')
    + pin(493, 125, 'rate-limit') + pin(493, 175, 'shape') + pin(493, 225, 'hash')
    + pin(764, 107, 'lookup') + pin(493, 275, 'decide') + pin(316, 263, 'result')
    + pin(384, 374, 'remember') + pin(704, 374, 'dine-in')

  return `${scan}${worker}${data}${requests}${outcome}${pins}`
}

const stepHeading = { size: 13, weight: 700 }
const stepCaption = { size: 10.5, fill: C.ink2 }
const stepCode = { size: 11, mono: true }
const center = { anchor: 'middle' } as const
const end = { anchor: 'end' } as const

function stepPhone(x: number, screen: string) {
  return `<g transform="translate(${x} 12)">
    <rect width="84" height="126" rx="12" fill="${C.bg}" stroke="${C.ink2}" stroke-width="1.5"/>
    <rect x="7" y="16" width="70" height="94" rx="6" fill="${C.soft}"/>
    <path d="M36 8h12M34 118h16" stroke="${C.ink2}" stroke-width="1.5" stroke-linecap="round"/>
    ${screen}</g>`
}

function stepFooter(label: string, fill: string = C.bg) {
  return box(12, 108, 336, 30, fill) + text(180, 127, label, { ...stepHeading, ...center })
}

function drawLookup() {
  const fields = ['Hash · status', 'Name · status', 'Slug · status']
  const tables = DATABASE_TABLES.map((name, index) => {
    const x = 12 + index * 117
    return box(x, 38, 102, 48, index === 0 ? C.amberBg : C.bg)
      + text(x + 51, 57, name, { ...stepCode, ...center })
      + text(x + 51, 74, fields[index]!, { ...stepCaption, ...center })
  }).join('')

  return text(12, 25, 'Find the table by hash', stepHeading)
    + text(348, 25, 'One D1 query', { ...stepCaption, ...end })
    + tables
    + `<path d="M63 86v13H297V86M180 86v13" fill="none" stroke="${C.ink2}" stroke-width="1.5"/>`
    + arrow(180, 99, 180, 110, C.blue)
    + box(54, 110, 252, 28, C.blueBg)
    + text(180, 128, 'One row · Table + branch + cafe', { ...stepHeading, ...center })
}

export const tableQrArt: FlowArt = {
  size: [1040, 440],
  label: 'A phone scans table T7\'s QR. The server checks the code and looks up its hash in D1. On success, the phone remembers the table in this tab and opens the menu for dine-in at T7.',
  scene,
  steps: {
    // Three inputs (amber: saved in D1; blue: only on the server) → signed into the code → the printed QR, and only its hash in D1.
    'code': () => box(12, 12, 104, 126)
      + text(64, 32, 'Inputs', { ...stepHeading, ...center })
      + [['Table id', C.amberBg], ['QR version', C.amberBg], ['Secret', C.blueBg]].map(([label, fill], index) => {
        const y = 42 + index * 30
        return box(24, y, 80, 24, fill) + text(64, y + 16, label!, { size: 11, weight: 700, ...center })
      }).join('')
      + arrow(118, 75, 134, 75, C.blue)
      + box(136, 12, 108, 126, C.blueBg)
      + text(190, 38, 'Signed', { ...stepHeading, ...center })
      + text(190, 55, 'with the secret', { ...stepCaption, ...center })
      + text(190, 92, 'Xk3fQ9aB…', { ...stepCode, ...center })
      + text(190, 110, '22 characters', { ...stepCaption, ...center })
      + arrow(246, 47, 256, 47, C.blue)
      + box(258, 12, 90, 70)
      + qr(283, 18, 40, SAMPLE_QR)
      + text(303, 74, 'Printed QR', { ...stepCaption, ...center })
      + arrow(246, 114, 256, 114, C.ink2)
      + box(258, 90, 90, 48, C.amberBg)
      + text(303, 109, 'D1 keeps', { ...stepCaption, ...center })
      + text(303, 126, 'only the hash', { ...stepCaption, ...center }),
    'link': () => box(12, 18, 216, 114)
      + text(24, 44, 'Rebuild the QR link', stepHeading)
      + text(24, 64, 'Table ID + QR version + secret', stepCaption)
      + box(24, 76, 192, 44, C.blueBg)
      + text(34, 94, 'angder.app/table/', stepCode)
      + text(34, 109, 'Xk3fQ9aB0c…', stepCode)
      + arrow(230, 75, 249, 75, C.blue)
      + box(252, 18, 96, 114)
      + qr(271, 30, 58, SAMPLE_QR)
      + text(300, 110, 'Print or download', { ...stepCaption, ...center }),
    // The sticker opens a page whose address holds the code; three rules keep the code from leaking.
    'camera': () => box(12, 44, 52, 62, C.amberBg)
      + qr(18, 50, 40, SAMPLE_QR)
      + text(38, 101, 'T7', { size: 10, weight: 700, ...center })
      + arrow(66, 75, 78, 75, C.blue)
      + stepPhone(80, `<rect x="9" y="22" width="66" height="15" rx="4" fill="${C.bg}" stroke="${C.amber}"/>`
      + text(42, 32.5, '/table/Xk3f…', { size: 7.5, mono: true, ...center })
      + text(42, 62, 'The code is', { ...stepCaption, size: 9, ...center })
      + text(42, 75, 'in the address', { ...stepCaption, size: 9, ...center }))
    + [
      { title: 'No copies', caption: 'caches keep nothing', icon: `<rect x="-6" y="-8" width="12" height="16" rx="2" fill="none" stroke="${C.ink2}" stroke-width="1.5"/>` },
      { title: 'Code stays here', caption: 'other sites see angder.app', icon: `<circle r="8" fill="none" stroke="${C.ink2}" stroke-width="1.5"/><path d="M-8 0h16M0-8c-4 4-4 12 0 16M0-8c4 4 4 12 0 16" fill="none" stroke="${C.ink2}" stroke-width="1.2"/>` },
      { title: 'No added scripts', caption: 'sent exactly as written', icon: text(0, 4, '</>', { size: 10, mono: true, fill: C.ink2, anchor: 'middle' }) },
    ].map(({ title, caption, icon }, index) => {
      const y = 12 + index * 44
      const slash = index === 1 ? '' : `<path d="M-9 9L9-9" stroke="${C.red}" stroke-width="2" stroke-linecap="round"/>`
      return box(172, y, 176, 38, index === 1 ? C.blueBg : C.bg)
        + `<g transform="translate(188 ${y + 19})">${icon}${slash}</g>`
        + text(204, y + 16, title, stepHeading)
        + text(204, y + 31, caption, stepCaption)
    }).join(''),
    'ask': () => {
      const screen = text(42, 59, 'Opening', { ...stepHeading, ...center })
        + text(42, 77, 'your table…', { ...stepCaption, ...center })

      return stepPhone(12, screen)
        + arrow(103, 75, 138, 75, C.blue)
        + box(144, 22, 204, 106)
        + text(156, 49, 'Asks the server', stepHeading)
        + box(156, 59, 180, 26, C.blueBg)
        + text(166, 76, '“Which table is Xk3f…?”', { ...stepHeading, size: 11.5 })
        + text(156, 107, 'No sign-in needed', stepCaption)
    },
    'rate-limit': () => box(12, 12, 336, 82)
      + text(24, 36, 'Requests per minute', stepHeading)
      + text(336, 36, 'One internet address', { ...stepCaption, ...end })
      + `<rect x="24" y="49" width="312" height="12" rx="6" fill="${C.redBg}"/><path d="M30 49h236v12H30a6 6 0 1 1 0-12Z" fill="${C.blue}"/><path d="M266 44v22" stroke="${C.ink}" stroke-width="1.5"/>`
      + text(24, 79, '0', stepCaption)
      + text(266, 79, '600', { ...stepCaption, ...center })
      + box(12, 108, 162, 30, C.blueBg)
      + text(93, 127, 'Up to 600 allowed', { ...stepHeading, ...center })
      + box(186, 108, 162, 30, C.redBg)
      + text(267, 127, 'Over 600 · 429', { ...stepHeading, ...center }),
    'shape': () => box(12, 12, 336, 80)
      + text(24, 35, 'Exactly 22 characters', stepHeading)
      + text(336, 35, 'A–Z  a–z  0–9  -  _', { ...stepCode, ...end })
      + Array.from('Xk3fQ9aB0cD1eF2gH3iJ4k', (character, index) => {
        const x = 24 + index * 14.2
        return `<rect x="${x}" y="48" width="12" height="25" rx="3" fill="${C.blueBg}"/>`
          + text(x + 6, 64, character, { ...stepCode, ...center })
      }).join('')
      + stepFooter('Invalid code · 404 without a database read', C.redBg),
    'hash': () => box(12, 24, 102, 64)
      + text(63, 49, 'Code', { ...stepHeading, ...center })
      + text(63, 70, 'Xk3fQ9aB…', { ...stepCode, ...center })
      + arrow(116, 56, 127, 56, C.blue)
      + box(129, 24, 102, 64, C.blueBg)
      + text(180, 49, 'Hash it', { ...stepHeading, ...center })
      + text(180, 70, 'can’t be undone', { ...stepCaption, ...center })
      + arrow(233, 56, 244, 56, C.blue)
      + box(246, 24, 102, 64, C.amberBg)
      + text(297, 49, 'Hash', { ...stepHeading, ...center })
      + text(297, 70, 'a20657d1…', { ...stepCode, ...center })
      + stepFooter('Same code, same hash · used to search D1'),
    'lookup': drawLookup,
    'decide': () => box(12, 12, 158, 126)
      + text(24, 36, 'Table lookup checks', stepHeading)
      + ['Hash found', 'Table active', 'Branch active', 'Cafe active'].map((label, index) => {
        const y = 57 + index * 20
        return text(24, y, '✓', { ...stepHeading, fill: C.green }) + text(42, y, label, stepHeading)
      }).join('')
      + arrow(174, 74, 202, 43, C.green)
      + arrow(174, 76, 202, 107, C.red)
      + box(206, 16, 142, 54)
      + text(218, 39, '200 · Found', stepHeading)
      + text(218, 56, 'All checks pass', stepCaption)
      + box(206, 80, 142, 54, C.redBg)
      + text(218, 103, '404 · Not found', stepHeading)
      + text(218, 120, 'Any check fails', stepCaption),
    'result': () => [
      { status: '200', title: 'Menu opens', detail: 'Dine-in · T7', action: '', fill: C.blueBg },
      { status: '404', title: 'QR code', detail: 'doesn’t work', action: 'Ask staff', fill: C.redBg },
      { status: 'Other failure', title: 'Could not open', detail: 'your table', action: 'Retry', fill: C.amberBg },
    ].map(({ status, title, detail, action, fill }, index) => {
      const x = 12 + index * 117
      return box(x, 16, 102, 118)
        + box(x + 8, 24, 86, 24, fill)
        + text(x + 51, 40, status, { size: 11, weight: 700, ...center })
        + text(x + 51, 69, title, { size: 11.5, weight: 700, ...center })
        + text(x + 51, 85, detail, { ...stepCaption, ...center })
        + (action ? text(x + 51, 114, action, { size: 11, weight: 700, ...center }) : '')
    }).join(''),
    'remember': () => box(12, 12, 216, 126)
      + box(24, 23, 82, 22, C.blueBg)
      + text(65, 38, 'This tab', { ...stepHeading, ...center })
      + text(24, 65, 'Saved in this tab', stepCaption)
      + `<path d="M24 74h192" stroke="${C.line}"/>`
      + text(24, 93, 'Branch', { ...stepHeading, size: 11.5 })
      + text(122, 93, 'Table', { ...stepHeading, size: 11.5 })
      + text(24, 109, 'Name: T7', { ...stepHeading, size: 11.5 })
      + text(122, 109, 'Code', { ...stepHeading, size: 11.5 })
      + text(24, 126, 'Gone when the tab closes', stepCaption)
      + box(242, 12, 106, 126)
      + text(295, 38, 'New tab', { ...stepHeading, ...center })
      + text(295, 69, 'No table saved', { ...stepCaption, ...center })
      + box(254, 83, 82, 28, C.soft)
      + text(295, 101, 'Pickup', { ...stepHeading, ...center }),
    'dine-in': () => {
      const screen = text(42, 35, 'Menu', { ...stepCaption, ...center })
        + `<rect x="12" y="46" width="60" height="21" rx="5" fill="${C.amberBg}"/><path d="M18 80h48m-48 9h36m-36 9h42" stroke="${C.line}" stroke-width="2" stroke-linecap="round"/>`
        + text(42, 60, 'Dine-in · T7', { size: 9.5, weight: 700, ...center })

      return stepPhone(12, screen)
        + box(114, 12, 234, 56, C.blueBg)
        + text(126, 36, 'Same branch · Dine-in', stepHeading)
        + text(126, 54, 'Menu and Review order show T7', stepCaption)
        + box(114, 80, 234, 58)
        + text(126, 105, 'Pickup', stepHeading)
        + text(126, 123, 'Another branch or Switch to pickup', stepCaption)
    },
    'checkout': () => box(12, 43, 92, 64)
      + text(58, 67, 'Place order', { ...stepHeading, ...center })
      + text(58, 87, 'sends the code', { ...stepCaption, ...center })
      + arrow(106, 75, 122, 75, C.blue)
      + box(124, 43, 104, 64, C.blueBg)
      + text(176, 67, 'Checks again', { size: 11.5, weight: 700, ...center })
      + text(176, 87, 'this cafe, branch', { ...stepCaption, ...center })
      + arrow(230, 73, 248, 43, C.green)
      + arrow(230, 77, 248, 107, C.red)
      + box(250, 16, 98, 54)
      + text(299, 39, 'Code works', { ...stepHeading, ...center })
      + text(299, 56, 'Order goes on', { ...stepCaption, ...center })
      + box(250, 80, 98, 54, C.redBg)
      + text(299, 103, '409', { ...stepHeading, ...center })
      + text(299, 120, 'Order refused', { ...stepCaption, ...center }),
    'new-qr': () => box(12, 12, 92, 126)
      + qr(33, 24, 50, SAMPLE_QR, true)
      + text(58, 98, 'Printed QR', { size: 11.5, weight: 700, ...center })
      + text(58, 116, 'Retired · 404', { ...stepCaption, ...center })
      + arrow(106, 65, 124, 65, C.blue)
      + box(126, 34, 108, 76, C.blueBg)
      + text(180, 56, 'New QR', { ...stepHeading, ...center })
      + text(180, 75, 'Version 1 → 2', { ...stepCaption, ...center })
      + text(180, 93, 'Save new hash', { ...stepCaption, ...center })
      + arrow(236, 65, 254, 65, C.blue)
      + box(256, 12, 92, 126)
      + qr(277, 24, 50, REPLACEMENT_QR)
      + text(302, 98, 'Replacement', { size: 11.5, weight: 700, ...center })
      + text(302, 116, 'Ready to print', { ...stepCaption, ...center }),
  },
  figures: {
    code: {
      title: 'How T7\'s code is made',
      label: 'Three inputs go into the server\'s signing: the table id and the QR version, both saved in D1, and the secret, which is only on the server. Out comes T7\'s 22-character code. The code is printed on the table as a QR; D1 keeps only its hash. Below, the server has the secret and gets the code; anyone else knows the id and version but has no secret, so gets no code.',
      size: [1040, 416],
      draw: drawCodeRecipe,
    },
  },
}

/** A key: a ring and a blade with two teeth, `r` being the ring's radius. */
function key(cx: number, cy: number, color: string, r: number) {
  const width = r * 0.4
  return `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${color}" stroke-width="${width}"/>`
    + `<path d="M${cx + r} ${cy}h${r * 2.2}m${-r * 0.8} 0v${r * 0.8}m${-r * 0.6} ${-r * 0.8}v${r * 0.6}" fill="none" stroke="${color}" stroke-width="${width}" stroke-linecap="round"/>`
}

/**
 * Step 1 as a picture (the page's "The table gets its code"): three inputs go into the signing machine,
 * out comes the code, printed on the table while D1 keeps only its hash. Below: why the secret matters.
 */
function drawCodeRecipe() {
  const heading = { size: 20, weight: 700 }
  const caption = { size: 16, fill: C.ink2 }
  const middle = { anchor: 'middle' } as const

  // The inputs: two saved in D1 (amber), one only on the server (blue).
  const inputs = box(24, 24, 230, 66, C.amberBg, C.amber)
    + text(62, 40, 'T7', { size: 13, weight: 700, ...middle })
    + `<rect x="38" y="46" width="48" height="8" rx="3" fill="${C.wood}"/><path d="M44 54v22M80 54v22" stroke="${C.wood}" stroke-width="5" stroke-linecap="round"/>`
    + text(104, 52, 'Table id', heading)
    + text(104, 76, 'saved in D1', caption)
    + box(24, 100, 230, 66, C.amberBg, C.amber)
    + `<circle cx="62" cy="133" r="20" fill="${C.bg}" stroke="${C.amber}" stroke-width="2"/>`
    + text(62, 139, 'v1', { size: 16, weight: 700, ...middle })
    + text(104, 128, 'QR version', heading)
    + text(104, 152, 'New QR → v2', caption)
    + box(24, 176, 230, 66, C.blueBg, C.blue)
    + key(50, 209, C.blue, 11)
    + text(104, 204, 'Secret', heading)
    + text(104, 228, 'only on the server', caption)

  // The signing machine mixes all three.
  const machine = arrow(256, 57, 328, 110, C.amber)
    + arrow(256, 133, 328, 133, C.amber)
    + arrow(256, 209, 328, 158, C.blue)
    + `<rect x="330" y="50" width="160" height="166" rx="16" fill="${C.blueBg}" stroke="${C.blue}" stroke-width="2"/>`
    + text(410, 104, 'Sign', { size: 26, weight: 700, ...middle })
    + text(410, 128, 'mixes all three', { ...caption, ...middle })
    + [[392, 172, 18], [432, 180, 12]].map(([cx, cy, r]) =>
      `<circle cx="${cx}" cy="${cy}" r="${r}" fill="none" stroke="${C.blue}" stroke-width="6" stroke-dasharray="4 4"/><circle cx="${cx}" cy="${cy}" r="4" fill="${C.blue}"/>`).join('')

  // Out comes the code.
  const result = arrow(492, 135, 530, 135, C.blue)
    + box(532, 100, 236, 70, C.bg, C.ink)
    + text(544, 126, 'T7\'s code', heading)
    + text(544, 155, 'Xk3fQ9aB0cD1eF2gH3iJ4k', { size: 16, mono: true })

  // Where it ends up: printed on the table; D1 keeps only the hash.
  const outputs = arrow(770, 124, 798, 80, C.ink2)
    + box(800, 16, 224, 116)
    + `<rect x="828" y="30" width="52" height="52" rx="4" fill="${C.bg}" stroke="${C.ink2}" stroke-width="1.5"/>`
    + qr(832, 34, 44, SAMPLE_QR)
    + `<rect x="814" y="86" width="80" height="8" rx="3" fill="${C.wood}"/><path d="M824 94v24M884 94v24" stroke="${C.wood}" stroke-width="5" stroke-linecap="round"/>`
    + text(906, 68, 'Printed QR', { ...heading, size: 18 })
    + text(906, 92, 'on table T7', caption)
    + arrow(770, 146, 798, 196, C.ink2)
    + text(776, 196, 'hash', { size: 14, fill: C.ink2, anchor: 'end' })
    + box(800, 146, 224, 110)
    + database(814, 158, 64, 86)
    + text(846, 214, '#', { size: 26, weight: 700, fill: C.amber, ...middle })
    + text(894, 186, 'D1 keeps', { ...heading, size: 18 })
    + text(894, 208, 'only the hash', { ...heading, size: 18 })
    + text(894, 236, 'never the code', caption)

  // Why the secret matters: the same inputs, with and without it.
  function attempt(x: number, hasSecret: boolean) {
    const tone = hasSecret ? C.green : C.red
    const chip = (left: number, width: number, fill: string, stroke: string, dashed = false) =>
      `<rect x="${x + left}" y="322" width="${width}" height="34" rx="8" fill="${fill}" stroke="${stroke}" stroke-width="1.5"${dashed ? ' stroke-dasharray="5 4"' : ''}/>`
    const secret = hasSecret
      ? chip(172, 52, C.blueBg, C.blue) + key(x + 186, 339, C.blue, 6)
      : chip(172, 52, C.bg, C.red, true) + key(x + 186, 339, C.muted, 6)
        + `<path d="M${x + 180} 328l40 22" stroke="${C.red}" stroke-width="3" stroke-linecap="round"/>`

    return box(x, 278, 488, 120, hasSecret ? C.bg : C.redBg, tone)
      + text(x + 16, 306, hasSecret ? 'The server' : 'Anyone else', { ...heading, fill: hasSecret ? C.ink : C.red })
      + chip(16, 92, C.amberBg, C.amber) + text(x + 62, 345, 'Table id', { size: 16, weight: 700, ...middle })
      + chip(116, 48, C.amberBg, C.amber) + text(x + 140, 345, 'v1', { size: 16, weight: 700, ...middle })
      + secret
      + arrow(x + 232, 339, x + 262, 339, C.ink2)
      + chip(264, 70, C.blueBg, C.blue) + text(x + 299, 345, 'Sign', { size: 16, weight: 700, ...middle })
      + arrow(x + 336, 339, x + 366, 339, tone)
      + chip(368, 110, C.bg, tone)
      + (hasSecret
        ? text(x + 423, 345, 'Xk3fQ9aB…', { size: 15, mono: true, ...middle })
        : text(x + 423, 345, '✗ No code', { size: 16, weight: 700, fill: C.red, ...middle }))
      + text(x + 16, 386, hasSecret ? 'Has the secret, so it can make the code.' : 'Knows the id and version, but no secret.', caption)
  }

  return inputs + machine + result + outputs + attempt(24, true) + attempt(528, false)
}
