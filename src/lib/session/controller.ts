import type { Story } from '#lib/types/index.js'
import { estimateReadingSeconds } from '#lib/utils/reading.js'
import { takeWarnings } from './checks'
import { sessionAction, type SessionAction } from './keys'
import type { NewTake } from './uploads'

/** The part of the recorder a session drives. */
export interface SessionRecorder {
  readonly state: string
  readonly busy: boolean
  readonly take: File | null
  /** The length of the take once it is made. */
  readonly elapsedSeconds: number
  readonly peakLevel: number
  start(deviceId?: string, countdown?: number): Promise<void>
  stop(): Promise<void>
  discard(): void
}

export interface SessionControllerOptions {
  stories: Story[]
  /** The voice reading in this session. */
  voiceId: number
  recorder: SessionRecorder
  addUpload: (take: NewTake) => Promise<{ persisted: boolean }>
  confirm: (message: string) => boolean
  tabId: string
  countdownSeconds: () => number
  deviceId: () => string | undefined
  onchange?: () => void
  onfinish?: () => void
  onplay?: () => void
  /** Called once a take could only be kept in memory. */
  onvolatile?: () => void
}

/**
 * The reading part of a recording session, without the screen: which story is
 * up, what a key does, and saving a take. Kept apart from the component so
 * races like a double "next" can be tested.
 */
export class SessionController {
  index = 0
  /** True while a take is being stored; keys and buttons that move on wait. */
  saving = false
  /** The story text changed after the current take was made. */
  textChangedAfterTake = false

  #o: SessionControllerOptions
  #stopping: Promise<void> | null = null

  constructor(options: SessionControllerOptions) {
    this.#o = options
  }

  get stories(): Story[] {
    return this.#o.stories
  }

  get story(): Story | undefined {
    return this.#o.stories[this.index]
  }

  get estimate(): number {
    return estimateReadingSeconds(this.story?.text)
  }

  /** Reasons to look at the current take again before saving it. */
  warnings(): string[] {
    const take = this.#o.recorder.take
    if (!take) return []
    const warnings = takeWarnings({
      durationSeconds: this.#o.recorder.elapsedSeconds,
      peakLevel: this.#o.recorder.peakLevel,
      estimatedSeconds: this.estimate,
    })
    if (this.textChangedAfterTake) {
      warnings.push('De tekst is na deze opname aangepast. Neem opnieuw op met R.')
    }
    return warnings
  }

  /** Handles a key press; returns whether it was a session key. */
  handleKey(event: Parameters<typeof sessionAction>[0]): boolean {
    const action = sessionAction(event)
    if (!action) return false
    this.run(action)
    return true
  }

  run(action: SessionAction): void {
    if (this.saving && action !== 'play') return
    switch (action) {
      case 'record':
        return this.toggleRecording()
      case 'retake':
        return this.retake()
      case 'next':
        return void this.save(false)
      case 'previous':
        return this.previous()
      case 'stop':
        return this.finish(true)
      case 'play':
        return this.#o.onplay?.()
    }
  }

  toggleRecording(): void {
    const recorder = this.#o.recorder
    if (this.saving || recorder.state === 'starting' || recorder.state === 'stopping') return
    // Stopping during the countdown calls the take off.
    if (recorder.state === 'countdown' || recorder.state === 'recording') {
      void this.#stop()
      return
    }
    this.#startTake()
  }

  #stop(): Promise<void> {
    this.#stopping = this.#o.recorder.stop().finally(() => (this.#stopping = null))
    return this.#stopping
  }

  retake(): void {
    if (this.saving || this.#o.recorder.busy) return
    this.#startTake()
  }

  /** Saves the take and moves on; without a take it skips the story. */
  async save(activate: boolean): Promise<void> {
    const recorder = this.#o.recorder
    if (this.saving || recorder.state === 'starting') return
    this.saving = true
    this.#changed()
    try {
      // "Next" right after stopping waits for the take instead of being lost.
      if (this.#stopping) await this.#stopping
      else if (recorder.state === 'countdown' || recorder.state === 'recording') await this.#stop()
      const take = recorder.take
      const story = this.story
      if (!take || !story) {
        this.#goTo(this.index + 1)
        return
      }
      const warnings = this.warnings()
      if (warnings.length > 0 && !this.#o.confirm(`${warnings.join('\n')}\n\nToch opslaan?`)) {
        return
      }
      const { persisted } = await this.#o.addUpload({
        storyId: story.id,
        storyTitle: story.title,
        voiceId: this.#o.voiceId,
        storyUpdatedAt: story.updated_at,
        storyStatus: story.status,
        tabId: this.#o.tabId,
        activate,
        file: take,
        fileName: take.name,
      })
      if (!persisted) this.#o.onvolatile?.()
      recorder.discard()
      this.#goTo(this.index + 1)
    } finally {
      this.saving = false
      this.#changed()
    }
  }

  previous(): void {
    const recorder = this.#o.recorder
    if (this.index === 0 || this.saving || recorder.busy) return
    if (
      recorder.take &&
      !this.#o.confirm('De opname van dit bericht is nog niet opgeslagen. Weggooien?')
    ) {
      return
    }
    recorder.discard()
    this.#goTo(this.index - 1)
  }

  finish(ask: boolean): void {
    const recorder = this.#o.recorder
    const unsaved = recorder.busy || !!recorder.take
    if (
      ask &&
      unsaved &&
      !this.#o.confirm('De huidige opname is nog niet opgeslagen. Sessie toch stoppen?')
    ) {
      return
    }
    this.#o.onfinish?.()
  }

  /** Records that the story text was edited, which a take made before no longer matches. */
  textEdited(story: Story): void {
    this.#o.stories[this.index] = story
    if (this.#o.recorder.take) this.textChangedAfterTake = true
    this.#changed()
  }

  #startTake(): void {
    const recorder = this.#o.recorder
    if (!this.story) return
    if (recorder.take) recorder.discard()
    this.textChangedAfterTake = false
    void recorder.start(this.#o.deviceId(), this.#o.countdownSeconds())
    this.#changed()
  }

  #goTo(next: number): void {
    if (next >= this.#o.stories.length) {
      this.#o.onfinish?.()
      return
    }
    this.index = Math.max(0, next)
    this.textChangedAfterTake = false
    this.#changed()
  }

  #changed(): void {
    this.#o.onchange?.()
  }
}
