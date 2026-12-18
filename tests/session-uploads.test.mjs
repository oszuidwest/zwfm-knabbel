import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import { IDBFactory } from 'fake-indexeddb'
import { createTestServer } from './vite-server.mjs'

const server = await createTestServer()
const { openTakeStore } = await server.ssrLoadModule('/src/lib/session/take-store.ts')
const { UploadQueue } = await server.ssrLoadModule('/src/lib/session/uploads.ts')
const { TAB_ID } = await server.ssrLoadModule('/src/lib/session/tabs.ts')

// A fresh database per test, as a fresh browser profile.
let idb
beforeEach(() => {
  idb = new IDBFactory()
})

const take = (storyId, extra = {}) => ({
  storyId,
  storyTitle: `Bericht ${storyId}`,
  voiceId: 4,
  activate: false,
  file: new Blob([new Uint8Array(46)], { type: 'audio/wav' }),
  fileName: `opname-${storyId}.wav`,
  ...extra,
})

function steps(overrides = {}) {
  const log = []
  return {
    log,
    steps: {
      upload: async (id, voiceId, file) =>
        log.push(`upload ${id} voice ${voiceId} ${file.name} ${file.type}`),
      activate: async id => log.push(`activate ${id}`),
      describe: err => ({ reason: err.message, permanent: err.permanent ?? false }),
      ...overrides,
    },
  }
}

test('a take is stored before its upload, and removed once it is in', async () => {
  const store = await openTakeStore(idb)
  assert.equal(store.persistent, true)
  let storedDuringUpload
  const { log, steps: s } = steps({
    upload: async (id, voiceId, file) => {
      storedDuringUpload = (await store.list()).length
      log.push(`upload ${id} voice ${voiceId} ${file.name} ${file.type}`)
    },
  })
  const uploads = new UploadQueue(store, s)

  await uploads.add(take(1))
  await uploads.settled()

  assert.equal(storedDuringUpload, 1)
  assert.deepEqual(log, ['upload 1 voice 4 opname-1.wav audio/wav'])
  assert.deepEqual(uploads.counts, { saved: 1, failed: 0, busy: 0 })
  assert.equal((await store.list()).length, 0)
  assert.equal(uploads.items[0].take.tabId, TAB_ID, 'stored as a take of this tab')
  assert.equal(uploads.items[0].take.file.size, 0, 'the uploaded audio is not kept in memory')
})

test('uploads run in the background, one after another', async () => {
  const store = await openTakeStore(idb)
  const order = []
  const pending = Promise.withResolvers()
  const { steps: s } = steps({
    upload: id => {
      order.push(`start ${id}`)
      return id === 1 ? pending.promise : Promise.resolve()
    },
  })
  const uploads = new UploadQueue(store, s)

  await uploads.add(take(1))
  await uploads.add(take(2))
  assert.deepEqual(order, ['start 1'], 'the second waits, but adding did not')
  assert.equal(uploads.counts.busy, 2)

  pending.resolve()
  await uploads.settled()
  assert.deepEqual(order, ['start 1', 'start 2'])
  assert.equal(uploads.counts.saved, 2)
})

test('a failed upload keeps the take, survives a reload, and can be adopted again', async () => {
  const store = await openTakeStore(idb)
  const failing = steps({
    upload: async () => {
      throw new Error('Netwerkfout')
    },
  })
  const first = new UploadQueue(store, failing.steps)
  await first.add(take(4))
  await first.settled()
  assert.deepEqual(first.counts, { saved: 0, failed: 1, busy: 0 })
  assert.equal(first.items[0].take.error, 'Netwerkfout')

  // A reload: a new store on the same database, and a new queue.
  const reopened = await openTakeStore(idb)
  const [left] = await reopened.list()
  assert.equal(left.error, 'Netwerkfout', 'the failure is remembered with the take')
  const working = steps()
  const second = new UploadQueue(reopened, working.steps)
  await second.adopt(left)
  await second.settled()
  assert.deepEqual(working.log, ['upload 4 voice 4 opname-4.wav audio/wav'])
  assert.equal((await reopened.list()).length, 0)
})

test('a take refused for good is not retried and can be thrown away', async () => {
  const store = await openTakeStore(idb)
  let attempts = 0
  const { steps: s } = steps({
    upload: async () => {
      attempts++
      throw Object.assign(new Error('Stil of te zacht'), { permanent: true })
    },
  })
  const uploads = new UploadQueue(store, s)
  await uploads.add(take(8))
  await uploads.settled()
  assert.equal(uploads.items[0].take.permanent, true)
  assert.equal((await store.list())[0].permanent, true)

  uploads.retryFailed()
  await uploads.settled()
  assert.equal(attempts, 1, 'not retried')

  await uploads.discard(uploads.items[0].take.id)
  assert.equal(uploads.items.length, 0)
  assert.equal((await store.list()).length, 0)
})

