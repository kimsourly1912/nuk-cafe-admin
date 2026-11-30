/**
 * The API reference page (Scalar) over `/api/openapi.json` (docs/plans/api-contract.md).
 * Development only, like the document.
 */
export default defineEventHandler((event) => {
  if (!import.meta.dev) throw apiError(404, 'NOT_FOUND', 'No such API endpoint.')
  setResponseHeader(event, 'Content-Type', 'text/html; charset=utf-8')
  return `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8">
    <meta name="viewport" content="width=device-width, initial-scale=1">
    <title>NUK Cafe API</title>
  </head>
  <body>
    <div id="app"></div>
    <script src="https://cdn.jsdelivr.net/npm/@scalar/api-reference"></script>
    <script>Scalar.createApiReference('#app', { url: '/api/openapi.json' })</script>
  </body>
</html>`
})
