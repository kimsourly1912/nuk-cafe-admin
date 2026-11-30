import { OpenAPIGenerator } from '@orpc/openapi'
import { experimental_ValibotToJsonSchemaConverter as ValibotToJsonSchemaConverter } from '@orpc/valibot'
import { apiContract } from '#shared/contracts/api'

const generator = new OpenAPIGenerator({ schemaConverters: [new ValibotToJsonSchemaConverter()] })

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
        requestId: { type: 'string', description: 'Finds the server log line.' },
      },
    },
  },
} as const

/**
 * The OpenAPI document of the API contract (docs/plans/api-contract.md), served at
 * `/api/openapi.json` and shown at `/api/docs`. Built from the same schemas that validate requests.
 */
export function apiDocument(serverUrl: string) {
  return generator.generate(apiContract, {
    info: {
      title: 'NUK Cafe API',
      version: '0',
      description: 'A cafe\'s endpoints live under its address, `/c/{slug}/`. Failures answer an HTTP status with the error body below; writes send back the `version` they read (409 when stale).',
    },
    servers: [{ url: `${serverUrl}/api` }],
    customErrorResponseBodySchema: () => errorBody,
  })
}
