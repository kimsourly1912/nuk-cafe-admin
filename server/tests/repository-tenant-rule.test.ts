import { globSync } from 'node:fs'
import { relative } from 'node:path'
import { fileURLToPath } from 'node:url'
import ts from 'typescript'
import { describe, expect, it } from 'vitest'

// The tenant rule (docs/server/repositories.md): a repository function on a cafe's table takes
// `tenantId`, or its doc comment starts with "Across cafes:". This proves the name or the comment
// is there, not that the query filters by it, nor that the comment is true: review checks those,
// and the two-cafe tests are the proof of isolation.

const root = fileURLToPath(new URL('../../', import.meta.url)).replaceAll('\\', '/')

/** Conditions correlated to the outer query's row: each caller's query names the cafe. */
const CONDITIONS: Record<string, string> = {
  'identity/identity.repository.ts ownerCanSignIn': 'about the outer query\'s member row',
  'notifications/notifications.repository.ts chatStatus': 'about the outer query\'s telegram_destinations row',
  'menu/items.repository.ts sellable': 'about the outer query\'s menu_item_variations row, joined by its own tenant_id',
}

interface Found { name: string, how: 'tenantId' | 'object' | 'across' | 'no cafe table' | undefined, tables: string[] }

/** Every exported repository function, read with the project's own types (Drizzle's tables included). */
function repositoryFunctions(): Found[] {
  const config = ts.getParsedCommandLineOfConfigFile(`${root}.nuxt/tsconfig.server.json`, { noEmit: true }, {
    ...ts.sys,
    onUnRecoverableConfigFileDiagnostic: (problem) => { throw new Error(ts.flattenDiagnosticMessageText(problem.messageText, '\n')) },
  })!
  const files = globSync('server/features/*/*.repository.ts', { cwd: root }).map(file => root + file.replaceAll('\\', '/'))
  // `hub:db:schema` (Better Auth's tables) is declared in a file Nuxt generates.
  const program = ts.createProgram([...files, `${root}.nuxt/hub/db/schema.d.ts`], config.options)
  const checker = program.getTypeChecker()

  const target = (symbol: ts.Symbol) => symbol.flags & ts.SymbolFlags.Alias ? checker.getAliasedSymbol(symbol) : symbol
  const isTable = (type: ts.Type) => type.getProperty('$inferSelect') !== undefined
  const isCafeTable = (type: ts.Type) => (type.getProperty('tenantId') ?? type.getProperty('organizationId')) !== undefined

  /** The tables a declaration uses, itself or through our server functions and constants it names. */
  function tablesOf(declaration: ts.Node, seen = new Set<ts.Node>()): Map<string, boolean> {
    const tables = new Map<string, boolean>()
    if (seen.has(declaration)) return tables
    seen.add(declaration)
    const visit = (node: ts.Node): void => {
      if (ts.isTypeNode(node)) return
      if (ts.isIdentifier(node)) {
        const named = ts.isShorthandPropertyAssignment(node.parent) ? checker.getShorthandAssignmentValueSymbol(node.parent) : checker.getSymbolAtLocation(node)
        const symbol = named && target(named)
        const from = symbol?.valueDeclaration
        if (symbol && from) {
          const type = checker.getTypeOfSymbolAtLocation(symbol, node)
          if (isTable(type)) tables.set(symbol.name, isCafeTable(type))
          else if ((ts.isFunctionDeclaration(from) || ts.isVariableDeclaration(from)) && from.getSourceFile().fileName.startsWith(`${root}server/`)) {
            for (const [name, cafe] of tablesOf(from, seen)) tables.set(name, cafe)
          }
        }
      }
      ts.forEachChild(node, visit)
    }
    ts.forEachChild(declaration, visit)
    return tables
  }

  /** How a parameter names the cafe: never optional, since a caller could then forget it. */
  function naming(parameter: ts.Symbol, at: ts.Node): 'tenantId' | 'object' | undefined {
    const type = checker.getTypeOfSymbolAtLocation(parameter, at)
    const declaration = parameter.valueDeclaration
    if (declaration && ts.isParameter(declaration) && checker.isOptionalParameter(declaration)) return undefined
    if (parameter.name === 'tenantId') return 'tenantId'
    const row = checker.getIndexTypeOfType(type, ts.IndexKind.Number) ?? type
    const field = isTable(row) ? undefined : row.getProperty('tenantId')
    return field && !(field.flags & ts.SymbolFlags.Optional) ? 'object' : undefined
  }

  return files.flatMap((file) => {
    const source = checker.getSymbolAtLocation(program.getSourceFile(file)!)!
    return checker.getExportsOfModule(source).flatMap((exported): Found[] => {
      const symbol = target(exported)
      const declaration = symbol.valueDeclaration
      const signature = declaration && checker.getTypeOfSymbolAtLocation(symbol, declaration).getCallSignatures()[0]
      if (!declaration || !signature) return []
      const named = signature.getParameters().map(parameter => naming(parameter, declaration))
      const comment = ts.displayPartsToString(symbol.getDocumentationComment(checker))
      const tables = tablesOf(declaration)
      const how = named.includes('tenantId')
        ? 'tenantId'
        : named.includes('object')
          ? 'object'
          : comment.startsWith('Across cafes:')
            ? 'across'
            : [...tables.values()].includes(true) ? undefined : 'no cafe table'
      return [{ name: `${relative(`${root}server/features`, file).replaceAll('\\', '/')} ${exported.name}`, how, tables: [...tables.keys()] }]
    })
  })
}

describe('the tenant rule', { timeout: 60_000, tags: ['slow'] }, () => {
  it('every repository function on a cafe\'s table takes tenantId or says it works across cafes', () => {
    const found = repositoryFunctions()
    // The types resolved: without them every table would look like one of no cafe.
    expect(found.find(entry => entry.name === 'identity/sessions.repository.ts isKeptOwnerSession')?.tables).toEqual(['session', 'member'])

    const open = found.filter(entry => !entry.how).map(entry => entry.name)
    expect(open.filter(name => !Object.hasOwn(CONDITIONS, name)),
      'Names no cafe: take `tenantId` (required) and filter the table\'s tenant_id by it. Only for a scheduled task, a webhook, the platform console or an account\'s own rows, start the doc comment with "Across cafes:" (docs/server/repositories.md → The tenant rule)').toEqual([])
    expect(Object.keys(CONDITIONS).filter(name => !open.includes(name)), 'Gone, or names the cafe now: remove it from CONDITIONS').toEqual([])
  })
})
