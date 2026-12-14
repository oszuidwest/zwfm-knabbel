import assert from 'node:assert/strict'
import { after, afterEach, test } from 'node:test'
import { get } from 'svelte/store'
import { createServer } from 'vite'

const server = await createServer({
  server: { middlewareMode: true, watch: null, ws: false },
  appType: 'custom',
})
after(() => server.close())

const edit = '/src/routes/voices/[id=id]/edit'
const { render } = await server.ssrLoadModule('svelte/server')
const { default: StationConfigDashboard } = await server.ssrLoadModule(
  `${edit}/StationConfigDashboard.svelte`
)
const { createStationCard } = await server.ssrLoadModule(
  `${edit}/station-config-controller.svelte.ts`
)
const { shouldConfirmLeave } = await server.ssrLoadModule(`${edit}/station-config.ts`)
const { audioFileProblem } = await server.ssrLoadModule('/src/lib/audio/upload.ts')
const { client } = await server.ssrLoadModule('/src/lib/api/generated/client.gen.ts')
const { toast } = await server.ssrLoadModule('/src/lib/stores/toast.ts')

afterEach(() => {
  for (const shown of get(toast)) toast.remove(shown.id)
})

const radio = { id: 7, name: 'Radio' }
const jingle = { audio_file: 'j.wav', audio_url: '/station-voices/4/audio' }
const linkedCard = fields => createStationCard(radio, 2, { id: 4, mix_point: 2, ...fields })

function renderDashboard(config) {
  return render(StationConfigDashboard, { props: { cards: [config], disabled: false } }).body
}

test('a linked station offers an upload for each slot, or the file waiting for it', () => {
  const station = linkedCard({
    ...jingle,
    audio_file: '',
    outro_file: 'old.wav',
    // Without a duration, which Babbel may leave out.
    outro_url: '/outro',
  })
  station.outro.file = new File(['x'], 'stil.wav')
  const html = renderDashboard(station)
  assert.match(html, /<input id="jingle-input-7"/)
  assert.match(html, /<input id="intro-input-7"/)
  assert.match(html, /<input id="outro-pending-7"/)
  assert.ok(html.includes('aria-label="Outro voor Radio annuleren"'))
})

test('a stored intro plays with its duration and can be removed; the jingle cannot', () => {
  const html = renderDashboard(
    linkedCard({
      ...jingle,
      intro_file: 'i.wav',
      intro_url: '/station-voices/4/intro',
      intro_duration_seconds: 3.24,
      outro_file: '',
      outro_url: '/station-voices/4/outro',
    })
  )
  assert.match(html, /<audio[^>]+src="[^"]*\/station-voices\/4\/audio"/)
  assert.match(html, /<audio[^>]+src="[^"]*\/station-voices\/4\/intro"/)
  assert.ok(html.includes('aria-label="Outro voor Radio kiezen"'))
  assert.match(html, /<input id="intro-replace-7"/)
  assert.ok(html.includes('3.2s'))
  assert.ok(html.includes('aria-label="Intro voor Radio verwijderen"'))
  assert.ok(!html.includes('aria-label="Jingle voor Radio verwijderen"'))
})

test('the bed options show the stored loop and fade-out, once there is a jingle', () => {
  const html = renderDashboard(linkedCard({ ...jingle, bed_loop: true, bed_fade_out: 2.5 }))
  // Any attribute order: the controls carry their station's name.
  assert.match(html, /<input(?=[^>]*aria-label="Jingle herhalen voor Radio")(?=[^>]*\schecked\b)/)
  assert.match(
    html,
    /<input(?=[^>]*aria-label="Uitfaden voor Radio")(?=[^>]*max="30")(?=[^>]*value="2.5")/
  )

  const withoutJingle = renderDashboard(linkedCard())
  assert.ok(!withoutJingle.includes('bedFadeOut-7'))
  assert.ok(!withoutJingle.includes('Jingle herhalen'))

  const unlinked = renderDashboard(createStationCard(radio, 2))
  assert.ok(!unlinked.includes('intro-input-7'))
  assert.ok(!unlinked.includes('bedFadeOut-7'))
})

