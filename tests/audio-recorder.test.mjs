import assert from 'node:assert/strict'
import { test } from 'node:test'
import timers from 'node:timers/promises'
import { createTestServer } from './vite-server.mjs'

const server = await createTestServer()
const { Recorder } = await server.ssrLoadModule('/src/lib/audio/recorder.ts')
const { MeterBallistics } = await server.ssrLoadModule('/src/lib/audio/meter.ts')

const never = () => new Promise(() => {})

function fakeBrowser({ secure = true, sampleRate = 48000, context = {}, flushSamples } = {}) {
  const calls = { constraints: [], stoppedTracks: 0, closedContexts: 0, contexts: 0, flushes: 0 }
  let port = null

  let latestTrack
  const makeStream = () => {
    const track = {
      onended: null,
      stop() {
        calls.stoppedTracks++
      },
    }
    latestTrack = track
    return { getTracks: () => [track], getAudioTracks: () => [track] }
  }
  const node = () => ({ connect: next => next })

  const env = {
    isSecureContext: secure,
    mediaDevices: {
      getUserMedia: async constraints => {
        calls.constraints.push(constraints)
        return makeStream()
      },
    },
    createContext: () => {
      calls.contexts++
      return {
        sampleRate,
        state: 'running',
        destination: {},
        audioWorklet: { addModule: async () => {} },
        createMediaStreamSource: node,
        resume: async () => {},
        close: async () => {
          calls.closedContexts++
        },
        ...context,
      }
    },
    createWorkletNode: () => {
      port = {
        onmessage: null,
        // The worklet answers a flush with what it still holds, then 'flushed'.
        postMessage(message) {
          if (message.type !== 'flush') return
          calls.flushes++
          queueMicrotask(() => {
            if (flushSamples) send(flushSamples, 0.1)
            flushSamples = undefined
            port.onmessage?.({ data: { type: 'flushed' } })
          })
        },
      }
      return { ...node(), port }
    },
    delay: never,
  }

  const send = (samples, peak = 0.5) =>
    port.onmessage?.({ data: { type: 'samples', samples: new Float32Array(samples), peak } })

  // hold sets the samples the worklet hands over on its next flush.
  const hold = samples => (flushSamples = samples)
  return { env, calls, send, hold, makeStream, unplug: () => latestTrack.onended() }
}

test('records with the browser voice processing off and makes a WAV take', async t => {
  t.mock.timers.enable({ apis: ['Date'], now: new Date(2026, 11, 14, 9, 5, 7) })
  const { env, calls, send, hold } = fakeBrowser()
  let meter
  const recorder = new Recorder(env, peak => (meter = peak))

  await recorder.start('usb-mic')
  assert.equal(recorder.state, 'recording')
  const { audio } = calls.constraints[0]
  assert.equal(audio.echoCancellation, false)
  assert.equal(audio.noiseSuppression, false)
  assert.equal(audio.autoGainControl, false)
  assert.deepEqual(audio.deviceId, { exact: 'usb-mic' })

  send(new Array(24000).fill(0.1))
  send(new Array(24000).fill(-0.1), 0.2)
  assert.equal(recorder.elapsedSeconds, 1)
  assert.equal(meter, 0.2)

  hold(new Float32Array(50))
  await recorder.stop()
  assert.equal(recorder.state, 'recorded')
  assert.equal(recorder.take.name, 'opname-20261214-090507.wav')
  assert.equal(recorder.take.type, 'audio/wav')
  assert.equal(calls.flushes, 2, 'one flush before the take, one to end it')
  assert.equal(recorder.take.size, 44 + 48_050 * 2)
  const pcm = new DataView(await recorder.take.arrayBuffer())
  assert.deepEqual([pcm.getInt16(44, true), pcm.getInt16(44 + 48_000, true)], [3277, -3277])
  assert.equal(recorder.elapsedSeconds, 48_050 / 48_000)
  assert.equal(calls.stoppedTracks, 1, 'the microphone is released')
  assert.equal(calls.closedContexts, 1)
})

