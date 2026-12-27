// Loaded only by the local e2e server, never by a deployed app. Node closes a connection that was idle
// for about 6 seconds. Playwright's own requests (`page.request`, `route.fetch`) reuse an idle one
// however old it is and don't send again when it closes at that moment, so a test that paused just that
// long failed with ECONNRESET. Browsers send again by themselves. The server stops with the run.
import { Server } from 'node:http'

const listen = Server.prototype.listen
Server.prototype.listen = function (...args) {
  this.keepAliveTimeout = 0
  return listen.apply(this, args)
}
