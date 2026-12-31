import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createTestServer } from './vite-server.mjs'

const server = await createTestServer()

const edit = '/src/routes/stations/[id=id]/edit'
const { render } = await server.ssrLoadModule('svelte/server')
const { default: FormatEditor } = await server.ssrLoadModule(`${edit}/FormatEditor.svelte`)
const {
  BED,
  EXAMPLES,
  defaultBed,
  elementLabel,
  formatErrors,
  idsUnderBed,
  moveElement,
  newElement,
  schedule,
  stretchBed,
  toFormat,
} = await server.ssrLoadModule(`${edit}/format.ts`)
const { fieldErrorsFromProblem } = await server.ssrLoadModule('/src/lib/api/problems.ts')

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

const assets = [
  { slot: 'opener', kind: 'sound', duration_seconds: 4, mix_point: 3, fade_seconds: null },
  { slot: 'afsluiter', kind: 'speech', duration_seconds: 2, mix_point: null, fade_seconds: null },
  { slot: 'tune', kind: 'sound', duration_seconds: 2, mix_point: null, fade_seconds: null },
]

const renderEditor = (initial, canWrite = true) =>
  render(FormatEditor, { props: { stationId: 1, initial, assets, canWrite } }).body
const ids = list => list.map(e => e.id)

test('a station without a format says it makes no bulletins and offers formats to start from', () => {
  const html = renderEditor({ format: null })
  assert.ok(html.includes('Deze zender maakt nog geen bulletins.'))
  for (const { name } of EXAMPLES) assert.ok(html.includes(name))
  assert.doesNotMatch(html, /Formaat opslaan/)
})

test('blocks render in order with their start times', () => {
  const html = renderEditor({ format })
  assert.doesNotMatch(html, /nog geen bulletins/)
  const blocks = [...html.matchAll(/data-block="([^"]+)"[^>]*aria-label="([^"]+)"/g)]
  assert.deepEqual(
    blocks.map(b => b.slice(1)),
    [
      ['opener', 'Opener, zender'],
      ['intro', 'Intro, mag ontbreken'],
      ['s1', 'Bericht 1'],
      ['silence', 'Stilte'],
    ]
  )
  // 4 s opener, 5 s intro that overlaps it by 2.5 s, 25 s story, 0.5 s silence.
  assert.match(html, /Duurt ongeveer 0:32/)
})

test('blocks that share a name are numbered', () => {
  const gap = id => ({ id, type: 'gap', duration: 1 })
  const elements = [
    gap('a'),
    { id: 's', type: 'story' },
    gap('b'),
    { ...gap('c'), type: 'sound', slot: 'tune' },
  ]
  assert.deepEqual(
    elements.map(e => elementLabel(e, elements)),
    ['Stilte 1', 'Bericht 1', 'Stilte 2', 'Tune']
  )
})

test('a short last block that overlaps a longer one does not shorten the bulletin', () => {
  const elements = [
    { id: 'long', type: 'gap', duration: 20 },
    { id: 'short', type: 'gap', duration: 2, offset: -10 },
  ]
  assert.equal(schedule(elements, null, assets).total, 20)
  assert.equal(schedule(elements, { ...defaultBed(elements), end: 'cut' }, assets).total, 23)
})

test('without write permission nothing can be added', () => {
  const add = /<button(?=[^>]*aria-label="Blok toevoegen")(?=[^>]*\sdisabled)/
  assert.match(renderEditor({ format }, false), add)
  assert.doesNotMatch(renderEditor({ format }), add)
})

