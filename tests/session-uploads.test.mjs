import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { beforeEach, test } from 'node:test'
import { IDBFactory } from 'fake-indexeddb'
import { createTestServer } from './vite-server.mjs'

const server = await createTestServer()
const { openTakeStore } = await server.ssrLoadModule('/src/lib/session/take-store.ts')
const { UploadQueue } = await server.ssrLoadModule('/src/lib/session/uploads.ts')
const { ApiError } = await server.ssrLoadModule('/src/lib/api/client.ts')
const { describeUploadFailure } = await server.ssrLoadModule('/src/lib/session/failure.ts')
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

function setup(store, overrides = {}) {
  const log = []
  const steps = {
    upload: async (id, voiceId, file) =>
      log.push(`upload ${id} voice ${voiceId} ${file.name} ${file.type}`),
    activate: async id => log.push(`activate ${id}`),
    describe: describeUploadFailure,
    ...overrides,
  }
  return { uploads: new UploadQueue(store, steps), log, steps }
}

function pendingFirstUpload(t, store) {
  const pending = Promise.withResolvers()
  const { uploads, log, steps } = setup(store)
  t.mock.method(steps, 'upload', () => pending.promise, { times: 1 })
  return { pending, log, uploads }
}

test('a take is stored before its upload, and removed once it is in', async () => {
  const store = await openTakeStore(idb)
  assert.equal(store.persistent, true)
  let storedDuringUpload
  const { log, uploads } = setup(store, {
    upload: async (id, voiceId, file) => {
      storedDuringUpload = (await store.list()).length
      log.push(`upload ${id} voice ${voiceId} ${file.name} ${file.type}`)
    },
  })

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
  const { uploads } = setup(store, {
    upload: id => {
      order.push(`start ${id}`)
      return id === 1 ? pending.promise : Promise.resolve()
    },
  })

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
  const { uploads: first } = setup(store, {
    upload: async () => {
      throw new ApiError(0, 'Netwerkfout')
    },
  })
  await first.add(take(4))
  await first.settled()
  assert.deepEqual(first.counts, { saved: 0, failed: 1, busy: 0 })
  assert.equal(first.items[0].take.error, 'Netwerkfout')

  // A reload: a new store on the same database, and a new queue.
  const reopened = await openTakeStore(idb)
  const [left] = await reopened.list()
  assert.equal(left.error, 'Netwerkfout', 'the failure is remembered with the take')
  const { uploads: second, log } = setup(reopened)
  await second.adopt(left)
  await second.settled()
  assert.deepEqual(log, ['upload 4 voice 4 opname-4.wav audio/wav'])
  assert.equal((await reopened.list()).length, 0)
})

test('a take refused for good is not retried and can be thrown away', async () => {
  const store = await openTakeStore(idb)
  let attempts = 0
  const { uploads } = setup(store, {
    upload: async () => {
      attempts++
      throw new ApiError(422, 'Stil of te zacht')
    },
  })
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
  const { log, uploads } = setup(store, {
    upload: async (id, voiceId, file) => {
      await pending.promise
      log.push(`upload ${id} voice ${voiceId} ${file.name} ${file.type}`)
    },
  })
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
  const { log, uploads } = setup(store, {
    activate: async id => {
      log.push(`activate ${id}`)
      if (activations++ === 0) throw new ApiError(503, 'Tijdelijk niet beschikbaar')
    },
  })

  await uploads.add(take(5, { activate: true }))
  await uploads.settled()
  assert.match(
    uploads.items[0].take.error,
    /Audio opgeslagen, activeren mislukt: Tijdelijk niet beschikbaar/
  )
  const [left] = await store.list()
  assert.equal(left.uploaded, true)
  assert.equal(left.file.size, 0)
  assert.equal(uploads.items[0].take.file.size, 0)

  uploads.retryFailed()
  await uploads.settled()
  assert.deepEqual(log, ['upload 5 voice 4 opname-5.wav audio/wav', 'activate 5', 'activate 5'])
  assert.equal(uploads.counts.saved, 1)
  assert.equal((await store.list()).length, 0)
})

test('without IndexedDB takes live in memory, and say so', async () => {
  const store = await openTakeStore(null)
  assert.equal(store.persistent, false)
  const { uploads } = setup(store)
  await uploads.add(take(6))
  await uploads.settled()
  assert.equal(uploads.counts.saved, 1)
})

test('a newer take of a story replaces its failed one, so a retry cannot overwrite it', async t => {
  const store = await openTakeStore(idb)
  const { pending, log, uploads } = pendingFirstUpload(t, store)
  await uploads.add(take(3, { fileName: 'oud.wav' }))
  pending.reject(new Error('Netwerkfout'))
  await uploads.settled()
  await uploads.add(take(3, { fileName: 'nieuw.wav' }))
  await uploads.settled()
  uploads.retryFailed()
  await uploads.settled()
  assert.deepEqual(log, ['upload 3 voice 4 nieuw.wav audio/wav'])
  assert.deepEqual(uploads.counts, { saved: 1, failed: 0, busy: 0 })
  assert.equal((await store.list()).length, 0)
})

