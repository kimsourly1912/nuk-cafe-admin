import { url } from '@nuxt/test-utils/e2e'
import { expect } from 'vitest'
import { clientHeaders } from './client-address'

export function responseCookies(response: Response, previous = ''): string {
  const pairs = [...previous.split('; ').filter(Boolean), ...response.headers.getSetCookie().map(header => header.split(';')[0]!)]
  const cookies = new Map(pairs.map(pair => [pair.slice(0, pair.indexOf('=')), pair]))
  return [...cookies.values()].join('; ')
}

export function authPost(path: string, body: unknown, cookie = '', origin = new URL(url('/')).origin): Promise<Response> {
  return fetch(new URL(`/api/auth/${path}`, origin), {
    method: 'POST',
    headers: { 'content-type': 'application/json', origin, cookie, ...clientHeaders() },
    body: JSON.stringify(body),
  })
}

export async function signInHttp(person: { email: string, password: string }, origin?: string): Promise<string> {
  const response = await authPost('sign-in/email', person, '', origin)
  expect(response.status).toBe(200)
  return responseCookies(response)
}
