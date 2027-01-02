import { describe, expect, it } from 'vitest'
import type { PublicMenu, PublicMenuItem } from '#shared/contracts/public-menu'
import { itemPhotos } from '../utils/photos'

const item = (id: string, imageUrl: string | null): PublicMenuItem => ({
  id, name: id, description: '', imageUrl, image: null, optionSets: [], variations: [], soldOut: false, modifierGroups: [], promotion: null,
})
const category = (id: string, items: PublicMenuItem[], categories: PublicMenu['categories'] = []) => ({ id, name: id, description: '', items, categories })

describe('an order\'s photos, from the menu (D344)', () => {
  const menu = { categories: [
    category('coffee', [], [category('iced', [item('latte', '/latte.webp')])]),
    category('food', [item('bread', '/bread.webp'), item('soup', null)]),
  ] } as unknown as PublicMenu

  it('finds an item by its id, in a category or a sub-category', () => {
    const photos = itemPhotos(menu)
    expect(photos.get('bread')?.imageUrl).toBe('/bread.webp')
    expect(photos.get('latte')?.imageUrl).toBe('/latte.webp')
  })

  it('has nothing for an item without a photo, one that left the menu, or before the menu loads', () => {
    expect(itemPhotos(menu).has('soup')).toBe(false)
    expect(itemPhotos(menu).has('gone')).toBe(false)
    expect(itemPhotos(undefined).size).toBe(0)
  })
})
