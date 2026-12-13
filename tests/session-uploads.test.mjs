import 'fake-indexeddb/auto'
import assert from 'node:assert/strict'
import { after, before, beforeEach, test } from 'node:test'
import { IDBFactory } from 'fake-indexeddb'
import { createServer } from 'vite'

let server
let openTakeStore
let UploadQueue

before(async () => {
  server = await createServer({
    server: { middlewareMode: true, watch: null, ws: false },
    appType: 'custom',
  })
  ;({ openTakeStore } = await server.ssrLoadModule('/src/lib/session/take-store.ts'))
  ;({ UploadQueue } = await server.ssrLoadModule('/src/lib/session/uploads.ts'))
})

after(async () => {
  await server?.close()
})

// A fresh database per test, as a fresh browser profile.
let idb
beforeEach(() => {
  idb = new IDBFactory()
})

const take = (storyId, extra = {}) => ({
  storyId,
  storyTitle: `Bericht ${storyId}`,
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
      upload: async (id, file) => log.push(`upload ${id} ${file.name} ${file.type}`),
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
    upload: async (id, file) => {
      storedDuringUpload = (await store.list()).length
      log.push(`upload ${id} ${file.name} ${file.type}`)
    },
  })
  const uploads = new UploadQueue(store, s)

  await uploads.add(take(1))
  await uploads.settled()

  assert.equal(storedDuringUpload, 1)
  assert.deepEqual(log, ['upload 1 opname-1.wav audio/wav'])
  assert.deepEqual(uploads.counts, { saved: 1, failed: 0, busy: 0 })
  assert.equal((await store.list()).length, 0)
})

test('uploads run in the background, one after another', async () => {
  const store = await openTakeStore(idb)
  const order = []
  let release
  const { steps: s } = steps({
    upload: id => {
      order.push(`start ${id}`)
      return id === 1 ? new Promise(resolve => (release = resolve)) : Promise.resolve()
    },
  })
  const uploads = new UploadQueue(store, s)

  await uploads.add(take(1))
  await uploads.add(take(2))
  assert.deepEqual(order, ['start 1'], 'the second waits, but adding did not')
  assert.equal(uploads.counts.busy, 2)

  release()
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
  assert.equal(first.items[0].error, 'Netwerkfout')

  // A reload: a new store on the same database, and a new queue.
  const reopened = await openTakeStore(idb)
  const [left] = await reopened.list()
  assert.equal(left.error, 'Netwerkfout', 'the failure is remembered with the take')
  const working = steps()
  const second = new UploadQueue(reopened, working.steps)
  await second.adopt(left)
  await second.settled()
  assert.deepEqual(working.log, ['upload 4 opname-4.wav audio/wav'])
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
  assert.equal(uploads.items[0].permanent, true)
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
  let release
  const { log, steps: s } = steps({
    upload: async (id, file) => {
      await new Promise(resolve => (release = resolve))
      log.push(`upload ${id} ${file.name} ${file.type}`)
    },
  })
  const uploads = new UploadQueue(store, s)
  assert.deepEqual(await uploads.add(take(9)), { persisted: false })
  assert.equal(uploads.unprotected, 1, 'would be lost on closing')
  await new Promise(r => setTimeout(r, 0))
  release()
  await uploads.settled()
  assert.deepEqual(log, ['upload 9 opname-9.wav audio/wav'])
  assert.equal(uploads.unprotected, 0)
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
  assert.match(uploads.items[0].error, /Audio opgeslagen, activeren mislukt: 403/)
  assert.equal((await store.list())[0].uploaded, true)

  uploads.retryFailed()
  await uploads.settled()
  assert.deepEqual(log, ['upload 5 opname-5.wav audio/wav', 'activate 5', 'activate 5'])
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
