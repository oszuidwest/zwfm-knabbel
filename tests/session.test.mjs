import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createTestServer } from './vite-server.mjs'

const server = await createTestServer()
const queue = await server.ssrLoadModule('/src/lib/session/queue.ts')
const keys = await server.ssrLoadModule('/src/lib/session/keys.ts')
const fit = await server.ssrLoadModule('/src/lib/session/fit.ts')
const checks = await server.ssrLoadModule('/src/lib/session/checks.ts')
const hidden = await server.ssrLoadModule('/src/lib/session/hidden.ts')

function story(id, fields = {}) {
  return {
    id,
    title: `Bericht ${id}`,
    text: 'Tekst',
    voice_id: 3,
    audio_file: '',
    status: 'draft',
    start_date: '2026-12-14',
    end_date: '2026-12-20',
    is_breaking: false,
    deleted_at: null,
    ...fields,
  }
}

test('the queue reads breaking news first, then the own voice, then oldest start', () => {
  const stories = [
    story(1, { start_date: '2026-12-15' }),
    story(2, { start_date: '2026-12-13' }),
    story(3, { is_breaking: true, start_date: '2026-12-16' }),
    story(4, { voice_id: 9, start_date: '2026-12-12' }),
    story(5, { voice_id: 9, is_breaking: true }),
    story(6, { start_date: '2026-12-13' }),
  ]
  assert.deepEqual(
    queue.buildQueue(stories, 3).map(s => s.id),
    [3, 5, 2, 6, 1, 4]
  )
})

test('the queue asks for every story a voice has not recorded that has not ended, also later ones', () => {
  assert.deepEqual(queue.queueFilter(3, '2026-12-18', { otherVoices: true }), {
    needs_recording_by: 3,
    status: { in: 'draft,active' },
    end_date: { gte: '2026-12-18' },
  })
  assert.equal(
    queue.queueFilter(3, '2026-12-18', { otherVoices: false }).voice_id,
    3,
    "without a station that reads in one voice, only the voice's own stories"
  )
})

test('a session reads with the account voice, never an AI voice', () => {
  const voices = [
    { id: 1, name: 'Anna' },
    { id: 2, name: 'Robot', elevenlabs_voice_id: 'abc' },
  ]
  assert.deepEqual(queue.sessionVoice({ voice_id: 1 }, voices), { voice: voices[0], problem: '' })
  assert.equal(queue.sessionVoice({ voice_id: 2 }, voices).voice, undefined)
  assert.match(
    queue.sessionVoice({ voice_id: null }, voices).problem,
    /niet aan een stem gekoppeld/
  )
  assert.match(queue.sessionVoice({ voice_id: 2 }, voices).problem, /AI-stem/)
})

test("a take becomes the story audio for the story's own voice or a story without audio", () => {
  assert.equal(queue.becomesStoryAudio({ voice_id: 3, audio_file: 'a.wav' }, 3), true)
  assert.equal(queue.becomesStoryAudio({ voice_id: 9, audio_file: '' }, 3), true)
  assert.equal(queue.becomesStoryAudio({ voice_id: null, audio_file: 'a.wav' }, 3), true)
  assert.equal(queue.becomesStoryAudio({ voice_id: 9, audio_file: 'a.wav' }, 3), false)
})

test('AI voices are not offered for recording', () => {
  const voices = [
    { id: 1, name: 'Anna', elevenlabs_voice_id: null },
    { id: 2, name: 'Robot', elevenlabs_voice_id: 'abc' },
  ]
  assert.deepEqual(
    queue.recordableVoices(voices).map(v => v.name),
    ['Anna']
  )
})

