import assert from 'node:assert/strict'
import { before, test } from 'node:test'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'

// The worklet runs in AudioWorkletGlobalScope; these stand in for its globals.
let Processor

before(async () => {
  globalThis.AudioWorkletProcessor = class {
    constructor() {
      this.port = {
        sent: [],
        onmessage: null,
        postMessage: message => this.port.sent.push(message),
      }
    }
  }
  globalThis.registerProcessor = (_name, processor) => (Processor = processor)
  await import(pathToFileURL(resolve('src/lib/audio/recorder-worklet.js')).href)
})

function blocks(processor, channels, count) {
  for (let i = 0; i < count; i++) processor.process([channels.map(c => new Float32Array(c))])
}

test('a microphone on the second channel of a stereo input is not lost', () => {
  const processor = new Processor()
  const silent = new Array(128).fill(0)
  const voice = new Array(128).fill(0.5)

  blocks(processor, [silent, voice], 16)
  const [message] = processor.port.sent
  assert.equal(message.type, 'samples')
  assert.equal(message.samples.length, 2048, 'blocks are batched')
  assert.ok(
    message.samples.every(sample => sample === 0.25),
    'channels are averaged to mono'
  )
  assert.equal(message.peak, 0.25)
})

test('a mono input passes through unchanged', () => {
  const processor = new Processor()
  blocks(processor, [new Array(128).fill(-0.3)], 16)
  assert.ok(processor.port.sent[0].samples.every(sample => Math.abs(sample + 0.3) < 1e-6))
})

test('a flush hands over a partial batch, then confirms', () => {
  const processor = new Processor()
  blocks(processor, [new Array(128).fill(0.1)], 3)
  assert.equal(processor.port.sent.length, 0)

  processor.port.onmessage({ data: { type: 'flush' } })
  assert.equal(processor.port.sent[0].samples.length, 384)
  assert.deepEqual(processor.port.sent[1], { type: 'flushed' })
})
