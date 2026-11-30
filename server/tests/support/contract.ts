import * as v from 'valibot'
import { expect } from 'vitest'
import type { AnyContractProcedure } from '@orpc/contract'

/**
 * A service's real answer checked against its procedure's output schema (D291): it must pass (a
 * refused answer would be a 500) and come out unchanged (unknown keys are stripped, so a field
 * missing from the schema would disappear silently).
 */
export function expectOutput(procedure: AnyContractProcedure, value: unknown) {
  const schema = procedure['~orpc'].outputSchema as v.GenericSchema
  const result = v.safeParse(schema, value)
  if (!result.success) throw new Error(`Refused: ${result.issues.map(issue => `${v.getDotPath(issue)}: ${issue.message}`).join('; ')}`)
  expect(result.output).toEqual(value)
}