test("another voice's take of the same story leaves a failed one in place", async t => {
  const store = await openTakeStore(idb)
  const { pending, log, uploads } = pendingFirstUpload(t, store)
  await uploads.add(take(3, { fileName: 'anna.wav' }))
  pending.reject(new Error('Netwerkfout'))
  await uploads.settled()
  await uploads.add(take(3, { voiceId: 5, fileName: 'bram.wav' }))
  await uploads.settled()
  uploads.retryFailed()
  await uploads.settled()
  assert.deepEqual(log, [
    'upload 3 voice 5 bram.wav audio/wav',
    'upload 3 voice 4 anna.wav audio/wav',
  ])
})

test('an adopted take belongs to this tab from then on', async () => {
  const store = await openTakeStore(idb)
  const pending = Promise.withResolvers()
  const { uploads } = setup(store, { upload: () => pending.promise })
  await uploads.adopt({ ...take(2), id: 'old', createdAt: 1, tabId: 'closed-tab' })
  assert.equal((await store.list())[0].tabId, TAB_ID)
  pending.resolve()
  await uploads.settled()
})

test('a take that fails after a newer one of its story was queued is not retried', async t => {
  const store = await openTakeStore(idb)
  const { pending, log, uploads } = pendingFirstUpload(t, store)
  await uploads.add(take(3, { fileName: 'oud.wav' }))
  await uploads.add(take(3, { fileName: 'nieuw.wav' }))
  pending.reject(new Error('Netwerkfout'))
  await uploads.settled()
  uploads.retryFailed()
  await uploads.settled()
  assert.deepEqual(log, ['upload 3 voice 4 nieuw.wav audio/wav'])
  assert.deepEqual(await store.list(), [])
})

test('two overlapping adoptions of a take upload it once', async () => {
  const store = await openTakeStore(idb)
  const { log, uploads } = setup(store)
  const left = { ...take(3), id: 'old', createdAt: 1 }
  await Promise.all([uploads.adopt(left), uploads.adopt(left)])
  await uploads.settled()
  assert.equal(log.length, 1)
})

test('a leftover older than a take of its story in this queue is not uploaded over it', async () => {
  const store = await openTakeStore(idb)
  const { log, uploads } = setup(store)
  await uploads.add(take(3, { fileName: 'nieuw.wav' }))
  await uploads.settled()
  const old = { ...take(3, { fileName: 'oud.wav' }), id: 'old', createdAt: 1 }
  await store.put(old)
  await uploads.adopt(old)
  await uploads.settled()
  assert.deepEqual(log, ['upload 3 voice 4 nieuw.wav audio/wav'])
  assert.deepEqual(await store.list(), [], 'the old take is thrown away')
})

test('a failed take stays queued until the next visit, when it can be adopted again', async t => {
  const store = await openTakeStore(idb)
  const { pending, log, uploads } = pendingFirstUpload(t, store)
  await uploads.add(take(5))
  const [stored] = await store.list()
  assert.equal(uploads.isQueued(stored.id), true)
  pending.reject(new Error('Netwerkfout'))
  await uploads.settled()
  assert.equal(uploads.isQueued(stored.id), true)

  uploads.forgetSettled()
  const [left] = await store.list()
  assert.equal(uploads.isQueued(left.id), false, 'offered again on a next visit')
  await uploads.adopt(left)
  await uploads.settled()
  assert.deepEqual(log, ['upload 5 voice 4 opname-5.wav audio/wav'])
  assert.deepEqual(uploads.counts, { saved: 1, failed: 0, busy: 0 })
})

test('a newer adopted leftover drops an older one that failed, so a retry cannot undo it', async t => {
  const store = await openTakeStore(idb)
  const { pending, log, uploads } = pendingFirstUpload(t, store)
  await uploads.adopt({ ...take(33, { fileName: 'oud.wav' }), id: 'a', createdAt: 1 })
  pending.reject(new Error('Netwerkfout'))
  await uploads.settled()
  await uploads.adopt({ ...take(33, { fileName: 'nieuw.wav' }), id: 'b', createdAt: 2 })
  await uploads.settled()
  uploads.retryFailed()
  await uploads.settled()
  assert.deepEqual(log, ['upload 33 voice 4 nieuw.wav audio/wav'])
})

test('a new visit forgets what is settled; a failure kept in the store becomes a leftover', async () => {
  const store = await openTakeStore(idb)
  let attempts = 0
  const { uploads } = setup(store, {
    upload: async () => {
      if (++attempts === 1) throw new ApiError(0, 'Netwerkfout')
    },
  })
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
  const { uploads } = setup(store, {
    upload: async () => {
      throw new Error('Offline')
    },
  })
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
