// The Worker's entry while `load.mjs` measures it: the real build, with every D1 answer's `meta`
// (rows read, rows written, SQL time: what Cloudflare bills) noted for the request that asked.
// Copied next to the built `index.mjs`; never part of a deployed build.
import { AsyncLocalStorage } from 'node:async_hooks'
import worker from './index.mjs'

const current = new AsyncLocalStorage()
const notes = new Map()

/** Every D1 call (`all`, `raw`, `run`, `first`, `batch`) passes one of these two methods. */
function watch(db) {
  const session = Object.getPrototypeOf(Object.getPrototypeOf(db.alwaysPrimarySession))
  if (session.watched) return
  session.watched = true
  for (const name of ['_sendOrThrow', '_queryOrThrow']) {
    const send = session[name]
    session[name] = async function (...args) {
      const note = current.getStore()
      const answer = await send.apply(this, args)
      if (!note) return answer
      const [first] = args
      const sql = typeof first === 'object' ? first.queries.map(query => query.sql) : [args[1]].flat()
      const params = typeof first === 'object' ? first.queries.map(query => query.params) : Array.isArray(args[1]) ? args[2] : [args[2]]
      note.calls++
      ;[answer].flat().forEach((result, index) => note.queries.push({ sql: sql[index], params: params[index], read: result.meta.rows_read, written: result.meta.rows_written, ms: result.meta.duration }))
      return answer
    }
  }
}

async function run(id, context, work) {
  const note = { calls: 0, queries: [], after: [] }
  if (id) notes.set(id, note)
  const waiting = { waitUntil: (task) => {
    note.after.push(Promise.resolve(task).catch(() => {}))
    context.waitUntil(task)
  }, passThroughOnException() {}, props: {} }
  return current.run(id ? note : undefined, () => work(waiting))
}

export default {
  async fetch(request, env, context) {
    watch(env.DB)
    const url = new URL(request.url)
    if (url.pathname === '/__load/note') {
      const note = notes.get(url.searchParams.get('id'))
      notes.delete(url.searchParams.get('id'))
      // Work the app does after its answer (an order's messages) counts too.
      for (let done = 0; note && done < note.after.length; done++) await note.after[done]
      return Response.json(note && { calls: note.calls, queries: note.queries })
    }
    if (url.pathname === '/__load/sql') {
      const { sql, params } = await request.json()
      return Response.json(await env.DB.prepare(sql).bind(...params).all())
    }
    const id = request.headers.get('x-load-id')
    if (url.pathname === '/__load/cron') {
      await run(id, context, waiting => worker.scheduled({ cron: url.searchParams.get('cron'), scheduledTime: Date.now(), noRetry() {} }, env, waiting))
      return new Response('ok')
    }
    return run(id, context, waiting => worker.fetch(request, env, waiting))
  },
}
