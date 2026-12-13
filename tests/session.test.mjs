import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'

let server
let queue
let keys
let fit
let checks
let edit

before(async () => {
  server = await createServer({
    server: { middlewareMode: true, watch: null, ws: false },
    appType: 'custom',
  })
  queue = await server.ssrLoadModule('/src/lib/session/queue.ts')
  keys = await server.ssrLoadModule('/src/lib/session/keys.ts')
  fit = await server.ssrLoadModule('/src/lib/session/fit.ts')
  checks = await server.ssrLoadModule('/src/lib/session/checks.ts')
  edit = await server.ssrLoadModule('/src/lib/session/story-edit.ts')
})

after(async () => {
  await server?.close()
})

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

test("the queue holds the voice's stories without audio, breaking first, then oldest start", () => {
  const stories = [
    story(1, { start_date: '2026-12-15' }),
    story(2, { start_date: '2026-12-13' }),
    story(3, { is_breaking: true, start_date: '2026-12-16' }),
    story(4, { voice_id: 9 }),
    story(5, { audio_file: 'story_5.wav' }),
    story(6, { deleted_at: '2026-12-12T10:00:00Z' }),
    story(7, { status: 'expired' }),
    story(8, { end_date: '2026-12-13' }),
    story(9, { start_date: '2026-12-13' }),
  ]
  assert.deepEqual(
    queue.buildQueue(stories, 3, '2026-12-14').map(s => s.id),
    [3, 2, 9, 1]
  )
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
  const inDialog = { tagName: 'BUTTON', closest: selector => (selector === 'dialog' ? {} : null) }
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
  assert.deepEqual(fit.fitFontSize(measure, 5000, 20, 80), { size: 79, fits: true })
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

test('activating is only offered to users who may edit stories', () => {
  const as = permissions => ({ can: (resource, action) => permissions[resource]?.includes(action) })
  assert.equal(edit.mayActivate(as({ stories: ['read', 'write'] })), true)
  assert.equal(edit.mayActivate(as({ stories: ['read'] })), false)
})

test('a text fix saves only the text, and never an empty one', async () => {
  const calls = []
  const put = async (id, body) => calls.push([id, body])
  assert.equal(await edit.saveStoryText(7, '  Nieuwe tekst \n', put), 'Nieuwe tekst')
  assert.deepEqual(calls, [[7, { text: 'Nieuwe tekst' }]])

  await assert.rejects(edit.saveStoryText(7, '   ', put), /niet leeg/)
  assert.equal(calls.length, 1)
})
