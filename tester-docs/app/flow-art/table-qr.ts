import type { FlowArt } from './shapes'
import { arrow, box, C, database, phone, qr, server, text } from './shapes'

/**
 * Table QR's pictures (D304), for `tester-docs/content/3.screens/2.customer-site/2.table-qr.md`.
 * The step ids are the page's `flowMap.steps[].id`. The example code is made up.
 */

const DATABASE_TABLES = ['dining_tables', 'branches', 'organization']

function scene(pin: (x: number, y: number, stepId: string) => string) {
  const tableStand = `<rect x="30" y="196" width="230" height="12" rx="3" fill="${C.wood}"/><rect x="60" y="208" width="10" height="56" fill="${C.wood}"/><rect x="220" y="208" width="10" height="56" fill="${C.wood}"/>`
    + `<path d="M168 196l10-58h44l10 58z" fill="${C.bg}" stroke="${C.ink}" stroke-width="1.5"/>${qr(182, 146, 36)}${text(200, 192, 'T7', { size: 11, anchor: 'middle', fill: C.ink2 })}`
    + `${text(145, 288, 'Table T7', { size: 17, weight: 700, anchor: 'middle' })}${text(145, 310, 'its QR: angder.app/table/ + code', { size: 14, anchor: 'middle', fill: C.ink2 })}`
  const scanning = `<path d="M200 160L290 96M200 160L290 156" stroke="${C.amber}" stroke-width="2" stroke-dasharray="3 5"/>`
    + phone(282, 52, 92, 170, `<rect x="296" y="76" width="64" height="20" rx="4" fill="${C.amberBg}"/>${text(328, 90, 'Opening…', { size: 10, anchor: 'middle', fill: C.amber })}${qr(304, 104, 48)}<rect x="296" y="166" width="64" height="30" rx="5" fill="${C.soft}" stroke="${C.line}"/>${text(328, 185, 'Dine-in · T7', { size: 10, anchor: 'middle' })}`)
    + text(328, 246, 'Phone', { size: 17, weight: 700, anchor: 'middle' })
  const request = `${arrow(384, 110, 560, 110, C.ink)}${text(472, 98, 'GET /api/tables/code', { size: 14.5, anchor: 'middle', fill: C.ink2 })}`
    + `${arrow(560, 168, 384, 168, C.green, true)}${text(472, 190, '200: cafe, branch, table', { size: 14.5, anchor: 'middle', fill: C.green })}`
  const checks = `${server(570, 56, 190, 160)}${text(665, 246, 'Server (one Worker)', { size: 17, weight: 700, anchor: 'middle' })}`
    + `${text(640, 86, 'rate limit', { size: 13.5 })}${text(640, 131, '22 characters?', { size: 13.5 })}${text(640, 176, 'hash, look up', { size: 13.5 })}`
    + `<rect x="600" y="16" width="130" height="24" rx="12" fill="${C.redBg}" stroke="${C.red}"/>${text(665, 33, '✗ 429 or 404', { size: 13, anchor: 'middle', fill: C.red })}`
  const lookup = `${arrow(770, 120, 880, 120, C.ink)}${text(825, 108, 'find by hash', { size: 14.5, anchor: 'middle', fill: C.ink2 })}`
    + `${arrow(880, 156, 770, 156, C.ink2, true)}${text(825, 176, 'one row', { size: 14.5, anchor: 'middle', fill: C.ink2 })}`
    + database(890, 64, 150, 150)
    + DATABASE_TABLES.map((name, k) => `<rect x="905" y="${96 + k * 34}" width="120" height="24" rx="4" fill="${C.bg}" stroke="${C.amber}"/>${text(965, 112 + k * 34, name, { size: 12, mono: true, anchor: 'middle' })}`).join('')
    + text(965, 246, 'D1 (database)', { size: 17, weight: 700, anchor: 'middle' })
  const pins = pin(140, 150, 'camera') + pin(472, 70, 'ask') + pin(620, 82, 'rate-limit') + pin(620, 127, 'shape')
    + pin(620, 172, 'hash') + pin(825, 82, 'lookup') + pin(760, 28, 'decide') + pin(472, 210, 'result')
    + pin(262, 128, 'remember') + pin(262, 182, 'dine-in')
  return `<rect x="0" y="262" width="1100" height="68" fill="${C.muted}"/>${tableStand}${scanning}${request}${checks}${lookup}${pins}`
}

