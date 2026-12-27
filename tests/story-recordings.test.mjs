import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createTestServer } from './vite-server.mjs'

const server = await createTestServer()
const { recordingVoiceOptions } = await server.ssrLoadModule('/src/lib/utils/recordings.ts')

const voices = [
  { id: 1, name: 'Anna' },
  { id: 2, name: 'Bram' },
  { id: 3, name: 'Robot', elevenlabs_voice_id: 'abc' },
  { id: 4, name: 'Cor' },
]

test("a recording can be added for every person but the story's own voice", () => {
  const recordings = [
    { voice_id: 1, voice_name: 'Anna', is_story_voice: true },
    { voice_id: 4, voice_name: 'Cor', is_story_voice: false },
  ]
  assert.deepEqual(recordingVoiceOptions(voices, recordings), [
    { value: '2', label: 'Bram' },
    { value: '4', label: 'Cor (vervangt opname)' },
  ])
})

test('without story audio in a voice, any take would become the story audio', () => {
  assert.deepEqual(recordingVoiceOptions(voices, []), [])
  assert.deepEqual(
    recordingVoiceOptions(voices, [{ voice_id: 4, voice_name: 'Cor', is_story_voice: false }]),
    []
  )
})

test('a take still waiting for its save keeps its voice when that voice comes to read the story', () => {
  const recordings = [{ voice_id: 2, voice_name: 'Bram', is_story_voice: true }]
  assert.deepEqual(recordingVoiceOptions(voices, recordings, 2), [
    { value: '1', label: 'Anna' },
    { value: '2', label: 'Bram (vervangt opname)' },
    { value: '4', label: 'Cor' },
  ])
})
