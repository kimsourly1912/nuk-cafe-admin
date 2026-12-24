/** Letters a file name keeps of a name: three bytes each in Khmer, and a name holds 255 bytes. */
const NAME_MAX = 60

/**
 * The part of a download's file name made from what someone called a thing: "Zeta Kiosk!" →
 * `zeta-kiosk`, "តុ ១" → `តុ-១`. Letters, their vowel signs and digits of any script are kept (Latin
 * accents dropped); anything else becomes `-`, so no path, quote or line break gets through.
 */
export function fileNamePart(name: string, fallback: string): string {
  const kept = name.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036F\p{Cf}]/gu, '').normalize('NFC').replace(/[^\p{L}\p{M}\p{N}]+/gu, '-').replace(/^-/, '')
  // Cut, a name never ends in `-` or in the Khmer sign that stacks the next letter (U+17D2).
  return [...kept].slice(0, NAME_MAX).join('').replace(/(?:-|\u17D2)+$/, '') || fallback
}
