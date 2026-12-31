import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createTestServer } from './vite-server.mjs'

const server = await createTestServer()
const { render } = await server.ssrLoadModule('svelte/server')
const { default: EditorPage } = await server.ssrLoadModule('/tests/fixtures/EditorPage.svelte')
const { default: NewStory } = await server.ssrLoadModule('/src/routes/stories/new/+page.svelte')
const { default: StoryEditForm } = await server.ssrLoadModule(
  '/src/routes/stories/[id=id]/edit/StoryEditForm.svelte'
)
const { default: VoicePicker } = await server.ssrLoadModule(
  '/src/lib/components/ui/VoicePicker.svelte'
)
const { createRawSnippet } = await server.ssrLoadModule('svelte')
const { VOICE_KEY } = await server.ssrLoadModule('/src/lib/utils/prefs.ts')

const voices = [
  { id: 3, name: 'Anna' },
  { id: 4, name: 'Bart' },
  { id: 5, name: 'Noor', elevenlabs_voice_id: 'x' },
]
const recording = voice => ({
  voice_id: voice.id,
  voice_name: voice.name,
  duration_seconds: 5,
  audio_url: `/stories/1/audio/${voice.id}`,
})

// The disabled attribute, not a disabled: class.
const disabled = /\sdisabled[\s>=]/

function renderPage(page, data, lastVoice = '') {
  globalThis.localStorage = { getItem: key => (key === VOICE_KEY ? String(lastVoice) : null) }
  const html = render(EditorPage, { props: { page, data: { voices, ...data } } }).body
  delete globalThis.localStorage
  const button = text =>
    html.match(new RegExp(`<button[^>]*>(?=(?:(?!</button>)[\\s\\S])*${text})`))?.[0]
  return { html, button }
}

const editPage = (recordings, lastVoice) =>
  renderPage(
    StoryEditForm,
    {
      story: {
        id: 1,
        title: 'Titel',
        text: 'Tekst',
        status: 'draft',
        start_date: '2026-11-01',
        end_date: '2026-11-30',
        weekdays: 127,
        revision: 7,
        recordings,
      },
      bulletins: [],
      bulletinsTotal: 0,
      bulletinsPageSize: 20,
    },
    lastVoice
  )

test('audio needs a voice first, and the voice last used is already chosen', () => {
  for (const lastVoice of ['', 99]) {
    const { button } = renderPage(NewStory, {}, lastVoice)
    assert.match(button('Opnemen'), disabled)
    assert.match(button('Bestand uploaden'), disabled)
  }
  const { button } = renderPage(NewStory, {}, 3)
  assert.doesNotMatch(button('Opnemen'), disabled)
  assert.doesNotMatch(button('Bestand uploaden'), disabled)
})

test('an AI voice generates its audio instead of recording it', () => {
  const { button } = renderPage(NewStory, {}, 5)
  assert.ok(button('Audio genereren'))
  assert.equal(button('Opnemen'), undefined)
})

test('a story lists a player per voice and offers new audio behind a button', () => {
  const { html, button } = editPage(voices.slice(0, 2).map(recording), 3)
  assert.match(html, /<audio[^>]*src="[^"]*\/stories\/1\/audio\/3\?v=7"/)
  assert.match(html, /<audio[^>]*src="[^"]*\/stories\/1\/audio\/4\?v=7"/)
  assert.ok(html.includes('aria-label="Opname van Bart verwijderen"'))
  assert.ok(html.includes('aria-label="Opname van Bart opnieuw maken"'))
  assert.ok(button('Opname toevoegen'))
  assert.equal(button('Opnemen'), undefined)

  const empty = editPage([], 3)
  assert.doesNotMatch(empty.button('Opnemen'), disabled)
  assert.equal(empty.button('Opname toevoegen'), undefined)
})

test('the voice picker says when a new recording replaces one', () => {
  const children = createRawSnippet(() => ({ render: () => '<i></i>' }))
  const picker = voiceId =>
    render(VoicePicker, {
      props: { voiceId, voices, recordings: [recording(voices[0])], busy: false, children },
    }).body
  assert.ok(picker(3).includes('Anna heeft al een opname.'))
  assert.ok(!picker(4).includes('heeft al een opname.'))
})
