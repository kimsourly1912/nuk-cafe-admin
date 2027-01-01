/** What a link's preview is made of, from the HTML the server sends (Facebook and Telegram run no scripts). */
export async function sharedAs(address: string) {
  const html = await (await fetch(address)).text()
  const tags = [...html.matchAll(/<meta (?:property|name)="((?:og|twitter):[a-z:]+)" content="([^"]*)"/g)]
  return Object.fromEntries(tags.map(([, name, content]) => [name, content]))
}
