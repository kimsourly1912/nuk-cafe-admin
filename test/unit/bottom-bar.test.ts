import { afterEach, describe, expect, it, vi } from 'vitest'
import { isTextEntry, setBottomRoom } from '../../app/utils/bottom-bar'
import type { FocusTarget } from '../../app/utils/bottom-bar'

function element(tagName: string, attributes: Record<string, string> = {}, isContentEditable = false): FocusTarget {
  return { tagName, isContentEditable, getAttribute: name => attributes[name] ?? null }
}

describe('isTextEntry', () => {
  it('counts fields that open an on-screen keyboard', () => {
    expect(isTextEntry(element('INPUT'))).toBe(true)
    expect(isTextEntry(element('INPUT', { type: 'search' }))).toBe(true)
    expect(isTextEntry(element('INPUT', { type: 'Email' }))).toBe(true)
    expect(isTextEntry(element('INPUT', { type: 'number' }))).toBe(true)
    expect(isTextEntry(element('TEXTAREA'))).toBe(true)
    expect(isTextEntry(element('DIV', {}, true))).toBe(true)
    // A time or date segment takes digits
    expect(isTextEntry(element('DIV', { role: 'spinbutton' }))).toBe(true)
  })

  it('ignores controls without a keyboard', () => {
    expect(isTextEntry(element('INPUT', { type: 'checkbox' }))).toBe(false)
    expect(isTextEntry(element('INPUT', { type: 'radio' }))).toBe(false)
    expect(isTextEntry(element('INPUT', { type: 'file' }))).toBe(false)
    expect(isTextEntry(element('BUTTON'))).toBe(false)
    expect(isTextEntry(element('A'))).toBe(false)
    expect(isTextEntry(element('BODY'))).toBe(false)
    expect(isTextEntry(null)).toBe(false)
  })
})

describe('setBottomRoom (D341)', () => {
  afterEach(() => vi.unstubAllGlobals())

  it('adds the bars up in any order, and gives the container its own padding back with the last one', () => {
    const style = { paddingBottom: '', scrollPaddingBottom: '' }
    const container = { style } as HTMLElement
    vi.stubGlobal('getComputedStyle', () => ({ paddingBottom: '16px' }))

    setBottomRoom(container, 'first', 56)
    expect(style).toEqual({ paddingBottom: 'calc(16px + 56px)', scrollPaddingBottom: 'calc(var(--bottom-nav, 0px) + 56px)' })
    setBottomRoom(container, 'second', 72)
    expect(style.scrollPaddingBottom).toBe('calc(var(--bottom-nav, 0px) + 128px)')
    setBottomRoom(container, 'first', null)
    expect(style).toEqual({ paddingBottom: 'calc(16px + 72px)', scrollPaddingBottom: 'calc(var(--bottom-nav, 0px) + 72px)' })
    setBottomRoom(container, 'second', null)
    expect(style).toEqual({ paddingBottom: '', scrollPaddingBottom: '' })
    // Already gone: nothing to give back.
    setBottomRoom(container, 'second', null)
    expect(style.paddingBottom).toBe('')
  })

  it('keeps the page\'s own room a variable, so it follows the navigation as it comes and goes (D347)', () => {
    const style = { paddingBottom: '', scrollPaddingBottom: '' }
    // Coming from a page without the navigation, its room isn't there yet.
    vi.stubGlobal('getComputedStyle', () => ({ paddingBottom: '0px' }))
    setBottomRoom({ tagName: 'HTML', style } as HTMLElement, 'order', 77)
    expect(style.paddingBottom).toBe('calc(var(--bottom-nav, 0px) + 77px)')
  })
})
