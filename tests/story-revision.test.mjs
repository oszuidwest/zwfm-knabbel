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
  await assert.rejects(stories.updateStory(1, { text: 'Nieuw' }, 7), stories.isStoryModified)

  mockApi(refusal(409, 'story.voice_locked'))
  await assert.rejects(
    stories.updateStory(1, { voice_id: 4 }, 7),
    err => !stories.isStoryModified(err)
  )
})

test('own audio counts on the revision, without a request', () => {
  assert.equal(stories.revisionAfterAudio(7), 8)
  assert.equal(stories.revisionAfterAudio(undefined), undefined)
})