test('leaving with a chosen file asks, except for the login page', () => {
  const card = linkedCard()
  card.selectFile('intro', new File(['x'], 'a.wav'))
  assert.equal(shouldConfirmLeave([card], '/voices'), true)
  assert.equal(shouldConfirmLeave([card], '/login'), false)
  card.selectFile('intro', null)
  assert.equal(shouldConfirmLeave([card], '/voices'), false)
})

test('a file is accepted by audio type or extension, up to 100 MB', () => {
  const check = (name, type, size) => audioFileProblem({ name, type, size })
  const limit = 100 * 1024 * 1024
  assert.equal(check('recording', 'audio/wav', limit), null)
  assert.equal(check('a.flac', '', 10), null)
  assert.equal(check('a.pdf', 'application/pdf', 10), 'a.pdf is geen audiobestand')
  assert.equal(check('a.wav', 'audio/wav', limit + 1), 'a.wav is groter dan 100 MB')
})

const lastToast = () => get(toast).at(-1)

const routes = calls => calls.map(r => `${r.method} ${new URL(r.url).pathname}`)
const offline = () => Response.error()

const wav = name => new File(['x'], name, { type: 'audio/wav' })

function setup(respond = () => Response.json({ id: 9 }), config = linkedCard()) {
  const calls = []
  client.setConfig({
    baseUrl: 'https://api.example.test',
    fetch: async request => {
      calls.push(request)
      return respond(request)
    },
  })
  return { config, calls }
}

test('a setting is saved only when changed, and a failed save puts it back', async () => {
  const saved = setup()
  await saved.config.save('mix_point')

  saved.config.bed_fade_out = 3
  const saving = saved.config.save('bed_fade_out')
  saved.config.mix_point = 5
  await saved.config.save('mix_point') // The fade-out PUT still locks the card.
  await saving
  await saved.config.save('bed_fade_out') // Already saved.
  assert.deepEqual(routes(saved.calls), ['PUT /api/v1/station-voices/4'])
  assert.deepEqual(await saved.calls[0].json(), { bed_fade_out: 3 })

  const failed = setup(offline)
  failed.config.bed_loop = true
  await failed.config.save('bed_loop')
  assert.deepEqual(routes(failed.calls), ['PUT /api/v1/station-voices/4'])
  assert.deepEqual(await failed.calls[0].json(), { bed_loop: true })
  assert.equal(failed.config.bed_loop, false)
  assert.equal(lastToast().type, 'error')
})

test('an uploaded intro is read back with its duration', async () => {
  const { config, calls } = setup(() =>
    Response.json({
      intro_file: 'intro.wav',
      intro_url: '/station-voices/4/intro',
      intro_duration_seconds: 2.5,
    })
  )
  config.intro.file = wav('intro.wav')

  await config.upload('intro')

  assert.deepEqual(routes(calls), [
    'POST /api/v1/station-voices/4/intro',
    'GET /api/v1/station-voices/4',
  ])
  assert.equal((await calls[0].formData()).get('intro').name, 'intro.wav')
  assert.match(config.intro.audio.url, /^\/station-voices\/4\/intro\?v=\d+$/)
  assert.equal(config.intro.audio.durationSeconds, 2.5)
  assert.equal(config.intro.file, null)
  assert.partialDeepStrictEqual(lastToast(), {
    type: 'success',
    message: 'Intro voor Radio geüpload',
  })
})

test('an upload whose refresh fails still shows the uploaded file', async () => {
  for (const [slot, path] of [
    ['jingle', 'audio'],
    ['outro', 'outro'],
  ]) {
    const { config, calls } = setup(r => (r.method === 'GET' ? offline() : Response.json({})))

    config[slot].file = wav('a.wav')
    await config.upload(slot)

    assert.equal(routes(calls)[0], `POST /api/v1/station-voices/4/${path}`)
    assert.equal((await calls[0].formData()).get(slot).name, 'a.wav')
    assert.match(config[slot].audio.url, new RegExp(`^/station-voices/4/${path}\\?v=\\d+$`))
    assert.equal(config[slot].file, null, slot)
    assert.equal(lastToast().type, 'warning', slot)
  }
})

