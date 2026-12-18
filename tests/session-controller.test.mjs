import assert from 'node:assert/strict'
import { test } from 'node:test'
import { createTestServer } from './vite-server.mjs'

const server = await createTestServer()
const { SessionController } = await server.ssrLoadModule('/src/lib/session/controller.ts')

const stories = () => [
  {
    id: 1,
    title: 'Een',
    text: 'Een korte tekst van een paar woorden.',
    status: 'draft',
  },
  { id: 2, title: 'Twee', text: 'Nog een tekst.', status: 'draft' },
  { id: 3, title: 'Drie', text: 'De laatste.', status: 'active' },
]

function fakeRecorder() {
  const recorder = {
    state: 'idle',
    take: null,
    elapsedSeconds: 0,
    peakLevel: 0.5,
    starts: [],
    get busy() {
      return ['starting', 'countdown', 'recording', 'stopping'].includes(this.state)
    },
    async start(deviceId, countdown) {
      this.starts.push({ deviceId, countdown })
      this.take = null
      this.state = 'recording'
    },
    async stop() {
      if (this.state === 'countdown') return this.discard()
      this.state = 'recorded'
      this.setTake(10)
    },
    setTake(seconds) {
      this.take = new File(['x'], 'opname.wav')
      this.elapsedSeconds = seconds
    },
    discard() {
      this.state = 'idle'
      this.take = null
    },
  }
  return recorder
}

function setup(overrides = {}) {
  const recorder = fakeRecorder()
  const uploads = []
  const asked = []
  let finished = 0
  const controller = new SessionController({
    stories: stories(),
    voiceId: 4,
    recorder,
    addUpload: async take => {
      uploads.push(take)
    },
    confirm: message => {
      asked.push(message)
      return true
    },
    countdownSeconds: () => 0,
    deviceId: () => 'mic-1',
    onfinish: () => finished++,
    ...overrides,
  })
  return { controller, recorder, uploads, asked, finished: () => finished }
}

test('a second "next" while a take is being stored is ignored', async () => {
  const stored = Promise.withResolvers()
  let calls = 0
  const { controller, recorder } = setup({
    addUpload: () => {
      calls++
      return stored.promise
    },
  })

  controller.handleKey({ key: 'Enter' })
  await recorder.stop()
  const first = controller.save(false)
  controller.handleKey({ key: 'ArrowRight' })
  void controller.save(false)
  controller.handleKey({ key: 'Enter' }) // would have thrown the new take away
  assert.equal(controller.saving, true)
  stored.resolve()
  await first

  assert.equal(calls, 1, 'stored once')
  assert.equal(controller.index, 1, 'moved on by one story')
})

test('a take is stored with the story as it was when recorded, then moves on', async () => {
  const { controller, recorder, uploads } = setup()
  controller.handleKey({ key: 'Enter' })
  assert.deepEqual(recorder.starts[0], { deviceId: 'mic-1', countdown: 0 })
  controller.handleKey({ key: 'Enter' })
  await new Promise(resolve => setTimeout(resolve, 0))
  await controller.save(true)

  assert.equal(uploads.length, 1)
  assert.deepEqual(
    { ...uploads[0], file: undefined },
    {
      storyId: 1,
      storyTitle: 'Een',
      voiceId: 4,
      storyStatus: 'draft',
      activate: true,
      file: undefined,
      fileName: 'opname.wav',
    }
  )
  assert.equal(controller.index, 1)
  assert.equal(recorder.take, null)
})

test('held keys do not repeat', () => {
  const { controller, recorder } = setup()
  assert.equal(controller.handleKey({ key: 'Enter', repeat: true }), false)
  assert.equal(recorder.starts.length, 0)
  assert.equal(controller.handleKey({ key: 'ArrowRight', repeat: true }), false)
  assert.equal(controller.index, 0)
})