test('a take the browser will not store is still uploaded, from memory', async () => {
  const store = await openTakeStore(idb)
  store.put = async () => {
    throw new Error('QuotaExceededError')
  }
  const pending = Promise.withResolvers()
  const { log, steps: s } = steps({
    upload: async (id, voiceId, file) => {
      await pending.promise
      log.push(`upload ${id} voice ${voiceId} ${file.name} ${file.type}`)
    },
  })
  const uploads = new UploadQueue(store, s)
  await uploads.add(take(9))
  assert.equal(uploads.unprotected, 1, 'would be lost on closing')
  pending.resolve()
  await uploads.settled()
  assert.deepEqual(log, ['upload 9 voice 4 opname-9.wav audio/wav'])
  assert.equal(uploads.unprotected, 0)
  uploads.forgetSettled()
  assert.equal(uploads.counts.saved, 0)
})

test('retrying a failed activation does not upload the audio again', async () => {
  const store = await openTakeStore(idb)
  let activations = 0
  const { log, steps: s } = steps({
    activate: async id => {
      log.push(`activate ${id}`)
      if (activations++ === 0) throw new Error('403')
    },
  })
  const uploads = new UploadQueue(store, s)

  await uploads.add(take(5, { activate: true }))
  await uploads.settled()
  assert.match(uploads.items[0].take.error, /Audio opgeslagen, activeren mislukt: 403/)
  assert.equal((await store.list())[0].uploaded, true)

  uploads.retryFailed()
  await uploads.settled()
  assert.deepEqual(log, ['upload 5 voice 4 opname-5.wav audio/wav', 'activate 5', 'activate 5'])
  assert.equal(uploads.counts.saved, 1)
  assert.equal((await store.list()).length, 0)
})

test('without IndexedDB takes live in memory, and say so', async () => {
  const store = await openTakeStore(null)
  assert.equal(store.persistent, false)
  const uploads = new UploadQueue(store, steps().steps)
  await uploads.add(take(6))
  await uploads.settled()
  assert.equal(uploads.counts.saved, 1)
})

test('a newer take of a story replaces its failed one, so a retry cannot overwrite it', async () => {
  const store = await openTakeStore(idb)
  let fail = true
  const { log, steps: s } = steps({
    upload: async (id, voiceId, file) => {
      if (fail) throw new Error('Netwerkfout')
      log.push(`upload ${id} ${file.name}`)
    },
  })
  const uploads = new UploadQueue(store, s)
  await uploads.add(take(3, { fileName: 'oud.wav' }))
  await uploads.settled()
  fail = false
  await uploads.add(take(3, { fileName: 'nieuw.wav' }))
  await uploads.settled()
  uploads.retryFailed()
  await uploads.settled()
  assert.deepEqual(log, ['upload 3 nieuw.wav'])
  assert.deepEqual(uploads.counts, { saved: 1, failed: 0, busy: 0 })
  assert.equal((await store.list()).length, 0)
})

test('an adopted take belongs to this tab from then on', async () => {
  const store = await openTakeStore(idb)
  const pending = Promise.withResolvers()
  const { steps: s } = steps({ upload: () => pending.promise })
  const uploads = new UploadQueue(store, s)
  await uploads.adopt({ ...take(2), id: 'old', createdAt: 1, tabId: 'closed-tab' })
  assert.equal((await store.list())[0].tabId, TAB_ID)
  pending.resolve()
  await uploads.settled()
})

test('a take that fails after a newer one of its story was queued is not retried', async () => {
  const store = await openTakeStore(idb)
  let rejectOld
  const files = []
  const { steps: s } = steps({
    upload: async (id, voiceId, file) => {
      if (!rejectOld) await new Promise((resolve, reject) => (rejectOld = reject))
      files.push(file.name)
    },
  })
  const uploads = new UploadQueue(store, s)
  await uploads.add(take(3, { fileName: 'oud.wav' }))
  await uploads.add(take(3, { fileName: 'nieuw.wav' }))
  rejectOld(new Error('Netwerkfout'))
  await uploads.settled()
  uploads.retryFailed()
  await uploads.settled()
  assert.deepEqual(files, ['nieuw.wav'])
  assert.deepEqual(await store.list(), [])
})

test('two overlapping adoptions of a take upload it once', async () => {
  const store = await openTakeStore(idb)
  const { log, steps: s } = steps()
  const uploads = new UploadQueue(store, s)
  const left = { ...take(3), id: 'old', createdAt: 1 }
  await Promise.all([uploads.adopt(left), uploads.adopt(left)])
  await uploads.settled()
  assert.equal(log.length, 1)
})

