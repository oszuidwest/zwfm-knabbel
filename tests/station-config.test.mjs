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
const { onSessionExpired } = await server.ssrLoadModule('/src/lib/api/client.ts')
const { toast } = await server.ssrLoadModule('/src/lib/stores/toast.ts')

afterEach(() => {
  for (const shown of get(toast)) toast.remove(shown.id)
})

const radio = { id: 7, name: 'Radio' }
const asset = (slot, fields) => ({
  slot,
  kind: 'sound',
  duration_seconds: 12.34,
  mix_point: null,
  loop_start: null,
  loop_end: null,
  fade_seconds: null,
  audio_url: `/station-voices/4/assets/${slot}/audio`,
  updated_at: '2026-12-15T10:00:00Z',
  ...fields,
})
const jingle = asset('jingle', {
  mix_point: 2.5,
  loop_start: 2.5,
  loop_end: 12.34,
  fade_seconds: 3,
})
const intro = asset('intro', { kind: 'speech', duration_seconds: 3.2 })
const linkedCard = (assets = []) => createStationCard(radio, 2, 4, assets)

function renderDashboard(config) {
  return render(StationConfigDashboard, { props: { cards: [config], disabled: false } }).body
}

test('a linked station lists its assets with kind, length and cues; an unlinked one has none', () => {
  const html = renderDashboard(linkedCard([intro, jingle]))
  assert.match(html, /<audio[^>]+src="[^"]*\/station-voices\/4\/assets\/jingle\/audio\?v=/)
  assert.ok(html.includes('mixpunt 2.5s · lus 2.5s–12.3s · uitfaden 3.0s'))
  assert.ok(html.includes('Spraak'))
  assert.ok(html.includes('aria-label="intro voor Radio vervangen"'))
  assert.ok(html.includes('aria-label="jingle voor Radio verwijderen"'))
  assert.ok(html.includes('aria-label="Audio toevoegen voor Radio"'))

  const unlinked = renderDashboard(createStationCard(radio, 2))
  assert.ok(!unlinked.includes('Audio toevoegen'))
})

test('the upload form offers cues for sound only', () => {
  const card = linkedCard()
  card.assets.edit()
  assert.ok(renderDashboard(card).includes('Mixpunt (s)'))
  card.assets.draft.kind = 'speech'
  assert.ok(!renderDashboard(card).includes('Mixpunt (s)'))
})

