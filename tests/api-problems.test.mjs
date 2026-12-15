import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'

let server
let sdk
let api
let userSchema
let matchId

before(async () => {
  server = await createServer({
    server: { middlewareMode: true, watch: null, ws: false },
    appType: 'custom',
  })
  api = await server.ssrLoadModule('/src/lib/api/client.ts')
  sdk = await server.ssrLoadModule('/src/lib/api/generated/sdk.gen.ts')
  ;({ userSchema } = await server.ssrLoadModule('/src/lib/schemas/user.ts'))
  const { params } = await server.ssrLoadModule('/src/params.ts')
  matchId = id => !('issues' in params.id['~standard'].validate(id))
  const { client } = await server.ssrLoadModule('/src/lib/api/generated/client.gen.ts')
  client.setConfig({ baseUrl: 'https://api.example.test' })
})

after(async () => {
  await server?.close()
})

function problem(status, body) {
  return async () =>
    new Response(JSON.stringify({ status, ...body }), {
      status,
      headers: { 'Content-Type': 'application/problem+json' },
    })
}

const rejection = promise =>
  promise.then(
    () => assert.fail('expected the request to fail'),
    err => err
  )

test('422 field errors become Dutch inline messages and a toast', async () => {
  const err = await rejection(
    sdk.postStories({
      body: {},
      fetch: problem(422, {
        type: 'https://babbel.api/problems/validation-error',
        detail: 'The request contains invalid data',
        errors: [
          {
            field: 'end_date',
            code: 'date_order',
            message: 'end_date cannot be before start_date',
          },
          { field: 'voice_id', code: 'not_found', message: 'no resource with id 999' },
        ],
      }),
    })
  )

  assert.ok(err instanceof api.ApiError)
  assert.equal(err.status, 422)
  assert.equal(err.message, 'Einddatum ligt voor de startdatum')
  assert.deepEqual(api.getFieldErrors(err), {
    end_date: 'Einddatum ligt voor de startdatum',
    voice_id: 'Bestaat niet (meer)',
  })
})

test('date_order reads correctly on start_date too', async () => {
  const err = await rejection(
    sdk.putStoriesId({
      path: { id: 1 },
      body: { start_date: '2026-12-01' },
      fetch: problem(422, {
        errors: [
          { field: 'start_date', code: 'date_order', message: 'end_date before start_date' },
        ],
      }),
    })
  )
  assert.equal(err.message, 'Einddatum ligt voor de startdatum')
  assert.deepEqual(api.getFieldErrors(err), { start_date: 'Einddatum ligt voor de startdatum' })
})

test('conflict, gone and not-found codes use Dutch copy instead of the English detail', async () => {
  const lastAdmin = await rejection(
    sdk.deleteUsersId({
      path: { id: 1 },
      fetch: problem(409, { code: 'user.last_admin', detail: 'Cannot delete the last admin user' }),
    })
  )
  assert.match(lastAdmin.message, /laatste beheerder/)

  const duplicate = await rejection(
    sdk.postStations({
      body: { name: 'Test FM' },
      fetch: problem(409, { code: 'station.duplicate', detail: "Station 'Test FM' exists" }),
    })
  )
  assert.equal(duplicate.message, 'Bestaat al')

  const deleted = await rejection(
    sdk.putStoriesId({
      path: { id: 1 },
      body: { title: 'x' },
      fetch: problem(410, { code: 'story.deleted', deleted_at: '2026-10-11T17:06:13+02:00' }),
    })
  )
  assert.equal(deleted.message, 'Dit bericht staat in de prullenbak, herstel het daar eerst')

  const missing = await rejection(
    sdk.patchStoriesId({
      path: { id: 1 },
      body: { deleted_at: '' },
      fetch: problem(404, { code: 'story.not_found', detail: 'Story with id 1 not found' }),
    })
  )
  assert.equal(missing.message, 'Bestaat niet (meer)')

  const rejectedKey = await rejection(
    sdk.postStoriesIdTts({
      path: { id: 1 },
      fetch: problem(503, {
        code: 'tts.upstream_failed',
        detail: 'TTS upstream ElevenLabs failed',
      }),
    })
  )
  assert.match(rejectedKey.message, /API-sleutel/)
})

