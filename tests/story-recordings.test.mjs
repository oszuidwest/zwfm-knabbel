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
  assert.deepEqual(recordingVoiceOptions(voices, recordings, '/stories/7/audio'), [
    { value: '2', label: 'Bram' },
    { value: '4', label: 'Cor (vervangt opname)' },
  ])
})

test('without story audio, or with audio without a voice, any take would become the story audio', () => {
  assert.deepEqual(recordingVoiceOptions(voices, [], undefined), [])
  assert.deepEqual(recordingVoiceOptions(voices, [], '/stories/7/audio'), [])
})