test('leaving with a chosen file asks, except for the login page', () => {
  const card = linkedCard()
  card.assets.edit()
  card.assets.selectFile(new File(['x'], 'a.wav'))
  assert.equal(shouldConfirmLeave([card], '/voices'), true)
  assert.equal(shouldConfirmLeave([card], '/login'), false)
  card.assets.draft = null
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

/** Records the writes. An asset list reload gets stored, by default what the card shows, or its response. */
function setup(
  respond = () => Response.json({ id: 9 }),
  config = linkedCard(),
  stored = JSON.parse(JSON.stringify(config.assets?.assets ?? []))
) {
  const calls = []
  client.setConfig({
    baseUrl: 'https://api.example.test',
    fetch: async request => {
      if (request.method === 'GET')
        return Array.isArray(stored) ? Response.json({ data: stored }) : stored()
      calls.push(request)
      return respond(request)
    },
  })
  return { config, calls }
}

test('a sound upload sends its cues and joins the list in slot order', async () => {
  const stored = asset('bed', { mix_point: 1.5 })
  const { config, calls } = setup(
    () => Response.json(stored, { status: 201 }),
    linkedCard([jingle])
  )
  const list = config.assets
  list.edit()
  Object.assign(list.draft, {
    slot: 'bed',
    mix_point: 1.5,
    loop_start: undefined,
    file: wav('b.wav'),
  })

  await list.upload()

  assert.deepEqual(routes(calls), ['POST /api/v1/station-voices/4/assets/bed'])
  const form = await calls[0].formData()
  assert.equal(form.get('audio').name, 'b.wav')
  assert.equal(form.get('kind'), 'sound')
  assert.equal(form.get('mix_point'), '1.5')
  assert.equal(form.get('loop_start'), null)
  assert.deepEqual(
    list.assets.map(a => a.slot),
    ['bed', 'jingle']
  )
  assert.equal(list.draft, null)
  assert.equal(lastToast().type, 'success')
})

test('replacing speech keeps the slot and sends no cues', async () => {
  const { config, calls } = setup(
    () => Response.json({ ...intro, duration_seconds: 4 }),
    linkedCard([intro])
  )
  const list = config.assets
  list.edit(intro)
  list.draft.mix_point = 1
  list.draft.file = wav('i.wav')

  await list.upload()

  assert.deepEqual(routes(calls), ['POST /api/v1/station-voices/4/assets/intro'])
  const form = await calls[0].formData()
  assert.deepEqual([...form.keys()].sort(), ['audio', 'kind'])
  assert.equal(list.assets.length, 1)
  assert.equal(list.assets[0].duration_seconds, 4)
})

test('an upload without a valid, new slot or a file is not sent', async () => {
  const { config, calls } = setup(undefined, linkedCard([jingle]))
  const list = config.assets
  list.edit()
  list.draft.slot = 'Jingle 2'
  await list.upload()
  assert.deepEqual(Object.keys(list.errors).sort(), ['audio', 'slot'])

  // Adding must not replace an existing slot behind the operator's back.
  list.draft.slot = 'jingle'
  list.selectFile(wav('j.wav'))
  await list.upload()
  assert.equal(list.errors.slot, 'Dit slot bestaat al, gebruik Vervang')

  // A rejected file drops the one chosen before.
  list.selectFile(new File(['x'], 'a.pdf', { type: 'application/pdf' }))
  assert.equal(list.draft.file, null)
  assert.deepEqual(calls, [])
})

test('a rejected upload keeps the form and shows the field errors', async () => {
  const { config } = setup(() =>
    Response.json({ errors: [{ field: 'loop_end', code: 'out_of_range' }] }, { status: 422 })
  )
  const list = config.assets
  list.edit()
  Object.assign(list.draft, { slot: 'bed', loop_start: 1, loop_end: 99, file: wav('b.wav') })

  await list.upload()

  assert.equal(list.draft.file.name, 'b.wav')
  assert.deepEqual(list.errors, { loop_end: 'Buiten het toegestane bereik' })
  assert.equal(list.saving, false)
  assert.partialDeepStrictEqual(lastToast(), {
    type: 'error',
    message: 'Radio: Lus einde: buiten het toegestane bereik',
  })
})

test('removing an asset asks first and removes it only when confirmed', async t => {
  const answers = [false, true]
  const confirm = t.mock.fn(() => answers.shift())
  globalThis.confirm = confirm
  t.after(() => delete globalThis.confirm)
  const { config, calls } = setup(() => new Response(null, { status: 204 }), linkedCard([intro]))

  await config.assets.remove('intro')
  assert.deepEqual(calls, [])
  assert.equal(config.assets.assets.length, 1)

  await config.assets.remove('intro')
  assert.deepEqual(routes(calls), ['DELETE /api/v1/station-voices/4/assets/intro'])
  assert.deepEqual(config.assets.assets, [])
  assert.match(confirm.mock.calls[0].arguments[0], /intro voor Radio/)
})

test('unlinking names the stored audio and a chosen file, and keeps the link when declined', async t => {
  const confirm = t.mock.fn(() => false)
  globalThis.confirm = confirm
  t.after(() => delete globalThis.confirm)

  const { config, calls } = setup(undefined, linkedCard([intro, jingle]))
  config.assets.edit()
  config.assets.selectFile(wav('o.wav'))
  await config.toggle()
  assert.equal(
    confirm.mock.calls[0].arguments[0],
    'Radio ontkoppelen? De audio van deze zender gaat verloren: intro, jingle en het gekozen bestand o.wav.'
  )
  assert.equal(config.stationVoiceId, 4)
  assert.deepEqual(calls, [])
})

test('a failed link, unlink or asset reload changes nothing; an expired session moves to the login page', async t => {
  const unlink = setup(offline)
  await unlink.config.toggle()
  assert.equal(unlink.config.stationVoiceId, 4)

  const link = setup(offline, createStationCard(radio, 2))
  await link.config.toggle()
  assert.equal(link.config.stationVoiceId, null)

  const reload = setup(undefined, linkedCard([intro]), offline)
  await reload.config.assets.remove('intro')
  assert.partialDeepStrictEqual(lastToast(), {
    type: 'error',
    message: 'Radio: audio laden mislukt',
  })
  await reload.config.toggle()
  assert.deepEqual(reload.calls, [])
  assert.equal(reload.config.stationVoiceId, 4)

  const expired = t.mock.fn(async () => {})
  onSessionExpired(expired)
  const session = setup(undefined, linkedCard([intro]), () => Response.json({}, { status: 401 }))
  await session.config.assets.remove('intro')
  assert.equal(expired.mock.callCount(), 1)
  assert.deepEqual(session.calls, [])
})

test('unlinking without audio clears the assets and linking again starts empty', async () => {
  const { config, calls } = setup()

  await config.toggle()
  assert.equal(config.stationVoiceId, null)
  assert.equal(config.assets, null)

  await config.toggle()
  assert.deepEqual(routes(calls), [
    'DELETE /api/v1/station-voices/4',
    'POST /api/v1/station-voices',
  ])
  assert.deepEqual(await calls[1].json(), { station_id: 7, voice_id: 2 })
  assert.equal(config.stationVoiceId, 9)
  assert.equal(config.assets.ownerId, 9)
  assert.deepEqual(config.assets.assets, [])
})

test('a change made elsewhere since the card loaded stops a remove, replace or add', async t => {
  const confirm = t.mock.fn(() => true)
  globalThis.confirm = confirm
  t.after(() => delete globalThis.confirm)
  const newer = { ...intro, duration_seconds: 5, updated_at: '2026-12-15T11:00:00Z' }
  const stored = [newer]
  const { config, calls } = setup(undefined, linkedCard([intro]), stored)
  const list = config.assets

  await list.remove('intro')
  assert.equal(confirm.mock.callCount(), 0)
  assert.deepEqual(list.assets, [newer])
  assert.partialDeepStrictEqual(lastToast(), {
    type: 'warning',
    message: 'intro voor Radio is intussen gewijzigd. Bekijk de nieuwe stand en begin opnieuw.',
  })

  // A replacement opened before the change, while the list now shows it.
  list.edit(intro)
  list.draft.file = wav('i.wav')
  await list.upload()
  assert.deepEqual(calls, [])

  stored.push(asset('bed'))
  list.edit()
  Object.assign(list.draft, { slot: 'bed', file: wav('b.wav') })
  await list.upload()
  assert.equal(list.draft.file.name, 'b.wav')
  assert.match(lastToast().message, /^bed voor Radio is intussen gewijzigd/)

  // Removed elsewhere: replacing it does not add it back.
  stored.splice(0)
  list.edit(newer)
  list.draft.file = wav('i.wav')
  await list.upload()
  assert.match(lastToast().message, /^intro voor Radio is intussen gewijzigd/)
  assert.deepEqual(calls, [])
})

test('unlinking asks once about the audio Babbel holds, also when the card showed none', async t => {
  const confirm = t.mock.fn(() => false)
  globalThis.confirm = confirm
  t.after(() => delete globalThis.confirm)
  const { config, calls } = setup(undefined, linkedCard(), [jingle])

  await Promise.all([config.toggle(), config.toggle()])

  assert.equal(confirm.mock.callCount(), 1)
  assert.match(confirm.mock.calls[0].arguments[0], /verloren: jingle\./)
  assert.deepEqual(calls, [])
})