test('a leftover older than a take of its story in this queue is not uploaded over it', async () => {
  const store = await openTakeStore(idb)
  const { log, steps: s } = steps()
  const uploads = new UploadQueue(store, s)
  await uploads.add(take(3, { fileName: 'nieuw.wav' }))
  await uploads.settled()
  const old = { ...take(3, { fileName: 'oud.wav' }), id: 'old', createdAt: 1 }
  await store.put(old)
  await uploads.adopt(old)
  await uploads.settled()
  assert.deepEqual(log, ['upload 3 voice 4 nieuw.wav audio/wav'])
  assert.deepEqual(await store.list(), [], 'the old take is thrown away')
})

test('a queued take that fails stays in the queue until the next visit', async () => {
  const store = await openTakeStore(idb)
  let reject
  const { steps: s } = steps({
    upload: () => new Promise((resolve, fail) => (reject = fail)),
  })
  const uploads = new UploadQueue(store, s)
  await uploads.add(take(5))
  const [stored] = await store.list()
  assert.equal(uploads.isQueued(stored.id), true)
  reject(new Error('Netwerkfout'))
  await uploads.settled()
  assert.equal(uploads.isQueued(stored.id), true)
  uploads.forgetSettled()
  assert.equal(uploads.isQueued(stored.id), false, 'offered again on a next visit')
})

test('a newer adopted leftover drops an older one that failed, so a retry cannot undo it', async () => {
  const store = await openTakeStore(idb)
  const files = []
  let fail = true
  const { steps: s } = steps({
    upload: async (id, voiceId, file) => {
      if (fail) throw new Error('Netwerkfout')
      files.push(file.name)
    },
  })
  const uploads = new UploadQueue(store, s)
  await uploads.adopt({ ...take(33, { fileName: 'oud.wav' }), id: 'a', createdAt: 1 })
  await uploads.settled()
  fail = false
  await uploads.adopt({ ...take(33, { fileName: 'nieuw.wav' }), id: 'b', createdAt: 2 })
  await uploads.settled()
  uploads.retryFailed()
  await uploads.settled()
  assert.deepEqual(files, ['nieuw.wav'])
})

test('a take that failed on an earlier visit can be adopted again from the same queue', async () => {
  const store = await openTakeStore(idb)
  let fail = true
  const { log, steps: s } = steps({
    upload: async (id, voiceId, file) => {
      if (fail) throw new Error('Netwerkfout')
      log.push(file.name)
    },
  })
  const uploads = new UploadQueue(store, s)
  await uploads.add(take(7))
  await uploads.settled()
  fail = false
  uploads.forgetSettled()
  const [left] = await store.list()
  await uploads.adopt(left)
  await uploads.settled()
  assert.deepEqual(log, ['opname-7.wav'])
  assert.deepEqual(uploads.counts, { saved: 1, failed: 0, busy: 0 })
})

test('a new visit forgets what is settled; a failure kept in the store becomes a leftover', async () => {
  const store = await openTakeStore(idb)
  let attempts = 0
  const { steps: s } = steps({
    upload: async () => {
      if (++attempts === 1) throw new Error('Netwerkfout')
    },
  })
  const uploads = new UploadQueue(store, s)
  await uploads.add(take(1))
  await uploads.add(take(2))
  await uploads.settled()
  assert.deepEqual(uploads.counts, { saved: 1, failed: 1, busy: 0 })

  uploads.forgetSettled()
  assert.deepEqual(uploads.counts, { saved: 0, failed: 0, busy: 0 })
  const [left] = await store.list()
  assert.equal(uploads.isQueued(left.id), false, 'offered as a leftover')
  await uploads.discard(left.id)
  uploads.retryFailed()
  await uploads.settled()
  assert.equal(attempts, 2, 'a discarded leftover is not retried')
  assert.deepEqual(await store.list(), [])
})

test('a failed take kept in memory stays protected by the queue on a new visit', async () => {
  const store = await openTakeStore(null)
  const uploads = new UploadQueue(
    store,
    steps({
      upload: async () => {
        throw new Error('Offline')
      },
    }).steps
  )
  await uploads.add(take(1))
  await uploads.settled()
  uploads.forgetSettled()
  const [left] = await store.list()
  assert.equal(uploads.isQueued(left.id), true)
  assert.equal(uploads.unprotected, 1)
})

test('blocked access to indexedDB falls back to memory', async t => {
  const original = Object.getOwnPropertyDescriptor(globalThis, 'indexedDB')
  t.after(() => Object.defineProperty(globalThis, 'indexedDB', original))
  Object.defineProperty(globalThis, 'indexedDB', {
    configurable: true,
    get() {
      throw new DOMException('Blocked', 'SecurityError')
    },
  })
  assert.equal((await openTakeStore()).persistent, false)
})
