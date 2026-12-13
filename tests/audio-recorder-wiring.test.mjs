import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'

let server
let render
let EditorPage
let StoryEditForm
let ReadMode
let postStoriesIdAudio
let client

before(async () => {
  server = await createServer({
    server: { middlewareMode: true, watch: null, ws: false },
    appType: 'custom',
  })
  ;({ render } = await server.ssrLoadModule('svelte/server'))
  ;({ default: EditorPage } = await server.ssrLoadModule('/tests/fixtures/EditorPage.svelte'))
  ;({ default: StoryEditForm } = await server.ssrLoadModule(
    '/src/routes/stories/[id=id]/edit/StoryEditForm.svelte'
  ))
  ;({ default: ReadMode } = await server.ssrLoadModule('/src/lib/components/ReadMode.svelte'))
  ;({ postStoriesIdAudio } = await server.ssrLoadModule('/src/lib/api/generated/sdk.gen.ts'))
  ;({ client } = await server.ssrLoadModule('/src/lib/api/generated/client.gen.ts'))
})

after(async () => {
  await server?.close()
})

function editData(story) {
  return {
    story: {
      id: 1,
      title: 'Titel',
      text: 'Tekst',
      status: 'draft',
      start_date: '2026-11-01',
      end_date: '2026-11-30',
      weekdays: 127,
      voice_id: 3,
      ...story,
    },
    voices: [{ id: 3, name: 'Anna' }],
    bulletins: [],
    bulletinsTotal: 0,
    bulletinsPageSize: 20,
  }
}

function recordButton(html) {
  return html.match(
    /<button[^>]*>(?:(?!<\/button>)[\s\S])*Opnemen(?:(?!<\/button>)[\s\S])*<\/button>/
  )?.[0]
}

test('editors can record next to the file picker', () => {
  const html = render(EditorPage, { props: { page: StoryEditForm, data: editData() } }).body
  const button = recordButton(html)
  assert.ok(button, 'the recorder is shown')
  assert.doesNotMatch(button, /disabled/)
})

test('recording waits for a voice, like the upload', () => {
  const html = render(EditorPage, {
    props: { page: StoryEditForm, data: editData({ voice_id: null }) },
  }).body
  assert.match(recordButton(html), /disabled/)
})

test('readers get no recorder', () => {
  const html = render(EditorPage, {
    props: { page: StoryEditForm, data: editData(), permissions: { stories: ['read'] } },
  }).body
  assert.equal(recordButton(html), undefined)
})

test('read mode offers recording only when asked to', () => {
  const plain = render(ReadMode, { props: { text: 'Tekst', onclose: () => {} } }).body
  assert.doesNotMatch(plain, /aria-label="Opnemen"/)

  const recording = render(ReadMode, {
    props: {
      text: 'Tekst',
      onclose: () => {},
      record: { hasVoice: true, onupload: async () => {} },
    },
  }).body
  assert.match(recording, /aria-label="Opnemen"/)
})

test('a take goes through the existing upload as a WAV file', async () => {
  let sent
  client.setConfig({
    baseUrl: 'https://api.example.test',
    fetch: async request => {
      sent = await request.formData()
      return Response.json({ message: 'ok' })
    },
  })

  const take = new File([new Uint8Array(46)], 'opname-20261214-090507.wav', { type: 'audio/wav' })
  await postStoriesIdAudio({ path: { id: 1 }, body: { audio: take } })

  const audio = sent.get('audio')
  assert.equal(audio.name, 'opname-20261214-090507.wav')
  assert.equal(audio.type, 'audio/wav')
})
