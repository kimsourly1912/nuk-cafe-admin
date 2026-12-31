import type { OpenAPI } from '@orpc/contract'
import { OpenAPIGenerator } from '@orpc/openapi'
import type { SchemaConverter } from '@orpc/openapi'
import { experimental_ValibotToJsonSchemaConverter as ValibotToJsonSchemaConverter } from '@orpc/valibot'
import { getCookies } from 'better-auth/cookies'
import { rateLimitRule } from '#server/utils/rate-limit'
import { apiRouteNeedsSession } from '#shared/api-session-rules'
import { apiContract } from '#shared/contracts/api'
import { documentedOutputShape } from '#shared/contracts/common'

const valibotConverter = new ValibotToJsonSchemaConverter()

/** The document's generator; a recursive schema's definitions go to `definitions`. */
function documentGenerator(definitions: Definitions) {
  const convert: SchemaConverter['convert'] = (schema, options) => {
    const [required, jsonSchema] = valibotConverter.convert(schema, options)
    return [required, shareDefinitions(jsonSchema, definitions)]
  }
  return new OpenAPIGenerator({
    schemaConverters: [
      {
        condition: (schema, options) => options.strategy === 'output' && Boolean(documentedOutputShape(schema)),
        convert: (schema, options) => convert(documentedOutputShape(schema)!, options),
      },
      { condition: schema => valibotConverter.condition(schema), convert },
    ],
  })
}

type Definitions = Record<string, OpenAPI.SchemaObject>

/**
 * A recursive schema (a category in a category) converts to `$ref: "#/$defs/0"` with `$defs` beside
 * it. Such a reference is read from the start of the document, where a schema inside it has no
 * `$defs`, so the definitions move to `definitions` (the document's `components.schemas`) and the
 * references follow them. Each schema is converted on its own, so every one starts at `0` again.
 */
export function shareDefinitions<T>(jsonSchema: T, definitions: Definitions): T {
  if (typeof jsonSchema !== 'object' || jsonSchema === null || !('$defs' in jsonSchema)) return jsonSchema
  const { $defs, ...schema } = jsonSchema as { $defs: Definitions }
  const first = Object.keys(definitions).length + 1
  const names = new Map(Object.keys($defs).map((key, index) => [`#/$defs/${key}`, `Recursive${first + index}`]))
  const follow = <Node>(node: Node): Node => JSON.parse(JSON.stringify(node), (key, value: unknown) =>
    key === '$ref' && typeof value === 'string' && names.has(value) ? `#/components/schemas/${names.get(value)}` : value) as Node
  for (const [key, definition] of Object.entries($defs)) definitions[names.get(`#/$defs/${key}`)!] = follow(definition)
  return follow(schema) as T
}

/** Our error body (`ApiErrorBody` in shared/contracts/common.ts), the same for every failure. */
const errorBody = {
  type: 'object',
  required: ['statusCode', 'message', 'data'],
  properties: {
    statusCode: { type: 'integer' },
    message: { type: 'string', description: 'Safe to show to users.' },
    data: {
      type: 'object',
      required: ['code', 'message'],
      properties: {
        code: { type: 'string', description: 'Machine-readable reason, e.g. `VALIDATION_FAILED`, `VERSION_CONFLICT`, `FORBIDDEN`.' },
        message: { type: 'string' },
        fieldErrors: { type: 'object', additionalProperties: { type: 'array', items: { type: 'string' } }, description: 'Messages per request field path (`name`, `variations.0.priceMinor`).' },
        plan: { type: 'object', properties: { feature: { type: 'string' }, limit: { type: 'string' }, max: { type: 'integer' } }, description: 'Only with `PLAN_REQUIRED`: the feature or the limit the cafe\'s plan is missing.' },
        requestId: { type: 'string', description: 'Finds the server log line.' },
      },
    },
  },
} satisfies OpenAPI.SchemaObject

/**
 * The OpenAPI document of the API contract (docs/plans/api-contract.md), served at
 * `/api/openapi.json` and shown at `/api/docs`. Built from the same schemas that validate requests.
 */
export async function apiDocument(serverUrl: string) {
  const definitions: Definitions = {}
  const document = await documentGenerator(definitions).generate(apiContract, {
    info: {
      title: 'NUK Cafe API',
      version: '0',
      description: 'A cafe\'s endpoints live under its address, `/c/{slug}/`. For protected requests, sign into the app on this origin first. Workspace and cafe permissions still apply. Versioned writes send back the version they read.',
    },
    servers: [{ url: `${serverUrl}/api` }],
    components: {
      schemas: { ApiError: errorBody },
      securitySchemes: {
        session: { type: 'apiKey', in: 'cookie', name: getCookies({ advanced: { useSecureCookies: false } }).sessionToken.name },
        secureSession: { type: 'apiKey', in: 'cookie', name: getCookies({ advanced: { useSecureCookies: true } }).sessionToken.name },
      },
    },
    // These codes are examples. Middleware and other business refusals can share the status.
    customErrorResponseBodySchema: (errors, statusCode) => ({
      ...errorBody,
      properties: { ...errorBody.properties, statusCode: { ...errorBody.properties.statusCode, const: statusCode } },
      examples: errors.map(([code, message]) => ({ statusCode, message, data: { code, message } })),
    }),
  })

  Object.assign(document.components!.schemas!, definitions)

  const errorContent = { 'application/json': { schema: { $ref: '#/components/schemas/ApiError' } } }
  for (const [path, item] of Object.entries(document.paths ?? {})) {
    const requiresSession = apiRouteNeedsSession(`/api${path}`)
    for (const method of ['get', 'post', 'patch', 'put', 'delete'] as const) {
      const operation = item?.[method]
      if (!operation) continue
      // oRPC sets allowEmptyValue on all query parameters. A numeric value must contain digits.
      for (const parameter of operation.parameters ?? []) {
        if ('in' in parameter && parameter.in === 'query' && parameter.schema && 'type' in parameter.schema && parameter.schema.type === 'integer') {
          parameter.allowEmptyValue = false
        }
      }
      operation.responses.default ??= { description: 'Request failed. See data.code for the reason.', content: errorContent }
      const binding = rateLimitRule(`/api${path}`, method.toUpperCase())?.binding
      if (binding === 'RATE_LIMIT_QUOTE' || binding === 'RATE_LIMIT_ORDERS') {
        operation.responses['429'] = {
          description: 'Too many requests. Wait before retrying the request.',
          headers: {
            'Retry-After': { description: 'Seconds to wait before retrying.', schema: { type: 'integer', minimum: 0 } },
          },
          content: errorContent,
        }
      }
      if (requiresSession) {
        operation.security = [{ session: [] }, { secureSession: [] }]
        operation.responses['401'] ??= { description: 'A valid session is required.', content: errorContent }
      }
    }
  }
  return document
}
