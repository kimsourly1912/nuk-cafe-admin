import type { PublicMenu, PublicMenuCategory, PublicMenuItem } from '#shared/contracts/public-menu'

/**
 * Photos for the counter's orders (D344). An order's lines name their item but carry no photo, so it
 * comes from the branch's menu. An item that has none, or has left the menu, isn't in the list.
 */
export type ItemPhoto = Pick<PublicMenuItem, 'image' | 'imageUrl'>
export type ItemPhotos = ReadonlyMap<string, ItemPhoto>

export function itemPhotos(menu: PublicMenu | null | undefined): ItemPhotos {
  const photos = new Map<string, ItemPhoto>()
  const walk = (category: PublicMenuCategory) => {
    for (const { id, image, imageUrl } of category.items) {
      if (image || imageUrl) photos.set(id, { image, imageUrl })
    }
    category.categories.forEach(walk)
  }
  menu?.categories.forEach(walk)
  return photos
}