test('writes the context sample rate and clipped 16-bit mono samples to the WAV file', async () => {
  const { env, send } = fakeBrowser({ sampleRate: 44100 })
  const recorder = new Recorder(env)
  await recorder.start()
  send([0, 1, -1, 1.5, -3, 0.5, NaN])
  await recorder.stop()

  const wav = Buffer.from(await recorder.take.arrayBuffer())
  assert.equal(wav.toString('ascii', 0, 4), 'RIFF')
  assert.equal(wav.readUInt32LE(4), wav.length - 8)
  assert.equal(wav.toString('ascii', 8, 12), 'WAVE')
  assert.equal(wav.toString('ascii', 12, 16), 'fmt ')
  assert.equal(wav.readUInt32LE(16), 16, 'fmt chunk size')
  assert.equal(wav.readUInt16LE(20), 1, 'PCM')
  assert.equal(wav.readUInt16LE(22), 1, 'mono')
  assert.equal(wav.readUInt32LE(24), 44100)
  assert.equal(wav.readUInt32LE(28), 88200, 'byte rate')
  assert.equal(wav.readUInt16LE(32), 2, 'block align')
  assert.equal(wav.readUInt16LE(34), 16, 'bits per sample')
  assert.equal(wav.toString('ascii', 36, 40), 'data')
  assert.equal(wav.readUInt32LE(40), 14)
  assert.equal(wav.length, 44 + 14)
  const pcm = Array.from({ length: 7 }, (_, i) => wav.readInt16LE(44 + i * 2))
  assert.deepEqual(pcm, [0, 32767, -32768, 32767, -32768, 16384, 0])
})

test('opens the context on click and releases it when microphone permission is refused', async () => {
  const contextsAtRequest = []
  const denied = Object.assign(new Error('denied'), { name: 'NotAllowedError' })
  const { env, calls } = fakeBrowser()
  env.mediaDevices.getUserMedia = async () => {
    contextsAtRequest.push(calls.contexts)
    throw denied
  }
  const recorder = new Recorder(env)

  const starting = recorder.start()
  assert.equal(calls.contexts, 1, 'the context is created synchronously in the click')
  await starting
  assert.deepEqual(contextsAtRequest, [1], 'the context exists before the microphone request')
  assert.equal(recorder.state, 'error')
  assert.match(recorder.error, /Geen toegang tot de microfoon/)
  assert.equal(calls.closedContexts, calls.contexts)
})

test('audio that does not start in time releases the microphone', async () => {
  const fake = fakeBrowser({ context: { state: 'suspended', resume: never } })
  fake.env.delay = async () => {}
  const recorder = new Recorder(fake.env)

  await recorder.start()
  assert.equal(recorder.state, 'error')
  assert.match(recorder.error, /niet worden gestart/)
  assert.equal(fake.calls.stoppedTracks, 1)
  assert.equal(fake.calls.closedContexts, 1)
})

test('without https it does not ask for the microphone at all', async () => {
  const { env, calls } = fakeBrowser({ secure: false })
  const recorder = new Recorder(env)

  await recorder.start()
  assert.equal(recorder.state, 'error')
  assert.match(recorder.error, /https/)
  assert.equal(calls.constraints.length, 0)
})

test('a remembered microphone that is gone falls back to the default one', async () => {
  const constraints = []
  const fake = fakeBrowser()
  fake.env.mediaDevices.getUserMedia = async c => {
    constraints.push(c)
    if (c.audio.deviceId) throw Object.assign(new Error('gone'), { name: 'OverconstrainedError' })
    return fake.makeStream()
  }
  const recorder = new Recorder(fake.env)

  await recorder.start('unplugged')
  assert.equal(recorder.state, 'recording')
  assert.equal(constraints.length, 2)
  assert.equal(constraints[1].audio.deviceId, undefined)
})

test('stops by itself at the maximum length', async () => {
  const { env, send } = fakeBrowser({ sampleRate: 1 })
  const recorder = new Recorder(env)

  await recorder.start()
  send(new Float32Array(299))
  assert.equal(recorder.state, 'recording')
  send(new Float32Array(1))
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.equal(recorder.state, 'recorded')
  assert.equal(recorder.elapsedSeconds, 300)
})