test('a rejected upload keeps the chosen file and names the station and the field', async () => {
  const file = wav('stil.wav')
  const { config } = setup(() =>
    Response.json({ errors: [{ field: 'intro', code: 'silent_audio' }] }, { status: 422 })
  )

  config.intro.file = file
  const upload = config.upload('intro')
  config.mix_point = 14
  await upload

  assert.equal(config.intro.file, file)
  assert.equal(config.mix_point, 14)
  assert.equal(config.saving, false)
  assert.partialDeepStrictEqual(lastToast(), {
    type: 'error',
    message: 'Radio: Intro: stil of te zacht, controleer het opnameniveau',
  })
})

test('removing an intro asks first, names a waiting file and clears it only when confirmed', async t => {
  const answers = [false, true]
  const confirm = t.mock.fn(() => answers.shift())
  globalThis.confirm = confirm
  t.after(() => delete globalThis.confirm)
  const { config, calls } = setup(
    undefined,
    linkedCard({ intro_file: 'old.wav', intro_url: '/intro' })
  )
  config.intro.file = wav('nieuw.wav')

  await config.remove('intro')
  assert.deepEqual(calls, [])
  assert.ok(config.intro.audio)

  await config.remove('intro')
  assert.deepEqual(routes(calls), ['DELETE /api/v1/station-voices/4/intro'])
  assert.equal(config.intro.audio, null)
  assert.equal(config.intro.file, null)
  assert.match(confirm.mock.calls[0].arguments[0], /Intro voor Radio/)
  assert.match(confirm.mock.calls[0].arguments[0], /nieuw\.wav is nog niet geüpload en vervalt ook/)
})

test('unlinking names the stored audio and keeps the link when declined', async t => {
  const confirm = t.mock.fn(() => false)
  globalThis.confirm = confirm
  t.after(() => delete globalThis.confirm)

  for (const [audio, expected] of [
    [jingle, 'De jingle van deze zender wordt verwijderd.'],
    [{ outro_file: 'o.wav' }, 'De outro van deze zender wordt verwijderd.'],
    [
      { ...jingle, intro_file: 'i.wav', outro_file: 'o.wav' },
      'De jingle, intro en outro van deze zender worden verwijderd.',
    ],
  ]) {
    const { config, calls } = setup(undefined, linkedCard(audio))
    await config.toggle()
    assert.equal(confirm.mock.calls.at(-1).arguments[0], `Radio ontkoppelen? ${expected}`)
    assert.equal(config.stationVoiceId, 4)
    assert.deepEqual(calls, [])
  }

  // A chosen file that was not uploaded goes too, so it is asked about and kept when declined.
  const pending = linkedCard()
  pending.selectFile('intro', wav('i.wav'))
  await pending.toggle()
  assert.match(confirm.mock.calls.at(-1).arguments[0], /De intro van deze zender wordt verwijderd/)
  assert.equal(pending.intro.file.name, 'i.wav')
})

test('a failed link or unlink keeps the original station-voice', async () => {
  const unlink = setup(offline)
  await unlink.config.toggle()
  assert.equal(unlink.config.stationVoiceId, 4)

  const link = setup(offline, createStationCard(radio, 2))
  await link.config.toggle()
  assert.equal(link.config.stationVoiceId, null)
})

test('unlinking without audio resets the settings and the voice can be linked again', async () => {
  const { config, calls } = setup(undefined, linkedCard({ bed_loop: true, bed_fade_out: 2.5 }))

  await config.toggle()
  assert.equal(config.stationVoiceId, null)
  assert.deepEqual([config.mix_point, config.bed_loop, config.bed_fade_out], [0, false, 0])

  await config.toggle()
  assert.deepEqual(routes(calls), [
    'DELETE /api/v1/station-voices/4',
    'POST /api/v1/station-voices',
  ])
  assert.deepEqual(await calls[1].json(), { station_id: 7, voice_id: 2, mix_point: 0 })
  assert.equal(config.stationVoiceId, 9)
})
