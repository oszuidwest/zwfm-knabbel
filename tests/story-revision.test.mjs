import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createTestServer } from './vite-server.mjs'

const server = await createTestServer()
const stories = await server.ssrLoadModule('/src/lib/api/stories.ts')
const { client } = await server.ssrLoadModule('/src/lib/api/generated/client.gen.ts')

/** Answers each request with the next response and records the requests. */
function mockApi(...responses) {
  const requests = []
  client.setConfig({
    baseUrl: 'https://api.example.test',
    fetch: async request => {
      requests.push(request)
      return responses.shift()()
    },
  })
  return requests
}

const story = revision => () => Response.json({ id: 1, title: 'Titel', revision })

test('a save sends the revision it read and returns the new one', async () => {
  const requests = mockApi(story(8))
  assert.equal(await stories.updateStory(1, { text: 'Nieuw' }, 7), 8)
  assert.equal(requests[0].method, 'PUT')
  assert.equal(requests[0].headers.get('If-Match'), '"7"')
})

test('a Babbel without story revisions gets an unconditional save', async () => {
  const requests = mockApi(() => Response.json({ id: 1, title: 'Titel' }))
  assert.equal(await stories.updateStory(1, { text: 'Nieuw' }, undefined), undefined)
  assert.equal(requests[0].headers.has('If-Match'), false)
})

test('a save refused over a newer revision is told apart from other errors', async () => {
  const refusal = (status, code) => () =>
    Response.json(
      { status, code },
      { status, headers: { 'Content-Type': 'application/problem+json' } }
    )

  mockApi(refusal(412, 'story.modified'))
  const modified = await stories.updateStory(1, { text: 'Nieuw' }, 7).catch(err => err)
  assert.equal(stories.isStoryModified(modified), true)

  mockApi(refusal(409, 'story.voice_locked'))
  const conflict = await stories.updateStory(1, { voice_id: 4 }, 7).catch(err => err)
  assert.equal(stories.isStoryModified(conflict), false)
})

test('own audio moves the revision on only while the story did not change elsewhere', async () => {
  const steps = []
  const write = async () => steps.push('write')
  const reads = (...revisions) =>
    mockApi(
      ...revisions.map(revision => () => {
        steps.push('read')
        return revision ? story(revision)() : new Response(null, { status: 503 })
      })
    )

  reads(7, 8)
  assert.equal(await stories.revisionAfter(1, 7, write), 8)
  assert.deepEqual(steps, ['read', 'write', 'read'])

  reads(9, 10)
  assert.equal(await stories.revisionAfter(1, 7, write), 7, 'changed before our audio')

  reads(7, null)
  assert.equal(await stories.revisionAfter(1, 7, write), 7, 'failed read after our audio')

  steps.length = 0
  assert.equal(await stories.revisionAfter(1, undefined, write), undefined)
  assert.deepEqual(steps, ['write'], 'no reads against a Babbel without revisions')
})
