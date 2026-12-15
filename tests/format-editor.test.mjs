import assert from 'node:assert/strict'
import { after, test } from 'node:test'
import { createServer } from 'vite'

const server = await createServer({
  server: { middlewareMode: true, watch: null, ws: false },
  appType: 'custom',
})
after(() => server.close())

const edit = '/src/routes/stations/[id=id]/edit'
const { render } = await server.ssrLoadModule('svelte/server')
const { default: FormatEditor } = await server.ssrLoadModule(`${edit}/FormatEditor.svelte`)
const { newElement, moveElement, defaultBed, toFormat, groupFormatErrors } =
  await server.ssrLoadModule(`${edit}/format.ts`)
const sdk = await server.ssrLoadModule('/src/lib/api/generated/sdk.gen.ts')
const api = await server.ssrLoadModule('/src/lib/api/client.ts')
const { client } = await server.ssrLoadModule('/src/lib/api/generated/client.gen.ts')
client.setConfig({ baseUrl: 'https://api.example.test' })

const format = {
  version: 1,
  elements: [
    { id: 'opener', type: 'sound', scope: 'station', slot: 'opener', required: true },
    {
      id: 'intro',
      type: 'voice',
      scope: 'station_voice',
      slot: 'intro',
      required: false,
      offset: -2.5,
    },
    { id: 's1', type: 'story' },
    { id: 'silence', type: 'gap', duration: 0.5 },
  ],
  bed: null,
}

const renderEditor = (initial, canWrite = true) =>
  render(FormatEditor, { props: { stationId: 1, initial, stationSlots: ['opener'], canWrite } })
    .body

test('a station without a format says it makes no bulletins', () => {
  const html = renderEditor({ revision: 0, format: null })
  assert.ok(html.includes('Nog geen formaat: deze zender maakt geen journaals'))
  assert.ok(html.includes('Nog geen blokken'))
})

test('blocks render in order with keyboard reorder buttons that stop at the edges', () => {
  const html = renderEditor({ revision: 3, format })
  assert.ok(!html.includes('Nog geen formaat'))
  assert.match(
    html,
    /1\. Geluid \(opener\)[\s\S]*2\. Stem \(intro\)[\s\S]*3\. Bericht[\s\S]*4\. Stilte/
  )
  assert.match(html, /<button(?=[^>]*aria-label="1\. Geluid \(opener\) omhoog")(?=[^>]*disabled)/)
  assert.match(html, /<button(?=[^>]*aria-label="4\. Stilte omlaag")(?=[^>]*disabled)/)
  assert.match(html, /<button(?=[^>]*aria-label="2\. Stem \(intro\) omhoog")(?![^>]*disabled)/)
  assert.match(html, /<option value="opener">/)
})

test('without write permission nothing can be changed', () => {
  const html = renderEditor({ revision: 3, format }, false)
  assert.doesNotMatch(
    html,
    /<button(?=[^>]*aria-label="2\. Stem \(intro\) omhoog")(?![^>]*disabled)/
  )
})

test('new blocks get unused IDs and moves swap neighbours, not past the edges', () => {
  const story = newElement('story', format.elements)
  assert.deepEqual(story, { id: 'story-1', type: 'story' })
  assert.equal(newElement('story', [...format.elements, story]).id, 'story-2')
  assert.deepEqual(newElement('sound', []), {
    id: 'sound-1',
    type: 'sound',
    scope: 'station',
    slot: '',
    required: true,
  })
  assert.equal(newElement('voice', []).scope, 'station_voice')

  const ids = list => list.map(e => e.id)
  assert.deepEqual(ids(moveElement(format.elements, 2, -1)), ['opener', 's1', 'intro', 'silence'])
  assert.deepEqual(ids(moveElement(format.elements, 3, 1)), ids(format.elements))
  assert.deepEqual(ids(moveElement(format.elements, 0, -1)), ids(format.elements))
})

test('the saved document keeps only the fields of each block type', () => {
  const elements = [
    { id: 's1', type: 'story', scope: 'station', slot: 'left over', offset: undefined },
    { id: 'g', type: 'gap', duration: 1, slot: 'x', offset: 0 },
    { id: 'v', type: 'voice', scope: 'station_voice', slot: 'intro', required: false, offset: NaN },
  ]
  const bed = {
    ...defaultBed(elements),
    lead_in: { seconds: 2, cue: undefined },
    end: 'cut',
    fade_seconds: 3,
  }
  assert.deepEqual(toFormat(elements, bed), {
    version: 1,
    elements: [
      { id: 's1', type: 'story' },
      { id: 'g', type: 'gap', duration: 1, offset: 0 },
      { id: 'v', type: 'voice', scope: 'station_voice', slot: 'intro', required: false },
    ],
    bed: {
      scope: 'station_voice',
      slot: 'jingle',
      required: false,
      first: 's1',
      last: 'v',
      lead_in: { seconds: 2 },
      gain: 0,
      loop: false,
      end: 'cut',
      fade_seconds: 3,
    },
  })
  assert.deepEqual(toFormat(elements, { ...bed, end: 'fade', lead_in: { cue: 'mix_point' } }).bed, {
    ...toFormat(elements, bed).bed,
    end: 'fade',
    fade_seconds: 3,
    lead_in: { cue: 'mix_point' },
  })
  assert.equal(toFormat(elements, { ...bed, fade_seconds: undefined }).bed.fade_seconds, null)
  assert.equal(toFormat([], null).bed, null)
})

test('a rejected PUT puts each field error at its block, the bed or the format', async () => {
  const err = await sdk
    .putStationsIdFormat({
      path: { id: 1 },
      body: format,
      fetch: async () =>
        Response.json(
          {
            status: 422,
            errors: [
              {
                field: 'elements[2].slot',
                code: 'not_found',
                message: 'the station has no "jingle" asset',
              },
              { field: 'elements[2].offset', code: 'invalid_type', message: 'x' },
              { field: 'elements[0].id', code: 'duplicate', message: 'x' },
              { field: 'bed.first', code: 'not_found', message: 'x' },
              { field: 'elements', code: 'required', message: 'x' },
            ],
          },
          { status: 422, headers: { 'Content-Type': 'application/problem+json' } }
        ),
    })
    .then(
      () => assert.fail('expected the request to fail'),
      e => e
    )
  const { blocks, bed, other } = groupFormatErrors(api.getFieldErrors(err))
  assert.deepEqual(blocks.get(2), [
    ['Slot', 'the station has no "jingle" asset'],
    ['Verschuiving', 'Ongeldig type'],
  ])
  assert.deepEqual(blocks.get(0), [['ID', 'Dubbele invoer']])
  assert.deepEqual(bed, [['Eerste blok', 'Bestaat niet (meer)']])
  assert.deepEqual(other, [['Blokken', 'Verplicht']])
})
