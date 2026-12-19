import workletUrl from './recorder-worklet.js?url&no-inline'
import { MAX_UPLOAD_BYTES } from './upload'
import { toInt16, wavHeader } from './wav'
import { toLocalDateString } from '#lib/utils/format.js'

export type RecorderState =
  'idle' | 'starting' | 'countdown' | 'recording' | 'stopping' | 'recorded' | 'error'

/** What the recorder needs from the browser; replaced by fakes in tests. */
export interface RecorderEnvironment {
  isSecureContext: boolean
  mediaDevices: MediaDevices | undefined
  createContext: () => AudioContext
  createWorkletNode: (context: AudioContext) => AudioWorkletNode
  delay: (ms: number) => Promise<void>
}

const MAX_SECONDS = 300
/** A take stays well under the upload limit. */
const MAX_TAKE_BYTES = 0.9 * MAX_UPLOAD_BYTES
const RESUME_TIMEOUT_MS = 5000
const FLUSH_TIMEOUT_MS = 1000

// Voice processing is tuned for calls: it dulls a voice and makes the level pump.
const voiceConstraints: MediaTrackConstraints = {
  echoCancellation: false,
  noiseSuppression: false,
  autoGainControl: false,
  channelCount: { ideal: 1 },
  sampleRate: { ideal: 48000 },
}

class StartError extends Error {}

/**
 * Records one microphone take at a time as uncompressed mono audio. Not
 * MediaRecorder: that gives lossy WebM or MP4, depending on the browser.
 */
export class Recorder {
  state: RecorderState = 'idle'
  error = ''
  take: File | null = null
  countdownSeconds = 0
  /** The limit for this take, lowered when the sample rate would make it too large. */
  effectiveMaxSeconds = MAX_SECONDS

  #env: RecorderEnvironment
  #onchange: (peak: number) => void
  #stream: MediaStream | null = null
  #context: AudioContext | null = null
  #worklet: AudioWorkletNode | null = null
  #chunks: Int16Array<ArrayBuffer>[] = []
  #sampleCount = 0
  #sampleRate = 48000
  #flushed: (() => void) | null = null

  /** onchange also gets the peak of each batch of samples, 0..1 (above when it clips), for a meter. */
  constructor(env: RecorderEnvironment, onchange: (peak: number) => void = () => {}) {
    this.#env = env
    this.#onchange = onchange
  }

  get elapsedSeconds(): number {
    return this.#sampleCount / this.#sampleRate
  }

  /** Whether the microphone is (about to be) in use. */
  get busy(): boolean {
    return this.state !== 'idle' && this.state !== 'recorded' && this.state !== 'error'
  }

