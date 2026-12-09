import type { ContentNavigationItem } from '@nuxt/content'
import { describe, expect, it } from 'vitest'
import { currentDocsSection, docsSections, docsTree, firstDocsPage } from '../app/utils/docsSections'

/** A navigation like `queryCollectionNavigation('docs')` returns: root pages, folders, a nested folder. */
const navigation: ContentNavigationItem[] = [{
  title: 'Docs',
  path: '/docs',
  children: [
    { title: 'Overview', path: '/docs' },
    { title: 'Concepts', path: '/docs/concepts', icon: 'i-lucide-lightbulb', children: [
      { title: 'Cafes and branches', path: '/docs/concepts/cafes-and-branches' },
    ] },
    { title: 'Screens', path: '/docs/screens', icon: 'i-lucide-layout-grid', children: [
      { title: 'Accounts', path: '/docs/screens/accounts', children: [
        { title: 'Site home', path: '/docs/screens/accounts/site-home' },
      ] },
      { title: 'Admin', path: '/docs/screens/admin', children: [
        { title: 'Menu items', path: '/docs/screens/admin/menu-items' },
      ] },
    ] },
    { title: 'Testing', path: '/docs/testing' },
  ],
}]

describe('docs sections (D301)', () => {
  const sections = docsSections(docsTree(navigation))

  it('makes the root pages the Start section, then one section per folder', () => {
    expect(sections.map(section => [section.title, section.to])).toEqual([
      ['Start', '/docs'],
      ['Concepts', '/docs/concepts/cafes-and-branches'],
      ['Screens', '/docs/screens/accounts/site-home'],
    ])
    expect(sections[0]!.children.map(page => page.title)).toEqual(['Overview', 'Testing'])
  })

  it('finds the section of a page, a nested one included, and Start for root pages', () => {
    expect(currentDocsSection(sections, '/docs/screens/admin/menu-items')?.title).toBe('Screens')
    expect(currentDocsSection(sections, '/docs/concepts/cafes-and-branches')?.title).toBe('Concepts')
    expect(currentDocsSection(sections, '/docs/testing')?.title).toBe('Start')
    expect(currentDocsSection(sections, '/docs')?.title).toBe('Start')
    // A prefix of a folder name is not that folder.
    expect(currentDocsSection(sections, '/docs/concepts-old')?.title).toBe('Start')
  })

  it('opens a folder at its first page, depth first', () => {
    expect(firstDocsPage([{ title: 'Empty', path: '/docs/empty', children: [] }])).toBe('/docs/empty')
    expect(firstDocsPage([])).toBeUndefined()
  })
})