test('a high sample rate shortens the limit to stay under the upload cap', async () => {
  const { env } = fakeBrowser({ sampleRate: 192000 })
  const recorder = new Recorder(env)

  await recorder.start()
  assert.ok(recorder.effectiveMaxSeconds < 300)
  assert.ok(44 + recorder.effectiveMaxSeconds * 192000 * 2 < 100 * 1024 * 1024)
})

test('a take without sound is refused', async () => {
  const { env } = fakeBrowser()
  const recorder = new Recorder(env)

  await recorder.start()
  await recorder.stop()
  assert.equal(recorder.state, 'error')
  assert.match(recorder.error, /niets opgenomen/)
})

test('discarding while the microphone starts releases it once it arrives', async () => {
  let resolve
  const fake = fakeBrowser()
  fake.env.mediaDevices.getUserMedia = () => new Promise(r => (resolve = r))
  const recorder = new Recorder(fake.env)

  const starting = recorder.start()
  assert.equal(recorder.state, 'starting')
  recorder.discard()
  resolve(fake.makeStream())
  await starting

  assert.equal(recorder.state, 'idle')
  assert.equal(fake.calls.stoppedTracks, 1)
  assert.equal(fake.calls.closedContexts, 1)
})

test('counts down with the meter live, keeps nothing before zero, and stopping calls it off', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { env, send, calls } = fakeBrowser({ flushSamples: [0.1] })
  env.delay = timers.setTimeout
  let meter
  const recorder = new Recorder(env, peak => (meter = peak))

  const starting = recorder.start(undefined, 2)
  await timers.setImmediate()
  assert.deepEqual([recorder.state, recorder.countdownSeconds], ['countdown', 2])
  send([0.5, 0.5])
  assert.deepEqual([meter, recorder.elapsedSeconds], [0.5, 0])
  t.mock.timers.tick(1000)
  await timers.setImmediate()
  assert.equal(recorder.countdownSeconds, 1)
  t.mock.timers.tick(1000)
  await starting
  send([0.25])
  await recorder.stop()
  assert.equal(recorder.take.size, 44 + 2)

  const again = recorder.start(undefined, 5)
  await timers.setImmediate()
  await recorder.stop()
  t.mock.timers.tick(1000)
  await again
  assert.equal(recorder.state, 'idle')
  assert.equal(calls.stoppedTracks, 2)
})

test('the take remembers its highest peak', async () => {
  const { env, send } = fakeBrowser()
  const recorder = new Recorder(env)
  await recorder.start()
  send([0.1], 0.1)
  send([0.6], 0.6)
  send([0.2], 0.2)
  assert.equal(recorder.peakLevel, 0.6)
})

test('a shorter maximum stops a take sooner', async () => {
  const { env, send } = fakeBrowser({ sampleRate: 1000 })
  const recorder = new Recorder(env, () => {}, { maxSeconds: 1 })
  await recorder.start()
  send(new Array(1000).fill(0.1))
  await timers.setImmediate()
  assert.equal(recorder.state, 'recorded')
})

test('an open microphone is reused and keeps the meter moving between takes', async () => {
  const { env, calls, send } = fakeBrowser({ sampleRate: 1000 })
  let meter
  const recorder = new Recorder(env, peak => (meter = peak))

  await recorder.open()
  assert.equal(recorder.isOpen, true)
  assert.equal(recorder.state, 'idle')
  send(new Array(100).fill(0.3), 0.3)
  assert.equal(meter, 0.3, 'the meter moves between takes')
  assert.equal(recorder.elapsedSeconds, 0, 'nothing is kept between takes')

  await recorder.start()
  assert.equal(recorder.state, 'recording')
  send(new Array(200).fill(0.3))
  await recorder.stop()

  assert.equal(recorder.take.size, 44 + 200 * 2)
  assert.equal(calls.contexts, 1, 'no second connection')
  assert.equal(recorder.isOpen, true, 'still open for the next take')
  assert.equal(calls.stoppedTracks, 0)

  const retake = recorder.start()
  assert.equal(recorder.state, 'starting', 'until the worklet is flushed')
  assert.equal(recorder.take, null)
  assert.equal(recorder.elapsedSeconds, 0)
  assert.equal(recorder.peakLevel, 0)
  await retake
  assert.equal(recorder.state, 'recording')
  send([0.2])
  await recorder.stop()
  assert.equal(calls.contexts, 1)
  recorder.discard()
  assert.equal(recorder.isOpen, true)
  assert.equal(recorder.take, null)

  recorder.close()
  assert.equal(recorder.isOpen, false)
  assert.equal(calls.stoppedTracks, 1)
})

