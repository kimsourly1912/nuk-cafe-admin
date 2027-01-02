import type { MenuDesignContent, MenuThing, TextThing } from '#shared/contracts/menu-designs'

const placed = { x: 10, y: 10, w: 40, turn: 0, opacity: 1, locked: false }

export const textThing = (change: Partial<TextThing> = {}): TextThing => ({
  ...placed, id: 't1', type: 'text', text: 'Hello', fontSize: 4, font: 'serif', color: '1', align: 'left', bold: false, ...change,
})

export const menuThing = (change: Partial<MenuThing> & Pick<MenuThing, 'categoryId' | 'itemIds'>): MenuThing => ({
  ...placed, id: 'm1', type: 'menu', bestItemIds: [], layout: 'list', columns: 1, fontSize: 1.6, titleFont: 'serif', itemFont: 'plain',
  titleColor: '1', nameColor: '#1c1917', priceColor: '1', showTitle: true, showPhotos: true, showSizes: true, showDots: true, ...change,
})

export const designOf = (things: MenuDesignContent['things'] = [], change: Partial<MenuDesignContent> = {}): MenuDesignContent => ({
  size: 'a4', palette: 'coffee', background: '#fbf6ec', template: 'classic', untouched: false, things, ...change,
})