test('new blocks get an unused ID, audio that exists and the pause between stories', () => {
  const add = (type, elements = format.elements, at = elements.length) =>
    newElement(type, elements, at, assets)
  assert.equal(add('story').id, 'story-1')
  assert.equal(add('story', [{ id: 'story-1', type: 'story' }]).id, 'story-2')
  assert.deepEqual(add('sound'), {
    id: 'sound-1',
    type: 'sound',
    scope: 'station',
    slot: 'opener',
    required: true,
  })
  assert.equal(add('voice').scope, 'station_voice')

  const [paused, overlapping] = [1.5, -1].map(offset => [{ id: 'a', type: 'story', offset }])
  assert.equal(add('story', paused).offset, 1.5)
  assert.equal(add('story', paused, 0).offset, 1.5)
  assert.equal(add('story', overlapping).offset, undefined)
})

test('the bed stays under its blocks when they move or go', () => {
  const { elements } = format
  const bed = { ...defaultBed(elements), first: 'intro', last: 's1' }
  const under = idsUnderBed(elements, bed)
  assert.deepEqual(under, ['intro', 's1'])

  const moved = moveElement(elements, 1, 3)
  assert.deepEqual(ids(moved), ['opener', 's1', 'silence', 'intro'])
  const stretched = stretchBed(bed, moved, under)
  assert.deepEqual([stretched.first, stretched.last], ['s1', 'intro'])

  const without = elements.filter(e => e.id !== 's1')
  assert.equal(stretchBed(bed, without, under).last, 'intro')
  assert.equal(stretchBed(bed, [elements[0]], under), null)
})

test('a bed that starts before the first block moves the bulletin back', () => {
  const elements = [{ id: 'a', type: 'story' }]
  const bed = { ...defaultBed(elements), lead_in: { seconds: 4 }, fade_seconds: 1 }
  const { blocks, total } = schedule(elements, bed, assets)
  assert.equal(blocks[0].start, 4)
  assert.equal(total, 30)
  // The station's opener has its mix point at 3 s and no fade of its own.
  const own = { ...bed, scope: 'station', slot: 'opener', lead_in: { cue: 'mix_point' } }
  assert.equal(schedule(elements, { ...own, fade_seconds: null }, assets).total, 28)
})

test('an emptied lead-in is saved as zero', () => {
  const bed = defaultBed(format.elements)
  assert.deepEqual(toFormat(format.elements, bed), { ...format, bed })
  assert.deepEqual(toFormat([], { ...bed, lead_in: { seconds: undefined } }).bed.lead_in, {
    seconds: 0,
  })
  assert.equal(toFormat([], null).bed, null)
})

test('a bed that needs a cue its sound lacks is reported', () => {
  const show = (slot, change) => {
    const bed = { ...defaultBed(format.elements), scope: 'station', slot, ...change }
    return renderEditor({ format: { ...format, bed } })
  }
  assert.doesNotMatch(show('opener'), /role="alert"/)
  assert.match(show('tune'), /geen mixpunt/)
  assert.doesNotMatch(show('tune', { lead_in: { seconds: 1 } }), /role="alert"/)
  assert.match(show('opener', { end: 'backtime' }), /geen eigen einde na de lus/)
  // Speech under the bulletin is refused on save.
  assert.doesNotMatch(show('afsluiter'), /role="alert"/)
})

test('format errors appear at their block, the bed or the format', () => {
  const errors = fieldErrorsFromProblem({
    errors: [
      {
        field: 'elements[2].slot',
        code: 'not_found',
        message: 'the station has no "jingle" asset',
      },
      { field: 'elements[2].offset', code: 'invalid_type' },
      { field: 'elements[0].id', code: 'duplicate' },
      { field: 'bed.first', code: 'not_found' },
      { field: 'elements', code: 'required' },
    ],
  })
  assert.deepEqual(formatErrors(errors, format.elements), [
    { id: 's1', text: 'Audio: the station has no "jingle" asset' },
    { id: 's1', text: 'Pauze of overlap: Ongeldig type' },
    { id: 'opener', text: 'Dubbele invoer' },
    { id: BED, text: 'Eerste blok: Bestaat niet (meer)' },
    { id: null, text: 'Voeg minstens één berichtblok toe' },
  ])
})