test('without a take, next skips the story and the last one ends the session', async () => {
  const s = setup()
  await s.controller.save(false)
  await s.controller.save(false)
  assert.equal(s.controller.index, 2)
  await s.controller.save(false)
  assert.equal(s.finished(), 1)
  assert.equal(s.uploads.length, 0)
})

test('a short take asks before saving, and a no keeps it', async () => {
  const s = setup({ confirm: () => false })
  s.recorder.state = 'recorded'
  s.recorder.setTake(0.5)
  await s.controller.save(false)
  assert.equal(s.uploads.length, 0)
  assert.equal(s.controller.index, 0)
  assert.ok(s.recorder.take, 'the take stays')
})

test('saving an edited text throws a take of the old text away', () => {
  const { controller, recorder } = setup()
  recorder.state = 'recorded'
  recorder.setTake(10)
  controller.textEdited({ ...controller.story, text: 'Aangepast.' })
  assert.equal(controller.story.text, 'Aangepast.')
  assert.equal(recorder.take, null)
})

test('going back or stopping with an unsaved take asks first', () => {
  const s = setup({ confirm: () => false })
  s.controller.index = 1
  s.recorder.state = 'recorded'
  s.recorder.setTake(3)
  s.controller.handleKey({ key: 'ArrowLeft' })
  assert.equal(s.controller.index, 1)
  s.controller.handleKey({ key: 'Escape' })
  assert.equal(s.finished(), 0)
})

test('the countdown setting reaches the recorder', () => {
  const { controller, recorder } = setup({ countdownSeconds: () => 3 })
  controller.toggleRecording()
  assert.equal(recorder.starts[0].countdown, 3)
})

test('recording again during the countdown calls the take off', async () => {
  const { controller, recorder } = setup()
  recorder.state = 'countdown'
  controller.toggleRecording()
  await Promise.resolve()
  assert.equal(recorder.state, 'idle')
  assert.equal(recorder.take, null)
  assert.equal(recorder.starts.length, 0)
})

test('"next" right after stopping waits for the take instead of dropping it', async () => {
  const s = setup()
  let finishStop
  s.recorder.stop = function () {
    this.state = 'stopping'
    return new Promise(resolve => {
      finishStop = () => {
        this.state = 'recorded'
        this.setTake(10)
        resolve()
      }
    })
  }
  s.controller.handleKey({ key: 'Enter' })
  s.controller.handleKey({ key: 'Enter' })
  const saving = s.controller.save(false)
  finishStop()
  await saving
  assert.equal(s.uploads.length, 1)
  assert.equal(s.controller.index, 1)
})

test('ending the session throws an unsaved take away, so the next session starts clean', () => {
  const s = setup()
  s.recorder.state = 'recorded'
  s.recorder.setTake(3)
  s.controller.finish()
  assert.equal(s.finished(), 1)
  assert.equal(s.recorder.take, null)
})

test('"next" while a take stops by itself at its maximum is ignored', async () => {
  const s = setup()
  s.recorder.state = 'stopping'
  await s.controller.save(false)
  assert.equal(s.controller.index, 0, 'not skipped')
  assert.equal(s.uploads.length, 0)
})

test('a text saved after moving on updates that story and keeps the new take', () => {
  const list = stories()
  const { controller, recorder } = setup({ stories: list })
  controller.index = 1
  recorder.state = 'recorded'
  recorder.setTake(10)
  controller.textEdited({ ...list[0], text: 'Aangepast.' })
  assert.equal(list[0].text, 'Aangepast.')
  assert.equal(controller.story.title, 'Twee')
  assert.ok(recorder.take, 'the take of the story on screen stays')
})

test('saving a recording that got no samples stays on the story for another try', async () => {
  const { controller, recorder } = setup()
  recorder.stop = async () => {
    recorder.state = 'error'
  }
  controller.toggleRecording()
  await controller.save(false)
  assert.equal(controller.index, 0)
  await controller.save(false)
  assert.equal(controller.index, 1, 'an explicit skip still works')
})
