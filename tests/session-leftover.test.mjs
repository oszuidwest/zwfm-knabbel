import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createTestServer } from './vite-server.mjs'

const server = await createTestServer()
const leftover = await server.ssrLoadModule('/src/lib/session/leftover.ts')
const failure = await server.ssrLoadModule('/src/lib/session/failure.ts')
const { ApiError } = await server.ssrLoadModule('/src/lib/api/client.ts')

const take = (extra = {}) => ({
  id: 't1',
  storyId: 7,
  storyTitle: 'Brand',
  voiceId: 4,
  activate: true,
  storyStatus: 'draft',
  tabId: 'old-tab',
  createdAt: Date.parse('2026-12-13T10:05:00Z'),
  fileName: 'opname.wav',
  file: new Blob(['x']),
  ...extra,
})
const story = (extra = {}) => ({
  id: 7,
  title: 'Brand',
  voice_id: 4,
  audio_file: '',
  status: 'draft',
  deleted_at: null,
  ...extra,
})

test('an unchanged story is safe to upload and to activate', () => {
  assert.deepEqual(
    { ...leftover.assessLeftover(take(), story()), take: undefined },
    { take: undefined, kind: 'safe', reason: '', activate: true }
  )
})

test('a story that got audio since needs a decision', () => {
  const result = leftover.assessLeftover(take(), story({ audio_file: 'story_7.wav' }))
  assert.equal(result.kind, 'changed')
  assert.match(result.reason, /al audio/)
})

test('a story set back to draft or otherwise changed status is not activated again', () => {
  const result = leftover.assessLeftover(
    take({ storyStatus: 'active' }),
    story({ status: 'draft' })
  )
  assert.equal(result.kind, 'changed')
  assert.equal(result.activate, false)
})

test('a story that got another voice since needs a decision', () => {
  const result = leftover.assessLeftover(take(), story({ voice_id: 5 }))
  assert.equal(result.kind, 'changed')
  assert.match(result.reason, /andere stem/)
})

test("a take for another voice's story with audio becomes that voice's recording", () => {
  const voiced = story({ voice_id: 5, audio_file: 'story_7.wav' })
  assert.deepEqual(
    { ...leftover.assessLeftover(take({ activate: false }), voiced), take: undefined },
    { take: undefined, kind: 'safe', reason: '', activate: false }
  )

  const recorded = leftover.assessLeftover(take({ activate: false }), voiced, [
    { voice_id: 5, is_story_voice: true },
    { voice_id: 4, is_story_voice: false },
  ])
  assert.equal(recorded.kind, 'changed')
  assert.match(recorded.reason, /al ingesproken/)

  const activating = leftover.assessLeftover(take(), voiced)
  assert.equal(activating.kind, 'changed')
  assert.equal(activating.activate, false, "the story's audio is another voice's")
})

test('a deleted story can only be thrown away', () => {
  assert.equal(leftover.assessLeftover(take(), null).kind, 'gone')
  assert.equal(
    leftover.assessLeftover(take(), story({ deleted_at: '2026-12-13T11:00:00Z' })).kind,
    'gone'
  )
})

test('a take refused for good says why', () => {
  const result = leftover.assessLeftover(
    take({ permanent: true, error: 'Stil of te zacht' }),
    story()
  )
  assert.equal(result.kind, 'failed')
  assert.equal(result.reason, 'Stil of te zacht')
})

test('takes of another open tab, or still queued in this one, are not offered', () => {
  const takes = [
    take({ id: 'a', tabId: 'me' }),
    take({ id: 'b', tabId: 'other-live' }),
    take({ id: 'c', tabId: 'closed' }),
    take({ id: 'd', tabId: 'me' }),
  ]
  const queued = id => id === 'd'
  assert.deepEqual(
    leftover.leftoverTakes(takes, 'me', new Set(['me', 'other-live']), queued).map(t => t.id),
    ['a', 'c'],
    'a take of this tab that failed on an earlier visit is offered again'
  )
  assert.deepEqual(
    leftover.leftoverTakes(takes, 'me', null, queued).map(t => t.id),
    ['a', 'b', 'c'],
    'without the Web Locks API, other tabs cannot be told apart'
  )
})

test('failures a retry will not fix are told apart from passing ones', () => {
  for (const status of [400, 403, 404, 409, 410, 413, 422]) {
    assert.equal(
      failure.describeUploadFailure(new ApiError(status, 'nee')).permanent,
      true,
      String(status)
    )
  }
  for (const status of [500, 502, 503, 504, 0]) {
    assert.equal(
      failure.describeUploadFailure(new ApiError(status, 'later')).permanent,
      false,
      String(status)
    )
  }
  assert.equal(failure.describeUploadFailure(new TypeError('Failed to fetch')).permanent, false)
})

test('a take whose audio is in only needs its activation', () => {
  const result = leftover.assessLeftover(
    take({ uploaded: true }),
    story({ audio_file: 'story_7.wav' })
  )
  assert.equal(result.kind, 'safe')
  assert.equal(result.activate, true)
  assert.match(result.reason, /alleen activeren/)
  const changed = leftover.assessLeftover(
    take({ uploaded: true, storyStatus: 'active' }),
    story({ audio_file: 'story_7.wav', status: 'draft' })
  )
  assert.equal(changed.activate, false)
})

test('a permanently refused activation stays out of bulk retries', () => {
  const error = 'Audio opgeslagen, activeren mislukt: Geen rechten'
  const result = leftover.assessLeftover(
    take({ uploaded: true, permanent: true, error }),
    story({ audio_file: 'story_7.wav' })
  )
  assert.equal(result.kind, 'failed')
  assert.equal(result.reason, error)
})

test("a pending activation does not put another voice's audio on air", () => {
  const result = leftover.assessLeftover(
    take({ uploaded: true }),
    story({ voice_id: 5, audio_file: 'story_7.wav' })
  )
  assert.equal(result.kind, 'safe')
  assert.equal(result.activate, false)
})