test('the countdown starts at once and can be cancelled with the microphone still open', async t => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const { env, send } = fakeBrowser({ sampleRate: 1000 })
  env.delay = timers.setTimeout
  let meter
  const recorder = new Recorder(env, peak => (meter = peak))
  await recorder.open()

  const starting = recorder.start(undefined, 1)
  assert.equal(recorder.state, 'countdown')
  assert.equal(recorder.countdownSeconds, 1)
  send(new Array(500).fill(0.4), 0.4)
  assert.equal(meter, 0.4, 'the meter moves during the countdown')
  t.mock.timers.tick(1000)
  await starting
  assert.equal(recorder.state, 'recording')
  assert.equal(recorder.elapsedSeconds, 0)

  send(new Array(300).fill(0.1), 0.1)
  await recorder.stop()
  assert.equal(recorder.take.size, 44 + 300 * 2)
  assert.equal(recorder.isOpen, true)

  const again = recorder.start(undefined, 1)
  assert.equal(recorder.state, 'countdown')
  await recorder.stop()
  t.mock.timers.tick(1000)
  await again
  assert.equal(recorder.state, 'idle')
  assert.equal(recorder.isOpen, true)
})

test('an unplugged microphone keeps the take and closes the microphone', async () => {
  const { env, calls, send, unplug } = fakeBrowser({ sampleRate: 1000 })
  const recorder = new Recorder(env)
  await recorder.open()
  await recorder.start()
  send(new Array(100).fill(0.2))

  unplug()
  await timers.setImmediate()
  assert.equal(recorder.state, 'recorded')
  assert.equal(recorder.isOpen, false)
  assert.equal(calls.stoppedTracks, 1)

  await recorder.open()
  assert.equal(recorder.state, 'recorded', 'opening again keeps the take')
  assert.ok(recorder.take)
})

test('the meter bar holds a peak for half a second, the marker for longer', () => {
  const meter = new MeterBallistics()
  meter.update(-10, 1000)
  meter.update(-60, 1400)
  assert.equal(meter.bar, -10, 'the bar holds')
  meter.update(-60, 1700)
  assert.ok(meter.bar < -10 && meter.bar > -15, 'then falls at 20 dB per 1.7 s')
  assert.equal(meter.peak, -10, 'the marker still holds')
  meter.update(-60, 2600)
  assert.ok(meter.peak < -10 && meter.peak >= meter.bar, 'the marker falls, never below the bar')
})

test('the clip indicator holds for a moment after full scale', () => {
  const meter = new MeterBallistics()
  meter.update(-20, 1000)
  assert.equal(meter.clipping(1000), false)
  meter.update(0, 1100)
  assert.equal(meter.clipping(1100), true)
  assert.equal(meter.clipping(2500), true, 'held')
  assert.equal(meter.clipping(2700), false, 'then released')
})

test('sound the worklet holds from between takes stays out of the next take', async () => {
  // The fake worklet hands over these samples on the first flush, as a real one
  // hands over its partly filled batch.
  const { env, send } = fakeBrowser({ sampleRate: 1000, flushSamples: new Float32Array(30) })
  const recorder = new Recorder(env)
  await recorder.open()

  await recorder.start()
  assert.equal(recorder.state, 'recording')
  send(new Array(100).fill(0.2))
  await recorder.stop()
  assert.equal(recorder.take.size, 44 + 100 * 2)
})
