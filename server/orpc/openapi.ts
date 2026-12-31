import type { OpenAPI } from '@orpc/contract'
import { OpenAPIGenerator } from '@orpc/openapi'
import { experimental_ValibotToJsonSchemaConverter as ValibotToJsonSchemaConverter } from '@orpc/valibot'
import { getCookies } from 'better-auth/cookies'
import { rateLimitRule } from '#server/utils/rate-limit'
import { apiRouteNeedsSession } from '#shared/api-session-rules'
import { apiContract } from '#shared/contracts/api'
import { documentedOutputShape } from '#shared/contracts/common'

const valibotConverter = new ValibotToJsonSchemaConverter()
const generator = new OpenAPIGenerator({
  schemaConverters: [
    {
      condition: (schema, options) => options.strategy === 'output' && Boolean(documentedOutputShape(schema)),
      convert: (schema, options) => valibotConverter.convert(documentedOutputShape(schema)!, options),
    },
    valibotConverter,
  ],
})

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
  const document = await generator.generate(apiContract, {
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
