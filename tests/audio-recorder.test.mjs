import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'

let server
let Recorder

before(async () => {
  server = await createServer({
    server: { middlewareMode: true, watch: null, ws: false },
    appType: 'custom',
  })
  ;({ Recorder } = await server.ssrLoadModule('/src/lib/audio/recorder.ts'))
})

after(async () => {
  await server?.close()
})

const never = () => new Promise(() => {})

function fakeBrowser({ getUserMedia, secure = true, sampleRate = 48000, context = {} } = {}) {
  const calls = { constraints: [], stoppedTracks: 0, closedContexts: 0, contexts: 0, flushes: 0 }
  let port = null
  let pendingFlush = []

  const makeStream = () => {
    const track = {
      onended: null,
      stop() {
        calls.stoppedTracks++
      },
    }
    return { getTracks: () => [track], getAudioTracks: () => [track] }
  }
  const node = () => ({ connect: next => next })

  const env = {
    isSecureContext: secure,
    mediaDevices: {
      getUserMedia:
        getUserMedia ??
        (async constraints => {
          calls.constraints.push(constraints)
          return makeStream()
        }),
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
            for (const samples of pendingFlush) {
              port.onmessage?.({
                data: { type: 'samples', samples: new Float32Array(samples), peak: 0.1 },
              })
            }
            pendingFlush = []
            port.onmessage?.({ data: { type: 'flushed' } })
          })
        },
      }
      return { ...node(), port }
    },
    workletUrl: '/recorder-worklet.js',
    now: () => new Date(2026, 11, 14, 9, 5, 7),
    delay: never,
  }

  const send = (samples, peak = 0.5) =>
    port.onmessage({ data: { type: 'samples', samples: new Float32Array(samples), peak } })
  const holdForFlush = samples => pendingFlush.push(samples)

  return { env, calls, send, holdForFlush, makeStream }
}

test('records with the browser voice processing off and makes a WAV take', async () => {
  const { env, calls, send, holdForFlush } = fakeBrowser()
  const recorder = new Recorder(env)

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
  assert.equal(recorder.level, 0.2)
  holdForFlush(new Float32Array(50))

  await recorder.stop()
  assert.equal(recorder.state, 'recorded')
  assert.equal(recorder.take.name, 'opname-20261214-090507.wav')
  assert.equal(recorder.take.type, 'audio/wav')
  assert.equal(calls.flushes, 1)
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

test('a refused microphone gives a Dutch explanation and frees the audio context', async () => {
  const denied = Object.assign(new Error('denied'), { name: 'NotAllowedError' })
  const { env, calls } = fakeBrowser({
    getUserMedia: async () => {
      throw denied
    },
  })
  const recorder = new Recorder(env)

  await recorder.start()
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

test('the audio context is created before the microphone is asked for', async () => {
  const order = []
  const fake = fakeBrowser()
  const createContext = fake.env.createContext
  fake.env.createContext = () => {
    order.push('context')
    return createContext()
  }
  fake.env.mediaDevices.getUserMedia = async () => {
    order.push('microphone')
    return fake.makeStream()
  }
  const recorder = new Recorder(fake.env)

  const starting = recorder.start()
  assert.equal(order[0], 'context', 'the context exists before anything is awaited')
  await starting
  assert.deepEqual(order, ['context', 'microphone'])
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
