import type { PendingTake, TakeStore } from './take-store'

export type UploadStatus = 'pending' | 'uploading' | 'saved' | 'failed'

export interface UploadItem {
  take: PendingTake
  status: UploadStatus
  error?: string
}

export interface UploadSteps {
  upload: (storyId: number, file: File) => Promise<unknown>
  activate: (storyId: number) => Promise<unknown>
  /** Turns an error into a short Dutch reason. */
  describe: (error: unknown) => string
}

/**
 * Uploads takes one after another in the background, so the reader can go on
 * to the next story. Every take is stored before its upload starts and removed
 * only once the upload (and the activation, when asked) worked.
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

  /** Stores the take, then queues its upload. Resolves once it is stored. */
  async add(take: Omit<PendingTake, 'id' | 'createdAt'>, now = Date.now()): Promise<void> {
    const stored: PendingTake = {
      ...take,
      id: `${now}-${take.storyId}-${this.#nextId++}`,
      createdAt: now,
    }
    await this.#store.put(stored)
    this.items.push({ take: stored, status: 'pending' })
    this.#onchange()
    void this.#work()
  }

  /** Queues the takes a previous session left in the store. */
  async resume(): Promise<number> {
    const known = new Set(this.items.map(item => item.take.id))
    const left = (await this.#store.list()).filter(take => !known.has(take.id))
    for (const take of left) this.items.push({ take, status: 'pending' })
    this.#onchange()
    void this.#work()
    return left.length
  }

  retryFailed(): void {
    for (const item of this.items) {
      if (item.status === 'failed') {
        item.status = 'pending'
        item.error = undefined
      }
    }
    this.#onchange()
    void this.#work()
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
        await this.#steps.upload(take.storyId, file)
        take.uploaded = true
        if (take.activate) await this.#store.put(take)
      }
      if (take.activate) await this.#steps.activate(take.storyId)
      await this.#store.delete(take.id)
      item.status = 'saved'
    } catch (err) {
      item.status = 'failed'
      item.error = take.uploaded
        ? `Audio opgeslagen, activeren mislukt: ${this.#steps.describe(err)}`
        : this.#steps.describe(err)
    }
    this.#onchange()
  }
}
