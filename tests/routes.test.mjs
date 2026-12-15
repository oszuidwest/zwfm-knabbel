import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createTestServer } from './vite-server.mjs'

const server = await createTestServer()
const { withSearchParams } = await server.ssrLoadModule('/src/lib/utils/routes.ts')

test('search param updates keep other params and the hash, and leave the input alone', () => {
  const url = new URL('https://example.test/stories?page=3&q=oud&date=today#lijst')
  const next = withSearchParams(url, { page: '', date: 'tomorrow', audio: 'with' })

  assert.equal(next.href, 'https://example.test/stories?q=oud&date=tomorrow&audio=with#lijst')
  assert.equal(url.href, 'https://example.test/stories?page=3&q=oud&date=today#lijst')
})
