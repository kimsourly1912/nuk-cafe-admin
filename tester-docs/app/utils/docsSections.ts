import type { ContentNavigationItem } from '@nuxt/content'

/**
 * The docs' sections (D301): the header tabs and the left column's tree. Each numbered folder of
 * `tester-docs/content/` is a section; the pages at the root (Overview, Demo script, Testing) form
 * the first one, **Start**. The left column shows only the current section, so no tree is more than
 * one level of headings deep (Screens: Accounts, Customer site…).
 */

export interface DocsSection {
  title: string
  icon: string
  /** The folder's address; `/docs` for Start, which matches no other section. */
  path: string
  /** The first page in the section: a folder has no page of its own to open. */
  to: string
  children: ContentNavigationItem[]
}

const DOCS_ROOT = '/docs'

/** The tree below `/docs`: the collection's root is the Overview page, its folders the sections. */
export function docsTree(navigation: ContentNavigationItem[] | null | undefined): ContentNavigationItem[] {
  return navigation?.find(item => item.path === DOCS_ROOT)?.children ?? navigation ?? []
}

/** The first page in a tree, depth first: where a section's tab leads. */
export function firstDocsPage(items: ContentNavigationItem[]): string | undefined {
  for (const item of items) {
    if (!item.children?.length) return item.path
    const nested = firstDocsPage(item.children)
    if (nested) return nested
  }
  return undefined
}

export function docsSections(tree: ContentNavigationItem[]): DocsSection[] {
  const pages = tree.filter(item => !item.children?.length)
  const folders = tree.filter(item => item.children?.length)

  const start: DocsSection = { title: 'Start', icon: 'i-lucide-house', path: DOCS_ROOT, to: DOCS_ROOT, children: pages }
  const rest = folders.map(folder => ({
    title: folder.title,
    icon: typeof folder.icon === 'string' ? folder.icon : 'i-lucide-folder',
    path: folder.path,
    to: firstDocsPage(folder.children ?? []) ?? folder.path,
    children: folder.children ?? [],
  }))
  return pages.length ? [start, ...rest] : rest
}

/** The section a page belongs to: its folder, or Start for a page at the root. */
export function currentDocsSection(sections: DocsSection[], path: string): DocsSection | undefined {
  const inFolder = sections.find(section => section.path !== DOCS_ROOT && (path === section.path || path.startsWith(`${section.path}/`)))
  return inFolder ?? sections.find(section => section.path === DOCS_ROOT)
}