test('a shortage keeps its counts and a missing format says so, from a 409 or a failed job', async t => {
  const shortage = await rejection(
    sdk.postStationsIdBulletins({
      path: { id: 1 },
      fetch: problem(409, {
        code: 'bulletin.insufficient_stories',
        detail: '2 playable stories for 3 story blocks',
      }),
    })
  )
  assert.equal(shortage.message, 'Te weinig berichten: 2 met audio voor 3 berichtblokken')

  const { generateBulletin } = await server.ssrLoadModule('/src/lib/api/bulletins.ts')
  const job = { id: 5, status: 'failed', attempt: 1, bulletin_id: null, station_id: 1 }
  for (const [failed, expected] of [
    [
      {
        error_code: 'bulletin.insufficient_stories',
        error_detail: '1 playable stories for 1 story blocks',
      },
      'Te weinig berichten: 1 met audio voor 1 berichtblok',
    ],
    [
      { error_code: 'bulletin.insufficient_stories', error_detail: 'Anna: too few' },
      'Te weinig berichten met audio voor alle berichtblokken (Anna: too few)',
    ],
    [{ error_code: 'bulletin.no_format' }, 'Nog geen formaat: deze zender maakt geen journaals'],
    [
      { error_code: 'bulletin.no_stories', error_detail: '0 playable stories for 3 story blocks' },
      'Te weinig berichten: 0 met audio voor 3 berichtblokken',
    ],
    [
      { error_code: 'bulletin.no_stories', error_detail: 'no stories' },
      'Geen actieve berichten met audio voor deze zender',
    ],
    [
      {
        error_code: 'audio.processing_failed',
        error_detail: 'Audio processing failed during bulletin generation',
      },
      'Audio processing failed during bulletin generation',
    ],
  ]) {
    const fetch = t.mock.fn(async () => Response.json({ ...job, ...failed }, { status: 202 }))
    const { client } = await server.ssrLoadModule('/src/lib/api/generated/client.gen.ts')
    client.setConfig({ fetch })
    const err = await rejection(generateBulletin(1))
    client.setConfig({ fetch: globalThis.fetch })
    assert.equal(err.message, expected)
  }
})

test('a missing or wrong-kind format asset keeps the owner Babbel names', async () => {
  const err = await rejection(
    sdk.putStationsIdFormat({
      path: { id: 1 },
      body: { version: 1, elements: [] },
      fetch: problem(422, {
        errors: [
          {
            field: 'elements[0].slot',
            code: 'not_found',
            message: 'station-voice "Anna" has no "intro" asset',
          },
          {
            field: 'elements[0].slot',
            code: 'not_found',
            message: 'station-voice "Bert" has no "intro" asset',
          },
          {
            field: 'bed.slot',
            code: 'invalid_choice',
            message: 'the station has speech audio in "bed", this reference plays sound',
          },
          { field: 'bed.end', code: 'invalid_choice', message: 'must be cut, fade or backtime' },
        ],
      }),
    })
  )
  assert.deepEqual(api.getFieldErrors(err), {
    'elements[0].slot':
      'station-voice "Anna" has no "intro" asset; station-voice "Bert" has no "intro" asset',
    'bed.slot': 'the station has speech audio in "bed", this reference plays sound',
    'bed.end': 'Ongeldige keuze',
  })
})

test('silent story audio keeps its reason', async () => {
  const err = await rejection(
    sdk.postStoriesIdAudio({
      path: { id: 1 },
      body: { audio: new Blob(['x'], { type: 'audio/wav' }) },
      fetch: problem(422, {
        errors: [{ field: 'audio', code: 'silent_audio', message: 'audio is silent' }],
      }),
    })
  )
  assert.equal(err.message, 'Audiobestand: stil of te zacht, controleer het opnameniveau')
})

