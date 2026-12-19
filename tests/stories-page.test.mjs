import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createTestServer } from './vite-server.mjs'

const sort = 'start_date:desc,created_at:desc,id:desc'

const server = await createTestServer()
const { load } = await server.ssrLoadModule('/src/routes/stories/+page.ts')
const { client } = await server.ssrLoadModule('/src/lib/api/generated/client.gen.ts')
client.setConfig({ baseUrl: 'https://api.example.test' })

async function storiesQuery(search, total = 100) {
  let query
  await load({
    url: new URL(`https://example.test/stories${search}`),
    parent: async () => ({ user: { permissions: { stories: ['read'] } } }),
    fetch: async request => {
      query = new URL(request.url).searchParams
      return Response.json({ data: [], total })
    },
  })
  return Object.fromEntries(query)
}

test('sorts by broadcast start date and keeps filters and pagination', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 9, 7, 12).getTime() })

  assert.deepEqual(
    await storiesQuery('?page=2&status=draft&audio=with&date=today&q=oud+%26+nieuw'),
    {
      sort,
      limit: '20',
      offset: '20',
      search: 'oud & nieuw',
      'filter[status]': 'draft',
      'filter[has_audio]': 'true',
      'filter[start_date][lte]': '2026-10-07',
      'filter[end_date][gte]': '2026-10-07',
      'filter[weekdays][band]': '8',
    }
  )
})

test('"Alle statussen" sorts without a status filter', async () => {
  assert.deepEqual(await storiesQuery('?status='), { sort, limit: '20', offset: '0' })
})

test('the trash lists deleted stories, most recently deleted first', async () => {
  assert.deepEqual(await storiesQuery('?trashed=only&status=active'), {
    sort: 'deleted_at:desc,id:desc',
    limit: '20',
    offset: '0',
    trashed: 'only',
    'filter[status]': 'active',
  })
})

test('an unknown trashed value lists active stories', async () => {
  assert.deepEqual(await storiesQuery('?trashed=with'), { sort, limit: '20', offset: '0' })
})

test('unknown date filters do not silently filter by today', async () => {
  assert.deepEqual(await storiesQuery('?date=invalid'), { sort, limit: '20', offset: '0' })
})

test('invalid page numbers never reach the API offset', async () => {
  for (const page of ['-1', '0', '1.5', 'Infinity', 'NaN', '9007199254740991']) {
    assert.deepEqual(await storiesQuery(`?page=${page}`), { sort, limit: '20', offset: '0' })
  }
})

test('restoring the last item on a trash page redirects without losing filters', async () => {
  await assert.rejects(
    storiesQuery('?trashed=only&page=2&status=draft&q=oud#lijst', 20),
    err => err.status === 307 && err.location === '/stories?trashed=only&status=draft&q=oud#lijst'
  )
})

test('out-of-range pages redirect to the last remaining page', async () => {
  await assert.rejects(
    storiesQuery('?page=9&trashed=only', 41),
    err => err.status === 307 && err.location === '/stories?page=3&trashed=only'
  )
  await assert.rejects(
    storiesQuery('?page=2&trashed=only', 0),
    err => err.status === 307 && err.location === '/stories?trashed=only'
  )
  assert.equal((await storiesQuery('?trashed=only', 0)).offset, '0')
})

test('forms and filters list every voice and station, not only the first page', async () => {
  // Babbel's paging: 20 items by default, at most 100 per request. With a shift, each later page
  // starts one item early, as after an insert while paging, and the total is too high.
  const rows = Array.from({ length: 101 }, (_, i) => ({ id: i + 1, story_id: i + 1 }))
  let asked
  let shift
  const fetch = async request => {
    const url = new URL(request.url)
    if (!/\/(voices|stations|station-voices|stories)$/.test(url.pathname))
      return Response.json({ id: 1, data: [] })
    assert.ok(!asked.has(url.href), `asked twice for ${url.href}`)
    asked.add(url.href)
    const offset = Number(url.searchParams.get('offset') ?? 0)
    const limit = Number(url.searchParams.get('limit') ?? 20)
    if (limit > 100) return Response.json({}, { status: 422 })
    const start = offset && offset - shift
    const data = rows.slice(start, start + limit)
    return Response.json({ data, total: rows.length + 2 * shift })
  }
  const permissions = { stories: ['read', 'write'], bulletins: ['read', 'generate'] }
  const user = { permissions: { ...permissions, voices: ['read'], stations: ['read'] } }
  const lists = {
    'stories/new': ['voices'],
    'stories/[id=id]/edit': ['voices'],
    'stories/session': ['voices'],
    'bulletins/new': ['stations'],
    bulletins: ['stations'],
    'voices/[id=id]/edit': ['stations', 'stationVoices'],
    '': ['stationBulletins'],
    'bulletins/[id=id]': ['stories'],
  }
  for (shift of [0, 1]) {
    for (const [route, keys] of Object.entries(lists)) {
      asked = new Set()
      const { load } = await server.ssrLoadModule(`/src/routes/${route}/+page.ts`)
      const url = new URL('https://example.test/')
      const data = await load({ url, params: { id: '1' }, parent: async () => ({ user }), fetch })
      for (const key of keys)
        assert.equal((await data[key]).length, rows.length, `${route} ${key} shift ${shift}`)
    }
  }
})

test('a recording session reads with the voice linked since the app loaded', async () => {
  const { load } = await server.ssrLoadModule('/src/routes/stories/session/+page.ts')
  const user = { voice_id: null, permissions: { stories: ['read', 'write'] } }
  const answer = account => async request =>
    new URL(request.url).pathname.endsWith('/sessions/current')
      ? account
      : Response.json({ data: [], total: 0 })
  const loadWith = fetch => load({ parent: async () => ({ user }), fetch })

  const linked = await loadWith(answer(Response.json({ ...user, voice_id: 2 })))
  assert.equal(linked.account.voice_id, 2)
  const failed = await loadWith(answer(Response.json({}, { status: 500 })))
  assert.equal(failed.account, user, 'without an answer, the session of the app')
})
