/** A recorded take that is not on the server yet. */
export interface PendingTake {
  id: string
  storyId: number
  storyTitle: string
  /** The voice heard in the take; the upload sends it, so Babbel files the audio under it. */
  voiceId: number
  /** Set the story active once its audio is in. */
  activate: boolean
  /** The audio is in; only activating is left. */
  uploaded?: boolean
  file: Blob
  fileName: string
  createdAt: number
  /** The story's status when the take was made, so a changed story is not activated. */
  storyStatus?: string
  /** The browser tab that recorded it, so another live tab leaves it alone. */
  tabId?: string
  /** The last upload failed for a reason a retry will not fix. */
  permanent?: boolean
  /** Why the last upload failed, in Dutch. */
  error?: string
}

export interface TakeStore {
  /** False when takes only live in memory and are lost on reload. */
  readonly persistent: boolean
  put(take: PendingTake): Promise<void>
  delete(id: string): Promise<void>
  list(): Promise<PendingTake[]>
}

const DB_NAME = 'knabbel-recordings'
const STORE = 'takes'

/**
 * Keeps takes in IndexedDB until their upload worked, so a reload or a crashed
 * browser does not lose a recording. Falls back to memory where IndexedDB is
 * unavailable, as in some private windows.
 */
export async function openTakeStore(factory?: IDBFactory | null): Promise<TakeStore> {
  try {
    const source = factory === undefined ? globalThis.indexedDB : factory
    return source ? idbTakeStore(await open(source)) : memoryTakeStore()
  } catch {
    return memoryTakeStore()
  }
}

function open(factory: IDBFactory): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = factory.open(DB_NAME, 1)
    request.onupgradeneeded = () => {
      request.result.createObjectStore(STORE, { keyPath: 'id' })
    }
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
    request.onblocked = () => reject(new Error('IndexedDB is blocked'))
  })
}

function idbTakeStore(db: IDBDatabase): TakeStore {
  function run<T>(mode: IDBTransactionMode, work: (store: IDBObjectStore) => IDBRequest<T>) {
    return new Promise<T>((resolve, reject) => {
      const transaction = db.transaction(STORE, mode)
      const request = work(transaction.objectStore(STORE))
      // Resolved on commit, so a write is on disk before the caller goes on.
      transaction.oncomplete = () => resolve(request.result)
      transaction.onerror = () => reject(transaction.error)
      transaction.onabort = () => reject(transaction.error)
    })
  }

  return {
    persistent: true,
    put: async take => void (await run('readwrite', store => store.put(take))),
    delete: async id => void (await run('readwrite', store => store.delete(id))),
    list: async () =>
      ((await run('readonly', store => store.getAll())) as PendingTake[]).sort(
        (a, b) => a.createdAt - b.createdAt
      ),
  }
}

export function memoryTakeStore(): TakeStore {
  const takes = new Map<string, PendingTake>()
  return {
    persistent: false,
    put: async take => void takes.set(take.id, take),
    delete: async id => void takes.delete(id),
    list: async () => [...takes.values()].sort((a, b) => a.createdAt - b.createdAt),
  }
}