test('unknown problems fall back to the server detail', async () => {
  const err = await rejection(
    sdk.getStations({ fetch: problem(500, { detail: 'database exploded' }) })
  )
  assert.equal(err.message, 'database exploded')
  assert.deepEqual(api.getFieldErrors(err), {})
})

test('connection failures get Dutch copy', async () => {
  const err = await rejection(
    sdk.getStations({
      fetch: async () => {
        throw new TypeError('fetch failed')
      },
    })
  )
  assert.equal(err.status, 0)
  assert.equal(err.message, 'Geen verbinding met de server')
})

test('a 401 on a write sends the editor to the login page once, without a toast', async t => {
  const { toast } = await server.ssrLoadModule('/src/lib/stores/toast.ts')
  const toastError = t.mock.method(toast, 'error')
  let leave
  const handler = t.mock.fn(() => new Promise(resolve => (leave = resolve)))
  api.onSessionExpired(handler)
  const save = () =>
    rejection(
      sdk.putStoriesId({
        path: { id: 1 },
        body: { title: 'x' },
        fetch: problem(401, { detail: 'Invalid session' }),
      })
    )

  const [err] = await Promise.all([save(), save()])
  api.notifyMutationError(err, 'Opslaan mislukt')
  assert.equal(err.message, 'Je sessie is verlopen')
  assert.equal(toastError.mock.callCount(), 0)
  assert.equal(handler.mock.callCount(), 1)

  leave()
  await rejection(sdk.deleteStoriesId({ path: { id: 1 }, fetch: problem(401, {}) }))
  assert.equal(handler.mock.callCount(), 2)
  leave()
})

test('a failed move to the login page is logged, not left unhandled', async t => {
  const logged = t.mock.method(console, 'error', () => {})
  api.onSessionExpired(() => Promise.reject(new Error('navigation failed')))
  await rejection(sdk.deleteStoriesId({ path: { id: 1 }, fetch: problem(401, {}) }))
  await new Promise(resolve => setTimeout(resolve))
  assert.equal(logged.mock.callCount(), 1)
})

test('a 401 on a read or a login attempt, a 403 and a 500 keep the session', async t => {
  const handler = t.mock.fn(async () => {})
  api.onSessionExpired(handler)

  await rejection(sdk.getStations({ fetch: problem(401, {}) }))
  await rejection(
    sdk.postSessions({ body: { username: 'a', password: 'b' }, fetch: problem(401, {}) })
  )
  for (const status of [403, 500]) {
    await rejection(sdk.deleteStoriesId({ path: { id: 1 }, fetch: problem(status, {}) }))
  }
  assert.equal(handler.mock.callCount(), 0)
})

test('a rejected login shows a fixed message, not the text from the link', async t => {
  const { load } = await server.ssrLoadModule('/src/routes/+page.ts')
  const { toast } = await server.ssrLoadModule('/src/lib/stores/toast.ts')
  const shown = t.mock.method(toast, 'error', () => {})
  for (const search of ['', '?error=Bel+0800-1234']) {
    const url = new URL(`https://example.test/${search}`)
    await rejection(load({ url, parent: async () => ({ user: null }) }))
  }
  assert.deepEqual(
    shown.mock.calls.map(call => call.arguments[0]),
    ['Inloggen mislukt. Probeer het opnieuw.']
  )
})

test('route IDs must be positive integers', () => {
  for (const id of ['1', '42', '9007199254740991']) assert.equal(matchId(id), true, id)
  for (const id of ['0', '-1', '1.5', 'abc', '007', '1e3', '9007199254740992']) {
    assert.equal(matchId(id), false, id)
  }
})

test('password length follows Babbel: 8 code points minimum, 72 UTF-8 bytes maximum', () => {
  const valid = password =>
    userSchema.safeParse({
      username: 'editor1',
      full_name: 'Ed',
      email: '',
      password,
      confirmPassword: password,
      role: 'editor',
    }).success

  assert.equal(valid('😀'.repeat(4)), false)
  assert.equal(valid('😀'.repeat(8)), true)
  assert.equal(valid('é'.repeat(36)), true)
  assert.equal(valid('é'.repeat(37)), false)
})
