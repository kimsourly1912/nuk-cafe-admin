import { isContractProcedure } from '@orpc/contract'
import type { AnyContractRouter } from '@orpc/contract'
import { describe, expect, it } from 'vitest'
import { apiContract } from '#shared/contracts/api'

// Every list and text a request may carry has a maximum (docs/server/architecture.md → Validation).
// This proves a maximum exists, not that it is the right number: that stays a review question.

/** The parts of a Valibot schema or pipe action this walk reads. */
interface Part {
  kind: string
  type: string
  message?: unknown
  pipe?: Part[]
  requirement?: unknown
  entries?: Record<string, Part>
  item?: Part
  items?: Part[]
  rest?: Part
  options?: (Part | string)[]
  wrapped?: Part
  key?: Part
  value?: Part
  getter?: (input: unknown) => Part
}

interface Leaf { name: string, kind: 'list' | 'text', bounded: boolean }

/** Schemas the walk knows to hold no list or text of their own. An unknown type fails the test. */
const PLAIN = ['number', 'boolean', 'picklist', 'literal', 'null', 'undefined']
/** Formats whose own pattern ends: no text of any length passes. */
const FORMATS = ['uuid', 'iso_date', 'iso_timestamp']

/** Checks written by hand (`v.custom`), by their message: the walk can't read a limit from the code. */
const HANDWRITTEN: Record<string, string> = {
  'A colour is written #rrggbb': 'isFinishColor matches exactly # and six hex digits',
}

/** Whether a pattern accepts only texts up to some length: anchored, with no `*`, `+` or `{n,}`. */
function endsSomewhere(pattern: RegExp): boolean {
  const bare = pattern.source.replace(/\\./g, 'x').replace(/\[[^\]]*\]/g, 'x')
  return bare.startsWith('^') && bare.endsWith('$') && !/[*+|]|\{\d+,\}/.test(bare)
}

/** What a value must also pass: the schema's own actions, and those of a schema later in its pipe. */
function checksOf(schema: Part): Part[] {
  if (schema.pipe) return schema.pipe.flatMap(part => part === schema || part.kind !== 'schema' ? [part] : checksOf(part))
  if (schema.wrapped) return checksOf(schema.wrapped)
  return [schema]
}

const limitsText = (check: Part) => check.type === 'max_length' || check.type === 'max_value' || check.type === 'picklist' || FORMATS.includes(check.type)
  || (check.type === 'regex' && endsSomewhere(check.requirement as RegExp))

/** Every list and text inside a schema, by its field path. `outer`: checks a wrapper adds to it. */
function leaves(schema: Part, name: string, outer: Part[] = [], within: Part[] = []): Leaf[] {
  if (within.includes(schema)) return []
  const inside = [...within, schema]
  const checks = [...checksOf(schema), ...outer]
  const at = (part: Part, path = name, added: Part[] = []) => leaves(part, path, added, inside)
  // `v.pipe` copies its first schema onto itself, so only the later ones are still to visit. The
  // first may be a pipe too: its actions are already in `checks`.
  const later = (schema.pipe ?? []).slice(1).filter(part => part.kind === 'schema').flatMap(part => at(part, name, outer))
  const fields = Object.entries(schema.entries ?? {}).flatMap(([key, part]) => at(part, `${name}.${key}`))

  switch (schema.type) {
    case 'object':
    case 'strict_object':
      return [...fields, ...later]
    case 'array':
      return [{ name, kind: 'list', bounded: checks.some(check => check.type === 'max_length') }, ...at(schema.item!, `${name}[]`), ...later]
    case 'tuple':
    case 'strict_tuple':
      return [...schema.items!.flatMap((part, index) => at(part, `${name}[${index}]`)), ...later]
    // An object with free keys is a list of pairs: only a listed reason can say what bounds it.
    case 'record':
      return [{ name, kind: 'list', bounded: false }, ...at(schema.key!, `${name}{key}`), ...at(schema.value!, `${name}{value}`), ...later]
    case 'union':
    case 'variant':
      return [...schema.options!.flatMap(part => typeof part === 'string' ? [] : at(part, name, checks)), ...later]
    case 'optional':
    case 'nullable':
    case 'nullish':
      return [...at(schema.wrapped!, name, checks), ...later]
    case 'lazy':
      return [...at(schema.getter!(undefined), name, checks), ...later]
    case 'string':
      return [{ name, kind: 'text', bounded: checks.some(limitsText) }, ...later]
    // `unknown` is converted, then checked by the schema after it in the pipe; alone it takes anything.
    case 'unknown':
      return later.length ? later : [{ name, kind: 'list', bounded: false }]
    case 'custom':
      return [{ name, kind: 'text', bounded: Object.hasOwn(HANDWRITTEN, String(schema.message)) || checks.some(limitsText) }, ...later]
    default:
      if (!PLAIN.includes(schema.type)) throw new Error(`${name}: teach this test the schema type "${schema.type}" (server/tests/api-contract.limits.test.ts)`)
      return later
  }
}

