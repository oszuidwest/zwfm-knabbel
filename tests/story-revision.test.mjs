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

test('a Babbel without story revisions gets an unconditional save', async () => {
  const requests = mockApi(Response.json({ id: 1, title: 'Titel' }))
  assert.equal(await stories.updateStory(1, { text: 'Nieuw' }, undefined), undefined)
  assert.equal(requests[0].headers.has('If-Match'), false)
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

  mockApi(refusal(409, 'story.voice_locked'))
  await assert.rejects(
    stories.updateStory(1, { voice_id: 4 }, 7),
    err => !stories.isStoryModified(err)
  )
})

test('own audio takes the revision it answers only when it is one above ours', async () => {
  mockApi(Response.json({ message: 'ok', revision: 8 }, { status: 201 }))
  const take = new File(['take'], 'take.wav', { type: 'audio/wav' })
  const answer = await stories.saveTake(take, { id: 1, title: 'Titel', hasAudio: false })
  assert.equal(stories.revisionAfterAudio(7, answer), 8)

  assert.equal(stories.revisionAfterAudio(7, { message: 'ok', revision: 9 }), 7, 'another write')
  assert.equal(stories.revisionAfterAudio(7, { message: 'ok' }), 7, 'answer without a revision')
})

test("a voice's recording, added or removed, moves the revision the next save sends", async () => {
  const take = new File(['take'], 'take.wav', { type: 'audio/wav' })
  mockApi(Response.json({ message: 'ok', revision: 8 }, { status: 201 }))
  let revision = await stories.saveRecording(1, 4, take, 7)
  assert.equal(revision, 8)

  mockApi(Response.json({ message: 'ok', revision: 9 }))
  revision = await stories.deleteRecording(1, 4, revision)
  assert.equal(revision, 9)

  const requests = mockApi(Response.json({ id: 1, title: 'Titel', revision: 10 }))
  assert.equal(await stories.updateStory(1, { text: 'Nieuw' }, revision), 10)
  assert.equal(requests[0].headers.get('If-Match'), '"9"')
})
