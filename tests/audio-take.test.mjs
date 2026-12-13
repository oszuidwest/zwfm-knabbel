import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'

let server
let take

before(async () => {
  server = await createServer({
    server: { middlewareMode: true, watch: null, ws: false },
    appType: 'custom',
  })
  take = await server.ssrLoadModule('/src/lib/audio/take.ts')
})

after(async () => {
  await server?.close()
})

test('a form cannot be saved while the microphone is on', () => {
  assert.equal(take.maySave(true), false)
  assert.equal(take.maySave(false), true)
})

test('throwing a take away only clears it when the form still holds it', () => {
  const recorded = new File(['a'], 'opname.wav')
  const picked = new File(['b'], 'gekozen.wav')
  assert.equal(take.afterDiscard(recorded, recorded), null)
  assert.equal(take.afterDiscard(picked, recorded), picked)
})

test('read mode records like the form: a voice, and not an AI voice', () => {
  assert.match(take.recordingHint({ voice_id: null }, undefined), /Kies eerst de stem/)
  assert.match(take.recordingHint({ voice_id: 3 }, { elevenlabs_voice_id: 'abc' }), /AI-stem/)
  assert.equal(take.recordingHint({ voice_id: 3 }, { elevenlabs_voice_id: null }), '')
})

function steps(overrides = {}) {
  const log = []
  return {
    log,
    steps: {
      upload: async file => log.push(`upload ${file.name}`),
      confirm: message => {
        log.push(`confirm ${message}`)
        return true
      },
      onfailed: () => log.push('failed'),
      onsaved: () => log.push('saved'),
      ...overrides,
    },
  }
}

const file = new File(['x'], 'opname.wav')

test('existing audio is only replaced after confirmation', async () => {
  const declined = steps({ confirm: () => false })
  await assert.rejects(
    take.uploadTake({ title: 'Brand', audio_file: 'story_1.wav' }, file, declined.steps),
    take.TakeKept
  )
  assert.deepEqual(declined.log, [])

  const accepted = steps()
  await take.uploadTake({ title: 'Brand', audio_file: 'story_1.wav' }, file, accepted.steps)
  assert.deepEqual(accepted.log, [
    'confirm "Brand" heeft al audio. Vervangen door deze opname?',
    'upload opname.wav',
    'saved',
  ])
})

test('a story without audio is not asked about', async () => {
  const { log, steps: s } = steps()
  await take.uploadTake({ title: 'Brand', audio_file: '' }, file, s)
  assert.deepEqual(log, ['upload opname.wav', 'saved'])
})

test('a failed upload reports and rejects, so the take can be retried', async () => {
  const failing = steps({
    upload: async () => {
      throw new Error('500')
    },
  })
  await assert.rejects(take.uploadTake({ title: 'Brand' }, file, failing.steps), /500/)
  assert.deepEqual(failing.log, ['failed'])
})
