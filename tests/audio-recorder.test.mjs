import assert from 'node:assert/strict'
import { after, before, test } from 'node:test'
import { createServer } from 'vite'

let server
let Recorder
let toDbfs

before(async () => {
  server = await createServer({
    server: { middlewareMode: true, watch: null, ws: false },
    appType: 'custom',
  })
  ;({ Recorder, toDbfs } = await server.ssrLoadModule('/src/lib/audio/recorder.ts'))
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
  const node = () => ({ connect() {}, disconnect() {} })

  const env = {
    isSecureContext: secure,
    mediaDevices: {
      getUserMedia:
        getUserMedia ??
        (async constraints => {
          calls.constraints.push(constraints)
          return makeStream()
        }),
      enumerateDevices: async () => [],
    },
    createContext: () => {
      calls.contexts++
      return {
        sampleRate,
        state: 'running',
        destination: {},
        audioWorklet: { addModule: async () => {} },
        createMediaStreamSource: node,
        createGain: () => ({ ...node(), gain: { value: 1 } }),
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
  const { env, calls, send } = fakeBrowser()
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

  await recorder.stop()
  assert.equal(recorder.state, 'recorded')
  assert.equal(recorder.take.file.name, 'opname-20261214-090507.wav')
  assert.equal(recorder.take.file.type, 'audio/wav')
  assert.equal(recorder.take.file.size, 44 + 48000 * 2)
  assert.equal(recorder.take.durationSeconds, 1)
  assert.equal(recorder.hasUnsavedSound, true)
  assert.equal(calls.stoppedTracks, 1, 'the microphone is released')
  assert.equal(calls.closedContexts, 1)
})

test('stopping collects the block the worklet still holds', async () => {
  const { env, calls, send, holdForFlush } = fakeBrowser()
  const recorder = new Recorder(env)

  await recorder.start()
  send(new Array(100).fill(0.1))
  holdForFlush(new Array(50).fill(0.1))
  await recorder.stop()

  assert.equal(calls.flushes, 1)
  assert.equal(recorder.take.file.size, 44 + 150 * 2)
})

test('a take is handed to the form as soon as it stops', async () => {
  const handed = []
  const { env, send } = fakeBrowser()
  const recorder = new Recorder(env, { ontake: take => handed.push(take.file) })

  await recorder.start()
  send([0.1, 0.2])
  await recorder.stop()

  assert.equal(handed.length, 1)
  assert.equal(handed[0], recorder.take.file)
})

test('a failed hand-over keeps the take for another try', async () => {
  const { env, send } = fakeBrowser()
  const recorder = new Recorder(env)
  await recorder.start()
  send([0.1, 0.2])
  await recorder.stop()

  const kept = await recorder.handOver(async () => {
    throw new Error('upload failed')
  })
  assert.equal(kept, false)
  assert.equal(recorder.state, 'recorded')
  assert.ok(recorder.take)

  let received
  assert.equal(await recorder.handOver(file => void (received = file)), true)
  assert.equal(received.name, 'opname-20261214-090507.wav')
  assert.equal(recorder.state, 'idle')
  assert.equal(recorder.take, null)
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

test('a recording module that does not load is not blamed on the microphone', async () => {
  const { env, calls } = fakeBrowser({
    context: {
      audioWorklet: {
        addModule: async () => {
          throw new Error('404')
        },
      },
    },
  })
  const recorder = new Recorder(env)

  await recorder.start()
  assert.equal(recorder.state, 'error')
  assert.match(recorder.error, /opnamemodule kon niet worden geladen/)
  assert.equal(calls.stoppedTracks, 1, 'the microphone is released')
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
  let asked = false
  const { env } = fakeBrowser({
    secure: false,
    getUserMedia: async () => {
      asked = true
    },
  })
  const recorder = new Recorder(env)

  await recorder.start()
  assert.equal(recorder.state, 'error')
  assert.match(recorder.error, /https/)
  assert.equal(asked, false)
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
  const { env, send } = fakeBrowser({ sampleRate: 1000 })
  const recorder = new Recorder(env, { maxSeconds: 2 })

  await recorder.start()
  send(new Array(1000).fill(0))
  assert.equal(recorder.state, 'recording')
  send(new Array(1000).fill(0))
  await new Promise(resolve => setTimeout(resolve, 0))
  assert.equal(recorder.state, 'recorded')
  assert.equal(recorder.take.durationSeconds, 2)
})

test('a high sample rate shortens the limit to stay under the upload cap', async () => {
  const { env } = fakeBrowser({ sampleRate: 192000 })
  const recorder = new Recorder(env, { maxSeconds: 300 })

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

test('full scale marks the take as clipping', async () => {
  const { env, send } = fakeBrowser()
  const recorder = new Recorder(env)

  await recorder.start()
  send([0.2], 0.5)
  assert.equal(recorder.lastClipAt, 0)
  send([1], 1)
  assert.ok(recorder.lastClipAt > 0)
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

test('discarding a take forgets it and frees the recorder', async () => {
  const { env, send } = fakeBrowser()
  const recorder = new Recorder(env)

  await recorder.start()
  send([0.1, 0.2])
  await recorder.stop()
  recorder.discard()
  assert.equal(recorder.state, 'idle')
  assert.equal(recorder.take, null)
  assert.equal(recorder.hasUnsavedSound, false)
})

test('the meter reads in dBFS between -60 and 0', () => {
  assert.equal(toDbfs(1), 0)
  assert.equal(toDbfs(2), 0)
  assert.equal(Math.round(toDbfs(0.1)), -20)
  assert.equal(toDbfs(0), -60)
  assert.equal(toDbfs(0.00001), -60)
})
