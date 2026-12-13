import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'

let server
let wavHeader
let toInt16

before(async () => {
  server = await createServer({
    server: { middlewareMode: true, watch: null, ws: false },
    appType: 'custom',
  })
  ;({ wavHeader, toInt16 } = await server.ssrLoadModule('/src/lib/audio/wav.ts'))
})

after(async () => {
  await server?.close()
})

function ascii(view, offset, length) {
  return String.fromCharCode(...new Uint8Array(view.buffer, offset, length))
}

test('writes a 16-bit mono PCM header for the recorded sample rate', () => {
  const view = new DataView(wavHeader(3, 44100))
  assert.equal(ascii(view, 0, 4), 'RIFF')
  assert.equal(view.getUint32(4, true), 36 + 6)
  assert.equal(ascii(view, 8, 4), 'WAVE')
  assert.equal(ascii(view, 12, 4), 'fmt ')
  assert.equal(view.getUint32(16, true), 16)
  assert.equal(view.getUint16(20, true), 1, 'PCM')
  assert.equal(view.getUint16(22, true), 1, 'mono')
  assert.equal(view.getUint32(24, true), 44100)
  assert.equal(view.getUint32(28, true), 88200, 'byte rate')
  assert.equal(view.getUint16(32, true), 2, 'block align')
  assert.equal(view.getUint16(34, true), 16, 'bits per sample')
  assert.equal(ascii(view, 36, 4), 'data')
  assert.equal(view.getUint32(40, true), 6)
  assert.equal(view.byteLength, 44)
})

test('converts full scale exactly and clips what lies beyond it', () => {
  assert.equal(toInt16(0), 0)
  assert.equal(toInt16(1), 32767)
  assert.equal(toInt16(-1), -32768)
  assert.equal(toInt16(1.5), 32767)
  assert.equal(toInt16(-3), -32768)
  assert.equal(toInt16(0.5), 16384)
  assert.equal(toInt16(Number.NaN), 0)
})
