import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createTestServer } from './vite-server.mjs'

const server = await createTestServer()
const stories = await server.ssrLoadModule('/src/lib/api/stories.ts')
const { client } = await server.ssrLoadModule('/src/lib/api/generated/client.gen.ts')

function mockApi(response) {
  const requests = []
  client.setConfig({
    baseUrl: 'https://api.example.test',
    fetch: async request => {
      requests.push(request)
      return response
    },
  })
  return requests
}

test('a save sends the revision it read and returns the new one', async () => {
  const requests = mockApi(Response.json({ id: 1, title: 'Titel', revision: 8 }))
  assert.equal(await stories.updateStory(1, { text: 'Nieuw' }, 7), 8)
  assert.equal(requests[0].method, 'PUT')
  assert.equal(requests[0].headers.get('If-Match'), '"7"')
})

test('a save refused over a newer revision is told apart from other errors', async () => {
  const refusal = (status, code) =>
    Response.json(
      { status, code },
      { status, headers: { 'Content-Type': 'application/problem+json' } }
    )

  const requests = mockApi(refusal(412, 'story.modified'))
  await assert.rejects(stories.updateStory(1, { text: 'Nieuw' }, 7), stories.isStoryModified)
  assert.equal(requests.length, 1)

  mockApi(refusal(409, 'story.duplicate'))
  await assert.rejects(
    stories.updateStory(1, { text: 'Nieuw' }, 7),
    err => !stories.isStoryModified(err)
  )
})

test('own audio moves the revision one step, and another write in between does not', async () => {
  const recordings = [{ voice_id: 3, voice_name: 'Anna' }]
  mockApi(Response.json({ id: 1, revision: 8, recordings }))
  assert.deepEqual(await stories.reloadRecordings(1, 7), { recordings, revision: 8 })

  mockApi(Response.json({ id: 1, revision: 9, recordings }))
  assert.deepEqual(await stories.reloadRecordings(1, 7), { recordings, revision: 7 })
})
