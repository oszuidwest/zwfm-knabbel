import { after } from 'node:test'
import { createServer } from 'vite'

/** Starts a Vite server that loads app modules, and closes it when the test file is done. */
export async function createTestServer() {
  const server = await createServer({
    server: { middlewareMode: true, watch: null, ws: false },
    appType: 'custom',
  })
  after(() => server.close())
  return server
}
