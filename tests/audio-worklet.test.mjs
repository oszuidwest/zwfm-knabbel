import assert from 'node:assert/strict'
import { before, test } from 'node:test'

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
  await import('../src/lib/audio/recorder-worklet.js')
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

test('only audio between start and a flush is marked as the take', () => {
  const processor = new Processor()
  blocks(processor, [new Array(128).fill(0.5)], 3)
  assert.equal(processor.port.sent.length, 0)

  processor.port.onmessage({ data: { type: 'start' } })
  assert.deepEqual(processor.port.sent, [
    { type: 'samples', samples: new Float32Array(384).fill(0.5), peak: 0.5, take: false },
  ])

  processor.port.sent.length = 0
  blocks(processor, [new Array(128).fill(0.25)], 1)
  processor.port.onmessage({ data: { type: 'flush' } })
  assert.deepEqual(processor.port.sent, [
    { type: 'samples', samples: new Float32Array(128).fill(0.25), peak: 0.25, take: true },
    { type: 'flushed' },
  ])

  // A microphone kept open between takes: what it hears stays out of the next take.
  processor.port.sent.length = 0
  blocks(processor, [new Array(128).fill(0.75)], 1)
  processor.port.onmessage({ data: { type: 'start' } })
  assert.deepEqual(processor.port.sent, [
    { type: 'samples', samples: new Float32Array(128).fill(0.75), peak: 0.75, take: false },
  ])
})