const failText = { fill: C.red }

export const tableQrArt: FlowArt = {
  size: [1100, 330],
  label: 'A phone scans table T7\'s QR and asks the server, which checks the code and looks its hash up in the database, then answers; the phone then shows the menu, dine-in at T7.',
  scene,
  steps: {
    'code': () => `${box(14, 34, 116, 40)}${text(24, 59, 'tableId:1', { mono: true })}`
      + `<path d="M150 44a10 10 0 1 1 0 .1M158 52l22 0M172 52v8M178 52v6" fill="none" stroke="${C.amber}" stroke-width="2.4" stroke-linecap="round"/>${text(140, 92, 'secret')}`
      + `${arrow(196, 54, 228, 54)}${box(232, 34, 120, 40, C.amberBg, C.amber)}${text(242, 59, 'HMAC → 22 chars')}`
      + `${arrow(293, 78, 293, 108)}${box(222, 112, 132, 30, C.amberBg, C.amber)}${text(234, 132, 'save only its hash')}${text(14, 132, 'code never stored', failText)}`,
    'link': () => `${box(14, 40, 150, 44, C.blueBg, C.blue)}${text(26, 59, 'secret + id + v1')}${text(26, 76, '= the same code')}`
      + `${arrow(170, 62, 206, 62)}${text(212, 50, 'angder.app/table/', { size: 11, mono: true, fill: C.ink2 })}${text(212, 66, 'Xk3fQ9aB0c…', { size: 12, mono: true })}${qr(250, 84, 50)}${text(14, 120, 'shown again any time')}`,
    'camera': () => `${qr(30, 40, 70)}<path d="M108 60L176 40M108 90L176 110" stroke="${C.amber}" stroke-width="2" stroke-dasharray="3 5"/>`
      + phone(178, 18, 70, 124, `<rect x="190" y="52" width="46" height="46" fill="none" stroke="${C.amber}" stroke-width="2" stroke-dasharray="6 4"/>`)
      + `${box(262, 46, 90, 54)}${text(272, 68, 'no-store')}${text(272, 88, 'no cafe')}`,
    'ask': () => `${phone(20, 22, 64, 116)}${arrow(96, 80, 250, 80, C.ink)}${text(102, 70, 'GET /api/tables/', { size: 11, mono: true })}${text(102, 100, 'Xk3fQ9aB0c…', { size: 11, mono: true, fill: C.ink2 })}${server(258, 34, 84, 92)}${text(102, 130, 'no session needed')}`,
    'rate-limit': () => `${box(20, 46, 240, 26)}<rect x="22" y="48" width="150" height="22" rx="5" fill="${C.blueBg}"/><rect x="236" y="48" width="22" height="22" rx="5" fill="${C.redBg}"/>`
      + `${text(26, 64, 'requests this minute')}${text(214, 96, '600', { weight: 700, fill: C.red })}${text(20, 120, 'over 600 from one address → 429')}${text(270, 64, '✗ 429', { size: 14, weight: 700, fill: C.red })}`,
    'shape': () => `${text(14, 30, '22 characters: A–Z a–z 0–9 - _')}${Array.from({ length: 22 }, (_, k) => box(14 + k * 15, 36, 12, 22, C.blueBg, C.blue)).join('')}`
      + `${Array.from({ length: 4 }, (_, k) => box(14 + k * 15, 86, 12, 22)).join('')}${text(16, 102, 'Xk3f', { size: 10, mono: true })}${text(84, 102, 'too short → 404, D1 never asked', failText)}`,
    'hash': () => `${box(14, 50, 120, 36)}${text(22, 73, 'Xk3fQ9aB…', { size: 12, mono: true })}<path d="M146 46h40l-14 22v18h-12v-18z" fill="${C.amberBg}" stroke="${C.amber}" stroke-width="1.5"/>`
      + `${text(144, 110, 'SHA-256')}${arrow(196, 68, 222, 68)}${box(228, 50, 124, 36, C.amberBg, C.amber)}${text(234, 73, '9c1e4b7a…(64)', { size: 11, mono: true })}${text(196, 34, 'can\'t be turned back', { size: 12, fill: C.ink2 })}`,
    'lookup': () => DATABASE_TABLES.map((name, k) => `${box(14 + k * 116, 30, 104, 56, C.amberBg, C.amber)}${text(20 + k * 116, 48, name, { size: 10.5, mono: true })}${text(20 + k * 116, 66, ['hash, status', 'name, status', 'slug, status'][k]!, { size: 10, mono: true, fill: C.ink2 })}`).join('')
      + `${arrow(118, 58, 130, 58)}${arrow(234, 58, 246, 58)}${box(70, 106, 230, 30)}${text(84, 126, 'one row: table + branch + cafe')}`,
    'decide': () => ['row found', 'table active', 'branch active', 'cafe active'].map((check, k) => text(20, 36 + k * 24, `✓ ${check}`, { fill: C.green })).join('')
      + `${arrow(150, 70, 200, 52)}${arrow(150, 76, 200, 104)}${box(206, 36, 140, 30, C.blueBg, C.blue)}${text(216, 56, 'all yes → 200')}${box(206, 90, 140, 30, C.redBg, C.red)}${text(216, 110, 'any no → 404', failText)}`,
    'result': () => ([['Menu', 'dine-in T7', C.green], ['QR doesn\'t', 'work', C.red], ['Could not', 'open', C.amber]] as const)
      .map(([title, line, color], k) => `${phone(20 + k * 112, 12, 84, 134)}${text(32 + k * 112, 70, title, { size: 12, weight: 700, fill: color })}${text(32 + k * 112, 88, line, { size: 11, fill: C.ink2 })}`).join(''),
    'remember': () => `<rect x="14" y="20" width="330" height="120" rx="8" fill="${C.bg}" stroke="${C.line}" stroke-width="1.5"/><rect x="14" y="20" width="110" height="24" rx="6" fill="${C.soft}" stroke="${C.line}"/>${text(26, 37, 'this tab only')}`
      + `${box(30, 58, 300, 66, C.soft)}${text(40, 78, 'nuk-cafe:table', { size: 11, mono: true, fill: C.amber })}${text(40, 96, '{ branchId, tableId,', { size: 11, mono: true })}${text(40, 112, '  label: "T7", token }', { size: 11, mono: true })}`,
    'dine-in': () => phone(30, 10, 92, 140, `<rect x="42" y="34" width="68" height="22" rx="11" fill="${C.amberBg}" stroke="${C.amber}"/>${text(76, 49, 'Dine-in · T7', { size: 10, weight: 700, anchor: 'middle', fill: C.amber })}<rect x="42" y="66" width="68" height="14" rx="3" fill="${C.soft}"/><rect x="42" y="86" width="68" height="14" rx="3" fill="${C.soft}"/><rect x="42" y="110" width="68" height="18" rx="4" fill="${C.bg}" stroke="${C.line}"/>${text(76, 123, 'Switch to pickup', { size: 8.5, anchor: 'middle' })}`)
      + `${text(140, 60, 'only at the table\'s own branch')}${text(140, 84, 'another branch → pickup')}`,
    'checkout': () => `${phone(14, 22, 64, 116)}${arrow(90, 62, 200, 62, C.ink)}${text(92, 50, 'place order', { size: 10.5, mono: true })}${text(92, 82, '+ tableToken', { size: 10.5, mono: true, fill: C.ink2 })}${server(206, 30, 70, 70)}`
      + `${arrow(282, 52, 320, 40, C.green)}${text(300, 34, '✓', { size: 14, weight: 700, fill: C.green })}${arrow(282, 80, 320, 100, C.red)}${text(290, 122, '✗ 409', { weight: 700, fill: C.red })}${text(94, 128, 'never quietly pickup')}`,
    'new-qr': () => `${qr(20, 40, 60, true)}${text(14, 124, 'printed QR: 404')}${arrow(96, 70, 136, 70)}${box(140, 50, 110, 40, C.amberBg, C.amber)}${text(150, 75, 'version 1 → 2')}${arrow(254, 70, 278, 70)}${qr(282, 40, 60)}${text(230, 124, 'new code + hash')}`,
  },
}
