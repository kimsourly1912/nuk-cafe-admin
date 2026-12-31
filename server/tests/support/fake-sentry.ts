import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'

/** One report as it reached the receiver: the raw request, and the event in it. */
export interface SentryReport {
  headers: Record<string, string | string[] | undefined>
  url: string
  body: string
  event: {
    environment: string
    release: string
    platform: string
    tags: Record<string, string>
    exception: { values: { type: string, value: string, stacktrace: { frames: { filename: string, function: string, lineno: number, colno: number }[] } }[] }
    [key: string]: unknown
  }
}

export interface FakeSentry {
  /** The DSN that sends to this receiver. */
  dsn: string
  /** `GET` it for the reports so far, as JSON. */
  reportsUrl: string
  reports: SentryReport[]
  close: () => void
}

/** A local stand-in for Sentry (D330): keeps what it is sent. `answer` replaces the usual 200. */
export async function startFakeSentry(answer: (reply: () => void) => void = reply => reply()): Promise<FakeSentry> {
  const reports: SentryReport[] = []
  const server = createServer((request, response) => {
    response.setHeader('access-control-allow-origin', '*')
    if (request.method === 'GET') {
      response.end(JSON.stringify(reports))
      return
    }
    let body = ''
    request.setEncoding('utf8').on('data', (chunk: string) => {
      body += chunk
    }).on('end', () => {
      reports.push({ headers: request.headers, url: request.url!, body, event: JSON.parse(body.split('\n')[2]!) as SentryReport['event'] })
      answer(() => response.end('{}'))
    })
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  const host = `127.0.0.1:${(server.address() as AddressInfo).port}`
  return {
    dsn: `http://publickey@${host}/42`,
    reportsUrl: `http://${host}/`,
    reports,
    close: () => {
      server.closeAllConnections()
      server.close()
    },
  }
}