  /**
   * Starts a take. Call it straight from a click: the audio context is created
   * before anything is awaited, which Safari needs to let it run.
   */
  async start(deviceId?: string, countdown = 0): Promise<void> {
    if (this.busy) return
    this.#reset()

    if (!this.#env.isSecureContext || !this.#env.mediaDevices) {
      return this.#fail('Opnemen kan alleen via een beveiligde verbinding (https).')
    }

    let context: AudioContext
    try {
      context = this.#env.createContext()
    } catch {
      return this.#fail(unsupportedMessage)
    }
    this.#context = context
    // Started now, still inside the user's click; awaited further down.
    const resumed = (context.state === 'suspended' ? context.resume() : Promise.resolve()).then(
      () => true,
      () => false
    )
    this.#set('starting')

    try {
      const stream = await this.#openMicrophone(deviceId)
      if (context !== this.#context) {
        stream.getTracks().forEach(track => track.stop())
        return
      }
      this.#stream = stream

      if (!context.audioWorklet) throw new StartError(unsupportedMessage)
      try {
        await context.audioWorklet.addModule(workletUrl)
      } catch {
        throw new StartError(
          'De opnamemodule kon niet worden geladen. Herlaad de pagina en probeer het opnieuw.'
        )
      }
      if (context !== this.#context) return

      this.#sampleRate = context.sampleRate
      this.effectiveMaxSeconds = Math.min(
        MAX_SECONDS,
        Math.floor((MAX_TAKE_BYTES - 44) / (this.#sampleRate * 2))
      )

      const worklet = this.#env.createWorkletNode(context)
      // The processor leaves its output silent while it sends samples over its port.
      context.createMediaStreamSource(stream).connect(worklet).connect(context.destination)
      this.#worklet = worklet

      worklet.port.onmessage = (event: MessageEvent<WorkletMessage>) => this.#receive(event.data)

      // An unplugged microphone ends the track; keep what was recorded.
      stream.getAudioTracks().forEach(track => {
        track.onended = () => void this.stop()
      })

      const running = await Promise.race([
        resumed,
        this.#env.delay(RESUME_TIMEOUT_MS).then(() => false),
      ])
      if (context !== this.#context) return
      if (!running) {
        throw new StartError('Het geluid kon niet worden gestart. Probeer het opnieuw.')
      }
      for (this.countdownSeconds = countdown; this.countdownSeconds > 0; this.countdownSeconds--) {
        this.#set('countdown')
        await this.#env.delay(1000)
        if (context !== this.#context) return
      }
      // The last countdown batch is still in the worklet; flushed now, it is left out.
      // Without the answer it could still arrive once the take runs, so the start fails.
      if (countdown && !(await this.#flush())) {
        throw new StartError('De opname kon niet worden gestart. Probeer het opnieuw.')
      }
      if (context !== this.#context) return
      this.#set('recording')
    } catch (err) {
      if (context !== this.#context) return
      this.#release()
      this.#fail(err instanceof StartError ? err.message : describeStartError(err))
    }
  }

  /** Ends the take, collecting what is still on its way, and turns it into a WAV file. */
  async stop(): Promise<void> {
    if (this.state === 'countdown') return this.discard()
    if (this.state !== 'recording') return
    const context = this.#context
    this.#set('stopping')

    await this.#flush()
    if (context !== this.#context) return
    this.#release()

    if (this.#sampleCount === 0) {
      this.#fail('Er is niets opgenomen. Controleer de microfoon en probeer het opnieuw.')
      return
    }

    this.take = new File(
      [wavHeader(this.#sampleCount, this.#sampleRate), ...this.#chunks],
      `opname-${fileStamp(new Date())}.wav`,
      { type: 'audio/wav' }
    )
    this.#chunks = []
    this.#set('recorded')
  }

  /** Throws the take or the attempt away and frees the microphone. */
  discard(): void {
    this.#reset()
    this.#set('idle')
  }

  /** Frees the microphone for good, as when the component unmounts. */
  dispose(): void {
    this.#release()
    this.#chunks = []
  }

  /**
   * The worklet holds up to one batch; this has it sent before going on.
   * Resolves false when the worklet did not answer in time.
   */
  async #flush(): Promise<boolean> {
    if (!this.#worklet) return false
    const flushed = new Promise<boolean>(resolve => (this.#flushed = () => resolve(true)))
    this.#worklet.port.postMessage({ type: 'flush' })
    const answered = await Promise.race([
      flushed,
      this.#env.delay(FLUSH_TIMEOUT_MS).then(() => false),
    ])
    this.#flushed = null
    return answered
  }

  #receive(message: WorkletMessage): void {
    if (message.type === 'flushed') return this.#flushed?.()
    const { samples, peak } = message
    // Only the take is kept; #release() detaches this handler before idle, recorded or error.
    if (this.state === 'recording' || this.state === 'stopping') {
      this.#chunks.push(Int16Array.from(samples, toInt16))
      this.#sampleCount += samples.length
    }
    this.#onchange(peak)
    if (this.state === 'recording' && this.elapsedSeconds >= this.effectiveMaxSeconds) {
      void this.stop()
    }
  }

  async #openMicrophone(deviceId?: string): Promise<MediaStream> {
    const mediaDevices = this.#env.mediaDevices!
    const audio = { ...voiceConstraints, ...(deviceId ? { deviceId: { exact: deviceId } } : {}) }
    try {
      return await mediaDevices.getUserMedia({ audio, video: false })
    } catch (err) {
      // A remembered microphone that is gone falls back to the default one.
      if (deviceId && isNamed(err, 'OverconstrainedError', 'NotFoundError')) {
        return mediaDevices.getUserMedia({ audio: voiceConstraints, video: false })
      }
      throw err
    }
  }

  #reset(): void {
    this.#release()
    this.take = null
    this.#chunks = []
    this.#sampleCount = 0
    this.error = ''
  }

  #release(): void {
    if (this.#worklet) this.#worklet.port.onmessage = null
    this.#worklet = null
    this.#stream?.getTracks().forEach(track => {
      track.onended = null
      track.stop()
    })
    this.#stream = null
    // Closing the context is what turns the browser's microphone indicator off.
    this.#context?.close().catch(() => {})
    this.#context = null
  }

  #fail(message: string): void {
    this.error = message
    this.#set('error')
  }

  #set(state: RecorderState): void {
    this.state = state
    this.#onchange(0)
  }
}

type WorkletMessage = { type: 'samples'; samples: Float32Array; peak: number } | { type: 'flushed' }

const unsupportedMessage =
  'Deze browser kan niet opnemen. Gebruik een recente versie van Chrome, Edge, Firefox of Safari.'

/** The environment of a real browser. */
export function browserEnvironment(): RecorderEnvironment {
  return {
    isSecureContext: globalThis.isSecureContext ?? false,
    mediaDevices: globalThis.navigator?.mediaDevices,
    createContext: () => new AudioContext(),
    createWorkletNode: context => new AudioWorkletNode(context, 'knabbel-recorder'),
    delay: ms => new Promise(resolve => setTimeout(resolve, ms)),
  }
}

function describeStartError(err: unknown): string {
  if (isNamed(err, 'NotAllowedError', 'SecurityError')) {
    return 'Geen toegang tot de microfoon. Sta de microfoon toe in je browser en probeer het opnieuw.'
  }
  if (isNamed(err, 'NotFoundError', 'OverconstrainedError')) {
    return 'Geen microfoon gevonden. Sluit een microfoon aan en probeer het opnieuw.'
  }
  if (isNamed(err, 'NotReadableError', 'AbortError')) {
    return 'De microfoon is in gebruik door een ander programma of kan niet worden gestart.'
  }
  if (isNamed(err, 'NotSupportedError')) return unsupportedMessage
  return 'Opnemen starten mislukt. Probeer het opnieuw.'
}

/** Converts a peak level to dBFS for the meter, clamped to -60..0. */
export function toDbfs(level: number): number {
  if (!(level > 0)) return -60
  return Math.max(-60, Math.min(0, 20 * Math.log10(level)))
}

function isNamed(err: unknown, ...names: string[]): boolean {
  return (
    typeof err === 'object' && err !== null && names.includes((err as { name?: string }).name ?? '')
  )
}

function fileStamp(date: Date): string {
  const time = date.toTimeString().slice(0, 8).replaceAll(':', '')
  return `${toLocalDateString(date).replaceAll('-', '')}-${time}`
}
