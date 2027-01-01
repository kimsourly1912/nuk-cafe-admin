/** What nobody sees: spaces, control and format characters (Khmer keyboards add U+200B between words). */
const INVISIBLE = /[\s\p{Cc}\p{Default_Ignorable_Code_Point}\u2800]/u
/** Invisible alone, but at the end of an emoji they decide how it looks (a red heart, a flag): never trimmed. */
const EMOJI_ENDING = /[\uFE00-\uFE0F\u{E0000}-\u{E0FFF}]/u

/**
 * A name without invisible characters at its ends; empty when it holds nothing visible. Those inside
 * stay: joiners (U+200C, U+200D) are part of emoji and of some Khmer text. Linear, unlike a
 * `[…]+$` pattern, because it runs before a contract's length limit.
 */
export function trimInvisible(text: string): string {
  const characters = [...text]
  if (!characters.some(character => !INVISIBLE.test(character))) return ''
  const isKept = (character: string) => !INVISIBLE.test(character) || EMOJI_ENDING.test(character)
  return characters.slice(characters.findIndex(isKept), characters.findLastIndex(isKept) + 1).join('')
}

/** The zero-width space and the byte order mark, which a search ignores. The server's SQL does the same (`containsText`). */
export const withoutZeroWidthSpaces = (text: string) => text.replace(/[\u200B\uFEFF]/g, '')

/** Khmer digits (០ to ៩) as 0 to 9. */
export const latinDigits = (text: string) => text.replace(/[\u17E0-\u17E9]/g, digit => String(digit.charCodeAt(0) - 0x17E0))
