import { toInt16, wavHeader } from './wav'
import { toLocalDateString } from '#lib/utils/format.js'

export type RecorderState = 'idle' | 'starting' | 'recording' | 'stopping' | 'recorded' | 'error'

/** A finished take, ready to be uploaded like a picked file. */
export interface Take {
  file: File
  durationSeconds: number
}

/** What the recorder needs from the browser; replaced by fakes in tests. */
export interface RecorderEnvironment {
  isSecureContext: boolean
  mediaDevices: MediaDevices | undefined
  createContext: () => AudioContext
  createWorkletNode: (context: AudioContext) => AudioWorkletNode
  workletUrl: string
  now: () => Date
  /** Defaults to setTimeout; tests make waiting instant. */
  delay?: (ms: number) => Promise<void>
}

export interface RecorderOptions {
  /** A take stops by itself after this many seconds, or sooner at high sample rates. */
  maxSeconds?: number
  /** Called after every change, so a component can copy the state it shows. */
  onchange?: () => void
}

/** Babbel refuses uploads over 100 MB; a take stays well under that. */
const MAX_TAKE_BYTES = 90 * 1024 * 1024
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
  /** Peak level of the latest batch, 0..1 (and above when the input clips). */
  level = 0
  /** When the take last reached full scale, for the clip indicator. */
  lastClipAt = 0
  elapsedSeconds = 0
  take: Take | null = null
  /** The limit for this take, lowered when the sample rate would make it too large. */
  effectiveMaxSeconds: number

  readonly maxSeconds: number

  #env: RecorderEnvironment
  #onchange: () => void
  #stream: MediaStream | null = null
  #context: AudioContext | null = null
  #worklet: AudioWorkletNode | null = null
  #chunks: Int16Array<ArrayBuffer>[] = []
  #sampleCount = 0
  #sampleRate = 48000
  #attempt = 0
  #flushed: (() => void) | null = null

  constructor(env: RecorderEnvironment, options: RecorderOptions = {}) {
    this.#env = env
    this.maxSeconds = options.maxSeconds ?? 300
    this.effectiveMaxSeconds = this.maxSeconds
    this.#onchange = options.onchange ?? (() => {})
  }

  /** Whether the microphone is (about to be) in use. */
  get busy(): boolean {
    return this.state === 'starting' || this.state === 'recording' || this.state === 'stopping'
  }

  /**
   * Starts a take. Call it straight from a click: the audio context is created
   * before anything is awaited, which Safari needs to let it run.
   */
  async start(deviceId?: string): Promise<void> {
    if (this.busy) return
    this.#reset()

    if (!this.#env.isSecureContext || !this.#env.mediaDevices) {
      return this.#fail('Opnemen kan alleen via een beveiligde verbinding (https).')
    }

    const attempt = ++this.#attempt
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
      if (attempt !== this.#attempt) {
        stream.getTracks().forEach(track => track.stop())
        return
      }
      this.#stream = stream

      if (!context.audioWorklet) throw new StartError(unsupportedMessage)
      try {
        await context.audioWorklet.addModule(this.#env.workletUrl)
      } catch {
        throw new StartError(
          'De opnamemodule kon niet worden geladen. Herlaad de pagina en probeer het opnieuw.'
        )
      }
      if (attempt !== this.#attempt) return

      this.#sampleRate = context.sampleRate
      this.effectiveMaxSeconds = Math.min(
        this.maxSeconds,
        Math.floor((MAX_TAKE_BYTES - 44) / (this.#sampleRate * 2))
      )

      const worklet = this.#env.createWorkletNode(context)
      // A worklet only runs while it leads to the speakers: through a muted gain.
      const mute = context.createGain()
      mute.gain.value = 0
      context.createMediaStreamSource(stream).connect(worklet).connect(mute)
      mute.connect(context.destination)
      this.#worklet = worklet

      worklet.port.onmessage = (event: MessageEvent<WorkletMessage>) => this.#receive(event.data)

      // An unplugged microphone ends the track; keep what was recorded.
      stream.getAudioTracks().forEach(track => {
        track.onended = () => {
          if (this.state === 'recording') void this.stop()
        }
      })

      const running = await Promise.race([
        resumed,
        this.#delay(RESUME_TIMEOUT_MS).then(() => false),
      ])
      if (attempt !== this.#attempt) return
      if (!running) {
        throw new StartError('Het geluid kon niet worden gestart. Probeer het opnieuw.')
      }
      this.#set('recording')
    } catch (err) {
      if (attempt !== this.#attempt) return
      this.#release()
      this.#fail(err instanceof StartError ? err.message : describeStartError(err))
    }
  }

  /** Ends the take, collecting what is still on its way, and turns it into a WAV file. */
  async stop(): Promise<void> {
    if (this.state !== 'recording') return
    const attempt = this.#attempt
    this.#set('stopping')

    // The worklet holds up to one batch; ask for it before taking the graph down.
    const worklet = this.#worklet
    if (worklet) {
      await Promise.race([
        new Promise<void>(resolve => {
          this.#flushed = resolve
          worklet.port.postMessage({ type: 'flush' })
        }),
        this.#delay(FLUSH_TIMEOUT_MS),
      ])
      this.#flushed = null
    }
    if (attempt !== this.#attempt) return
    this.#release()

    if (this.#sampleCount === 0) {
      this.#fail('Er is niets opgenomen. Controleer de microfoon en probeer het opnieuw.')
      return
    }

    const file = new File(
      [wavHeader(this.#sampleCount, this.#sampleRate), ...this.#chunks],
      `opname-${fileStamp(this.#env.now())}.wav`,
      { type: 'audio/wav' }
    )
    this.take = { file, durationSeconds: this.#sampleCount / this.#sampleRate }
    this.#chunks = []
    this.#set('recorded')
  }

  /** Throws the take or the attempt away and frees the microphone. */
  discard(): void {
    this.#attempt++
    this.#reset()
    this.#set('idle')
  }

  /** Frees the microphone for good, as when the component unmounts. */
  dispose(): void {
    this.#attempt++
    this.#release()
    this.#chunks = []
  }

  #receive(message: WorkletMessage): void {
    if (message.type === 'flushed') {
      this.#flushed?.()
      return
    }
    if (this.state !== 'recording' && this.state !== 'stopping') return

    const { samples, peak } = message
    this.#chunks.push(Int16Array.from(samples, toInt16))
    this.#sampleCount += samples.length
    this.elapsedSeconds = this.#sampleCount / this.#sampleRate
    this.level = peak
    if (peak >= 0.99) this.lastClipAt = this.#env.now().getTime()

    if (this.state === 'recording' && this.elapsedSeconds >= this.effectiveMaxSeconds) {
      void this.stop()
      return
    }
    this.#onchange()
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

  #delay(ms: number): Promise<void> {
    return this.#env.delay ? this.#env.delay(ms) : new Promise(resolve => setTimeout(resolve, ms))
  }

  #reset(): void {
    this.#release()
    this.take = null
    this.#chunks = []
    this.#sampleCount = 0
    this.elapsedSeconds = 0
    this.level = 0
    this.lastClipAt = 0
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
    this.#onchange()
  }
}

type WorkletMessage = { type: 'samples'; samples: Float32Array; peak: number } | { type: 'flushed' }

const unsupportedMessage =
  'Deze browser kan niet opnemen. Gebruik een recente versie van Chrome, Edge, Firefox of Safari.'

/** Lists the microphones; their names are only known once access was granted. */
export async function listMicrophones(
  mediaDevices: Pick<MediaDevices, 'enumerateDevices'> | undefined
): Promise<{ id: string; label: string }[]> {
  if (!mediaDevices) return []
  try {
    const devices = await mediaDevices.enumerateDevices()
    return devices
      .filter(device => device.kind === 'audioinput' && device.deviceId)
      .map((device, index) => ({
        id: device.deviceId,
        label: device.label || `Microfoon ${index + 1}`,
      }))
  } catch {
    return []
  }
}

/** The environment of a real browser. */
export function browserEnvironment(workletUrl: string): RecorderEnvironment {
  return {
    isSecureContext: globalThis.isSecureContext ?? false,
    mediaDevices: globalThis.navigator?.mediaDevices,
    createContext: () => new AudioContext(),
    createWorkletNode: context => new AudioWorkletNode(context, 'knabbel-recorder'),
    workletUrl,
    now: () => new Date(),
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
  const time = [date.getHours(), date.getMinutes(), date.getSeconds()]
  return `${toLocalDateString(date).replaceAll('-', '')}-${time.map(n => String(n).padStart(2, '0')).join('')}`
}
