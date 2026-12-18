import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createTestServer } from './vite-server.mjs'

const server = await createTestServer()
const roster = await server.ssrLoadModule('/src/lib/utils/roster.ts')

test('the roster shows the week from Monday, while Babbel counts from Sunday', () => {
  assert.deepEqual(
    roster.ROSTER_WEEKDAYS.map(day => day.weekday),
    [1, 2, 3, 4, 5, 6, 0]
  )
})

test('a roster becomes one select per weekday and back, leaving out days without a voice', () => {
  const selection = roster.rosterSelection({
    weekdays: [
      { weekday: 0, voice_id: 4, voice_name: 'Anna' },
      { weekday: 3, voice_id: 7, voice_name: 'Bram' },
    ],
  })
  assert.deepEqual(selection, { 0: '4', 1: '', 2: '', 3: '7', 4: '', 5: '', 6: '' })

  selection[3] = ''
  selection[5] = '4'
  assert.deepEqual(roster.rosterUpdate(selection), {
    weekdays: [
      { weekday: 5, voice_id: 4 },
      { weekday: 0, voice_id: 4 },
    ],
  })
})
