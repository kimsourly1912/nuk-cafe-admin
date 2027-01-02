/** Choosing the tables to print (D347): grouped by area, and the choice said in a few words. */
interface PrintableTable {
  id: string
  label: string
  area: string | null
}

export interface TableArea<T> {
  key: string
  /** `null`: no table of the branch has an area, so the group needs no title. */
  title: string | null
  tables: T[]
}

/** The areas in the list's order; the tables without one come last, as "Other tables". */
export function groupByArea<T extends PrintableTable>(tables: readonly T[]): TableArea<T>[] {
  const areas = Map.groupBy(tables.filter(table => table.area), table => table.area!)
  const others = tables.filter(table => !table.area)
  const groups: TableArea<T>[] = [...areas].map(([area, list]) => ({ key: `area:${area}`, title: area, tables: list }))
  if (others.length) groups.push({ key: 'others', title: areas.size ? 'Other tables' : null, tables: others })
  return groups
}

/** "All tables", "T01, T02 and 4 more", or "None chosen". */
export function chosenTablesText(chosen: readonly PrintableTable[], total: number): string {
  if (!chosen.length) return 'None chosen'
  if (chosen.length === total) return 'All tables'
  const names = chosen.slice(0, 2).map(table => table.label).join(', ')
  return chosen.length > 2 ? `${names} and ${chosen.length - 2} more` : names
}
