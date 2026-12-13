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

function fakeBrowser({ getUserMedia, secure = true, sampleRate = 48000 } = {}) {
  const calls = { constraints: [], stoppedTracks: 0, closedContexts: 0, contexts: 0 }
  let workletPort = null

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
      }
    },
    createWorkletNode: () => {
      workletPort = { onmessage: null }
      return { ...node(), port: workletPort }
    },
    workletUrl: '/recorder-worklet.js',
    now: () => new Date(2026, 11, 14, 9, 5, 7),
  }

  const send = (samples, peak = 0.5) =>
    workletPort.onmessage({ data: { samples: new Float32Array(samples), peak } })

  return { env, calls, send, makeStream }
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

  recorder.stop()
  assert.equal(recorder.state, 'recorded')
  assert.equal(recorder.take.file.name, 'opname-20261214-090507.wav')
  assert.equal(recorder.take.file.type, 'audio/wav')
  assert.equal(recorder.take.file.size, 44 + 48000 * 2)
  assert.equal(recorder.take.durationSeconds, 1)
  assert.equal(recorder.hasUnsavedSound, true)
  assert.equal(calls.stoppedTracks, 1, 'the microphone is released')
  assert.equal(calls.closedContexts, 1)
})

test('a refused microphone gives a Dutch explanation and no audio context', async () => {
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
  assert.equal(calls.contexts, 0)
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
  assert.equal(recorder.state, 'recorded')
  assert.equal(recorder.take.durationSeconds, 2)
})

test('a take without sound is refused', async () => {
  const { env } = fakeBrowser()
  const recorder = new Recorder(env)

  await recorder.start()
  recorder.stop()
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
  assert.equal(fake.calls.contexts, 0)
})

test('discarding a take forgets it and frees the recorder', async () => {
  const { env, send } = fakeBrowser()
  const recorder = new Recorder(env)

  await recorder.start()
  send([0.1, 0.2])
  recorder.stop()
  recorder.discard()
  assert.equal(recorder.state, 'idle')
  assert.equal(recorder.take, null)
  assert.equal(recorder.hasUnsavedSound, false)
})
