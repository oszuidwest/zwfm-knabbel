import type { Recorder } from '#lib/audio/recorder.js'
import type { Story } from '#lib/types/index.js'
import { estimateReadingSeconds } from '#lib/utils/reading.js'
import { takeWarnings } from './checks'
import { sessionAction, type SessionAction } from './keys'
import type { NewTake } from './uploads'

/** The part of the recorder a session drives. */
type SessionRecorder = Readonly<
  Pick<
    Recorder,
    'state' | 'busy' | 'take' | 'elapsedSeconds' | 'peakLevel' | 'start' | 'stop' | 'discard'
  >
>

export interface SessionControllerOptions {
  stories: Story[]
  /** The voice reading in this session. */
  voiceId: number
  recorder: SessionRecorder
  addUpload: (take: NewTake) => Promise<void>
  confirm: (message: string) => boolean
  countdownSeconds: () => number
  deviceId: () => string | undefined
  onchange?: () => void
  onfinish?: () => void
  onplay?: () => void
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

  #o: SessionControllerOptions
  #stopping: Promise<void> | null = null

  constructor(options: SessionControllerOptions) {
    this.#o = options
  }

  get story(): Story | undefined {
    return this.#o.stories[this.index]
  }

  /** Reasons to look at the current take again before saving it. */
  warnings(): string[] {
    if (!this.#o.recorder.take) return []
    return takeWarnings({
      durationSeconds: this.#o.recorder.elapsedSeconds,
      peakLevel: this.#o.recorder.peakLevel,
      estimatedSeconds: estimateReadingSeconds(this.story?.text),
    })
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
        return this.finish()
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
    // A take that stops by itself at its maximum length is not ready yet either.
    const stoppingByItself = recorder.state === 'stopping' && !this.#stopping
    if (this.saving || recorder.state === 'starting' || stoppingByItself) return
    // A recording that ends up empty stays on this story; only a plain "next" skips it.
    const savingRecording = recorder.state === 'recording' || recorder.state === 'stopping'
    this.saving = true
    this.#changed()
    try {
      // "Next" right after stopping waits for the take instead of being lost.
      if (this.#stopping) await this.#stopping
      else if (recorder.state === 'countdown' || recorder.state === 'recording') await this.#stop()
      const take = recorder.take
      if (savingRecording && !take) return
      const story = this.story
      if (!take || !story) {
        this.#goTo(this.index + 1)
        return
      }
      const warnings = this.warnings()
      if (warnings.length > 0 && !this.#o.confirm(`${warnings.join('\n')}\n\nToch opslaan?`)) {
        return
      }
      await this.#o.addUpload({
        storyId: story.id,
        storyTitle: story.title,
        voiceId: this.#o.voiceId,
        storyStatus: story.status,
        activate,
        file: take,
        fileName: take.name,
      })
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

  /** Ends the session, asking first when a take would be lost; a next session starts clean. */
  finish(): void {
    const recorder = this.#o.recorder
    if (this.saving) return
    if (
      (recorder.busy || recorder.take) &&
      !this.#o.confirm('De huidige opname is nog niet opgeslagen. Sessie toch stoppen?')
    ) {
      return
    }
    recorder.discard()
    this.#o.onfinish?.()
  }

  /**
   * Takes an edited text. A take of the old text no longer matches and is thrown
   * away, unless the reader moved on to another story while the text was saved.
   */
  textEdited(story: Story): void {
    const index = this.#o.stories.findIndex(candidate => candidate.id === story.id)
    if (index < 0) return
    this.#o.stories[index] = story
    if (index === this.index && this.#o.recorder.take) this.#o.recorder.discard()
    this.#changed()
  }

  #startTake(): void {
    const recorder = this.#o.recorder
    if (!this.story) return
    if (recorder.take) recorder.discard()
    void recorder.start(this.#o.deviceId(), this.#o.countdownSeconds())
    this.#changed()
  }

  #goTo(next: number): void {
    if (next >= this.#o.stories.length) {
      this.#o.onfinish?.()
      return
    }
    this.index = Math.max(0, next)
    this.#changed()
  }

  #changed(): void {
    this.#o.onchange?.()
  }
}
