import type { PendingTake, TakeStore } from './take-store'

export type UploadStatus = 'pending' | 'uploading' | 'saved' | 'failed'

export interface UploadItem {
  take: PendingTake
  status: UploadStatus
  error?: string
  /** A retry will not help: the story is gone, has no voice, or the audio was refused. */
  permanent?: boolean
  /** Only in memory, because the browser would not store it; lost on reload. */
  volatile?: boolean
}

export interface UploadFailure {
  /** A short Dutch reason. */
  reason: string
  permanent: boolean
}

export interface UploadSteps {
  upload: (storyId: number, voiceId: number, file: File) => Promise<unknown>
  activate: (storyId: number) => Promise<unknown>
  describe: (error: unknown) => UploadFailure
}

export type NewTake = Omit<PendingTake, 'id' | 'createdAt'>

/**
 * Uploads takes one after another in the background, so the reader can go on
 * to the next story. Every take is stored before its upload starts and removed
 * only once the upload (and the activation, when asked) worked. A take the
 * browser will not store, for example with storage full, is still uploaded,
 * from memory.
 */
export class UploadQueue {
  items: UploadItem[] = []

  #store: TakeStore
  #steps: UploadSteps
  #onchange: () => void
  #running = false
  #nextId = 0

  constructor(store: TakeStore, steps: UploadSteps, onchange: () => void = () => {}) {
    this.#store = store
    this.#steps = steps
    this.#onchange = onchange
  }

  get counts(): { saved: number; failed: number; busy: number } {
    let saved = 0
    let failed = 0
    let busy = 0
    for (const item of this.items) {
      if (item.status === 'saved') saved++
      else if (item.status === 'failed') failed++
      else busy++
    }
    return { saved, failed, busy }
  }

  /** Takes that would be lost when the page closes: in memory only and not uploaded. */
  get unprotected(): number {
    return this.items.filter(
      item => item.status !== 'saved' && (item.volatile || !this.#store.persistent)
    ).length
  }

  /**
   * Stores the take, then queues its upload. Resolves once it is queued, with
   * whether the browser kept a copy.
   */
  async add(take: NewTake, now = Date.now()): Promise<{ persisted: boolean }> {
    const stored: PendingTake = {
      ...take,
      id: `${now}-${take.storyId}-${this.#nextId++}`,
      createdAt: now,
    }
    let persisted = this.#store.persistent
    try {
      await this.#store.put(stored)
    } catch {
      persisted = false
    }
    this.items.push({ take: stored, status: 'pending', volatile: !persisted })
    this.#onchange()
    void this.#work()
    return { persisted }
  }

  /** Queues a take a previous session left in the store, as it was assessed. */
  async adopt(take: PendingTake): Promise<void> {
    if (this.items.some(item => item.take.id === take.id)) return
    const fresh = { ...take, permanent: false, error: undefined }
    await this.#store.put(fresh).catch(() => {})
    this.items.push({ take: fresh, status: 'pending' })
    this.#onchange()
    void this.#work()
  }

  /** Retries what failed for a reason that may pass. */
  retryFailed(): void {
    for (const item of this.items) {
      if (item.status === 'failed' && !item.permanent) {
        item.status = 'pending'
        item.error = undefined
      }
    }
    this.#onchange()
    void this.#work()
  }

  /** Throws a failed take away, for good. */
  async discard(id: string): Promise<void> {
    const item = this.items.find(candidate => candidate.take.id === id)
    if (item && item.status !== 'failed') return
    this.items = this.items.filter(candidate => candidate.take.id !== id)
    await this.#store.delete(id).catch(() => {})
    this.#onchange()
  }

  /** Waits until nothing is pending or uploading. */
  async settled(): Promise<void> {
    while (this.#running) await new Promise(resolve => setTimeout(resolve, 20))
  }

  async #work(): Promise<void> {
    if (this.#running) return
    this.#running = true
    try {
      let item: UploadItem | undefined
      while ((item = this.items.find(candidate => candidate.status === 'pending'))) {
        await this.#process(item)
      }
    } finally {
      this.#running = false
    }
  }

  async #process(item: UploadItem): Promise<void> {
    item.status = 'uploading'
    this.#onchange()
    const { take } = item
    try {
      if (!take.uploaded) {
        const file = new File([take.file], take.fileName, { type: 'audio/wav' })
        await this.#steps.upload(take.storyId, take.voiceId, file)
        take.uploaded = true
        if (take.activate) await this.#store.put(take).catch(() => {})
      }
      if (take.activate) await this.#steps.activate(take.storyId)
      await this.#store.delete(take.id).catch(() => {})
      item.status = 'saved'
    } catch (err) {
      const failure = this.#steps.describe(err)
      item.status = 'failed'
      item.permanent = failure.permanent
      item.error = take.uploaded
        ? `Audio opgeslagen, activeren mislukt: ${failure.reason}`
        : failure.reason
      // Remembered with the take, so a later session knows not to retry blindly.
      await this.#store
        .put({ ...take, permanent: failure.permanent, error: item.error })
        .catch(() => {})
    }
    this.#onchange()
  }
}