test('keys map to session actions, also from a presenter clicker', () => {
  const on = (key, extra = {}) => keys.sessionAction({ key, ...extra })
  assert.equal(on('Enter'), 'record')
  assert.equal(on('r'), 'retake')
  assert.equal(on('R'), 'retake')
  assert.equal(on('ArrowRight'), 'next')
  assert.equal(on('PageDown'), 'next')
  assert.equal(on('ArrowLeft'), 'previous')
  assert.equal(on('PageUp'), 'previous')
  assert.equal(on('Escape'), 'stop')
  assert.equal(on('p'), 'play')
  assert.equal(on(' '), null, 'Space keeps scrolling')
  assert.equal(on('r', { ctrlKey: true }), null, 'browser shortcuts stay')
})

test('typing in a field or working in a dialog is not a session action', () => {
  // The text editor is a dialog on top of the session; the session itself is
  // a dialog marked data-session, which does not count.
  const inDialog = {
    tagName: 'BUTTON',
    closest: selector => (selector === 'dialog:not([data-session])' ? {} : null),
  }
  const inSession = { tagName: 'DIV', closest: () => null }
  assert.equal(keys.sessionAction({ key: 'Enter', target: inSession }), 'record')
  assert.equal(keys.sessionAction({ key: 'r', target: { tagName: 'TEXTAREA' } }), null)
  assert.equal(keys.sessionAction({ key: 'p', target: { tagName: 'INPUT', type: 'text' } }), null)
  assert.equal(keys.sessionAction({ key: 'Enter', target: inDialog }), null)
  assert.equal(
    keys.sessionAction({ key: 'Enter', target: { tagName: 'BUTTON', closest: () => null } }),
    'record',
    'a focused button does not swallow Enter'
  )
  assert.equal(keys.sessionAction({ key: 'ArrowRight', target: { tagName: 'BUTTON' } }), 'next')
  assert.equal(
    keys.sessionAction({ key: 'Enter', target: { tagName: 'INPUT', type: 'checkbox' } }),
    'record'
  )
})

test('the text gets the largest size that fits', () => {
  // A text that takes 20 px of height per pixel of font size.
  const measure = size => size * 20
  assert.deepEqual(fit.fitFontSize(measure, 1000, 20, 80), { size: 50, fits: true })
  assert.deepEqual(fit.fitFontSize(measure, 5000, 20, 80), { size: 80, fits: true })
})

test('a text too long for the smallest size falls back to scrolling', () => {
  assert.deepEqual(
    fit.fitFontSize(size => size * 100, 1000, 20, 80),
    { size: 20, fits: false }
  )
})

test('a short or nearly silent take is flagged before saving', () => {
  assert.deepEqual(
    checks.takeWarnings({ durationSeconds: 30, peakLevel: 0.5, estimatedSeconds: 35 }),
    []
  )
  assert.match(
    checks.takeWarnings({ durationSeconds: 10, peakLevel: 0.5, estimatedSeconds: 35 }).join(),
    /korter dan de geschatte leestijd/
  )
  assert.match(
    checks.takeWarnings({ durationSeconds: 30, peakLevel: 0.005, estimatedSeconds: 35 }).join(),
    /vrijwel stil/
  )
})

test('the microphone goes back after a minute out of sight, counted from when the tab already was', t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const doc = Object.assign(new EventTarget(), { visibilityState: 'hidden' })
  globalThis.document = doc
  t.after(() => delete globalThis.document)
  const show = state => {
    doc.visibilityState = state
    doc.dispatchEvent(new Event('visibilitychange'))
  }
  let released = 0
  const stop = hidden.afterHidden(60_000, () => released++)
  t.mock.timers.tick(59_999)
  assert.equal(released, 0)
  t.mock.timers.tick(1)
  assert.equal(released, 1, 'a take that ended while hidden starts the minute')

  show('hidden')
  show('visible')
  t.mock.timers.tick(60_000)
  assert.equal(released, 1, 'coming back in time keeps it')
  show('hidden')
  t.mock.timers.tick(60_000)
  assert.equal(released, 2, 'hiding the tab starts a new minute')
  stop()
})
