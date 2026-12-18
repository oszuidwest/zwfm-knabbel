import type { PendingTake, TakeStore } from './take-store'
import { TAB_ID } from './tabs'

export type UploadStatus = 'pending' | 'uploading' | 'saved' | 'failed'

export interface UploadItem {
  /** The take; its audio is dropped once it is on the server. */
  take: PendingTake
  status: UploadStatus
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

export type NewTake = Omit<PendingTake, 'id' | 'createdAt' | 'tabId'>

/**
 * Uploads takes one after another in the background, so the reader can go on
 * to the next story. Every take is stored before its upload starts and removed
 * only once the upload (and the activation, when asked) worked. A take the
 * browser will not store, for example with storage full, is still uploaded,
 * from memory.
 */
export class UploadQueue {
  items: UploadItem[] = []
  /** Called on every change; a page that shows the queue sets it while it is open. */
  onchange: () => void

  #store: TakeStore
  #steps: UploadSteps
  #working: Promise<void> | null = null
  #nextId = 0
  /** Takes being adopted, so a second click does not queue one twice. */
  #adopting = new Set<string>()

  constructor(store: TakeStore, steps: UploadSteps, onchange: () => void = () => {}) {
    this.#store = store
    this.#steps = steps
    this.onchange = onchange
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
    return this.items.filter(item => item.status !== 'saved' && item.volatile).length
  }

  /** Stores the take, with this tab as its owner, then queues its upload. */
  async add(take: NewTake, now = Date.now()): Promise<void> {
    const stored: PendingTake = {
      ...take,
      id: `${now}-${take.storyId}-${this.#nextId++}`,
      createdAt: now,
      tabId: TAB_ID,
    }
    let persisted = this.#store.persistent
    try {
      await this.#store.put(stored)
    } catch {
      persisted = false
    }
    await this.#queue({ take: stored, status: 'pending', volatile: !persisted })
  }

  /** Queues a take a previous session left in the store, as it was assessed. */
  async adopt(take: PendingTake): Promise<void> {
    if (this.isQueued(take.id)) return
    this.#adopting.add(take.id)
    // A take that failed on an earlier visit comes back as a leftover; it is queued afresh.
    this.items = this.items.filter(item => item.take.id !== take.id)
    // This tab uploads it now, so another open tab leaves it alone.
    const fresh = { ...take, tabId: TAB_ID, permanent: false, error: undefined }
    await this.#store.put(fresh).catch(() => {})
    this.#adopting.delete(take.id)
    // The newest take of a story wins; an older leftover would overwrite it.
    if (this.#hasNewer(fresh)) {
      await this.#store.delete(fresh.id).catch(() => {})
      return this.onchange()
    }
    await this.#queue({ take: fresh, status: 'pending' })
  }

  /** Whether this queue is uploading the take, or will; a failed one is not. */
  isQueued(id: string): boolean {
    return (
      this.#adopting.has(id) ||
      this.items.some(item => item.take.id === id && item.status !== 'failed')
    )
  }

  /**
   * Forgets what a previous visit to the page finished: saved takes, and
   * failures the store keeps, which the next visit offers as leftovers.
   */
  forgetSettled(): void {
    this.items = this.items.filter(
      item => item.status === 'pending' || item.status === 'uploading' || item.volatile
    )
  }

  /** Retries what failed for a reason that may pass. */
  retryFailed(): void {
    for (const item of this.items) {
      if (item.status === 'failed' && !item.take.permanent) item.status = 'pending'
    }
    this.onchange()
    this.#work()
  }

  /** Throws a failed take away, for good. */
  async discard(id: string): Promise<void> {
    const item = this.items.find(candidate => candidate.take.id === id)
    if (item && item.status !== 'failed') return
    this.items = this.items.filter(candidate => candidate.take.id !== id)
    await this.#store.delete(id).catch(() => {})
    this.onchange()
  }

  /** Resolves once nothing is pending or uploading. */
  settled(): Promise<void> {
    return this.#working ?? Promise.resolve()
  }

  async #queue(item: UploadItem): Promise<void> {
    this.items.push(item)
    for (const other of this.items) {
      if (other.take.storyId === item.take.storyId) await this.#dropIfSuperseded(other)
    }
    this.onchange()
    this.#work()
  }

  #work(): void {
    if (!this.#working && this.#next()) this.#working = this.#drain()
  }

  #next(): UploadItem | undefined {
    return this.items.find(item => item.status === 'pending')
  }

  // Cleared right after the last item, in the same step, so an item added then starts a new run.
  async #drain(): Promise<void> {
    let item: UploadItem | undefined
    while ((item = this.#next())) await this.#process(item)
    this.#working = null
  }

  async #process(item: UploadItem): Promise<void> {
    item.status = 'uploading'
    this.onchange()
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
      // The audio is on the server; a long session should not keep every take in memory.
      item.take = { ...take, file: new Blob() }
    } catch (err) {
      const failure = this.#steps.describe(err)
      item.status = 'failed'
      take.permanent = failure.permanent
      take.error = take.uploaded
        ? `Audio opgeslagen, activeren mislukt: ${failure.reason}`
        : failure.reason
      // Remembered with the take, so a later session knows not to retry blindly.
      await this.#store.put(take).catch(() => {})
      await this.#dropIfSuperseded(item)
    }
    this.onchange()
  }

  /** A failed take is thrown away once a newer take of its story is queued: a retry would overwrite that. */
  async #dropIfSuperseded(item: UploadItem): Promise<void> {
    if (item.status === 'failed' && this.#hasNewer(item.take)) await this.discard(item.take.id)
  }

  #hasNewer(take: PendingTake): boolean {
    return this.items.some(
      other =>
        other.take.id !== take.id &&
        other.take.storyId === take.storyId &&
        other.take.createdAt >= take.createdAt
    )
  }
}