/** A procedure's lists and texts, without the path's own parameters: the URL's length bounds those. */
function inputLeaves(router: AnyContractRouter, prefix: string[] = []): Leaf[] {
  if (!isContractProcedure(router)) return Object.entries(router).flatMap(([key, value]) => inputLeaves(value as AnyContractRouter, [...prefix, key]))
  const { route, inputSchema } = router['~orpc']
  if (!inputSchema) return []
  const name = prefix.join('.')
  const params = [...(route.path ?? '').matchAll(/\{(\w+)\}/g)].flatMap(match => [`${name}.${match[1]}`, `${name}.params.${match[1]}`])
  const found = leaves(inputSchema as unknown as Part, name).filter(leaf => !params.includes(leaf.name))
  // A union's options repeat a field: it is bounded when every one of them is.
  const byName = new Map<string, Leaf>()
  for (const leaf of found) byName.set(`${leaf.kind} ${leaf.name}`, { ...leaf, bounded: leaf.bounded && (byName.get(`${leaf.kind} ${leaf.name}`)?.bounded ?? true) })
  return [...byName.values()]
}

const all = inputLeaves(apiContract)

/** Lists without a maximum length, each with what bounds it instead. */
const LISTS: Record<string, string> = {
  ...Object.fromEntries([
    'admin.layout.save.layout.floors[].items[].finishes',
    'admin.itemLooks.create.finishes',
    'admin.itemLooks.update.finishes',
    'admin.layoutGroups.create.items[].finishes',
  ].map(name => [name, 'finishesSchema refuses more than six finishes, in a check of its own'])),
  ...Object.fromEntries([
    'admin.reports.telegramPreview.query',
    'admin.reports.send.report.query',
  ].map(name => [name, 'the body limit (MAX_JSON_BYTES); reportMessage reads it again with the report\'s own query schema, which drops unknown keys'])),
  'admin.khqr.save.currencies': 'a fixed choice of two; the schema\'s transform keeps each once, so a repeat is never saved',
}

const REPORT_BRANCH = 'in the URL, whose length is limited; only compared with the cafe\'s branch ids'
const DESTINATION = 'the body limit (MAX_JSON_BYTES); only looked up among the cafe\'s chats, and an unknown one is refused'

/** Texts without a maximum length, each with what bounds it instead. */
const TEXTS: Record<string, string> = {
  ...Object.fromEntries(['summary', 'items', 'orders.list', 'csv.summary', 'csv.items', 'csv.orders'].map(name => [`admin.reports.${name}.branchId`, REPORT_BRANCH])),
  'admin.reports.telegramPreview.query{key}': LISTS['admin.reports.telegramPreview.query']!,
  'admin.reports.send.report.query{key}': LISTS['admin.reports.send.report.query']!,
  'admin.reports.send.destinationId': DESTINATION,
  'admin.telegram.setRule.destinationId': DESTINATION,
}

describe('request limits', () => {
  it.each([
    ['list', LISTS, 'add v.maxLength(…) to each, at what the screen and the database allow'],
    ['text', TEXTS, 'add v.maxLength(…) (nameSchema, textSchema) or a format to each'],
  ] as const)('every %s in a request has a maximum, or a reason here', (kind, reasons, fix) => {
    const found = all.filter(leaf => leaf.kind === kind)
    const open = found.filter(leaf => !leaf.bounded).map(leaf => leaf.name)
    expect(found.length).toBeGreaterThan(0)
    expect(open.filter(name => !Object.hasOwn(reasons, name)), `No maximum: ${fix}, or say here what bounds it`).toEqual([])
    expect(Object.keys(reasons).filter(name => !open.includes(name)), 'Gone, or has a maximum now: remove it from the list here').toEqual([])
  })
})
