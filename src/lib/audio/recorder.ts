import { encodeWav } from './wav'

export type RecorderState = 'idle' | 'starting' | 'recording' | 'recorded' | 'error'

/** A finished take, ready to be uploaded like a picked file. */
export interface Take {
  file: File
  durationSeconds: number
  sampleRate: number
}

/** What the recorder needs from the browser; replaced by fakes in tests. */
export interface RecorderEnvironment {
  isSecureContext: boolean
  mediaDevices: Pick<MediaDevices, 'getUserMedia' | 'enumerateDevices'> | undefined
  createContext: () => AudioContext
  createWorkletNode: (context: AudioContext, name: string) => AudioWorkletNode
  workletUrl: string
  now: () => Date
}

export interface RecorderOptions {
  /** A take stops by itself after this many seconds. */
  maxSeconds?: number
  /** Called after every change, so a component can copy the state it shows. */
  onchange?: () => void
}

export const WORKLET_NAME = 'knabbel-recorder'
export const DEFAULT_MAX_SECONDS = 300

// Broadcast takes need the voice as the microphone hears it. The defaults are
// tuned for video calls: echo cancellation and noise suppression dull a voice,
// and automatic gain makes the level pump between sentences.
const voiceConstraints: MediaTrackConstraints = {
  echoCancellation: false,
  noiseSuppression: false,
  autoGainControl: false,
  channelCount: { ideal: 1 },
  sampleRate: { ideal: 48000 },
}

/**
 * Records one microphone take at a time as uncompressed mono audio.
 *
 * MediaRecorder is avoided on purpose: it produces WebM or MP4 depending on the
 * browser, and the take would be lossy before Babbel ever touches it.
 */
export class Recorder {
  state: RecorderState = 'idle'
  error = ''
  /** Peak level of the latest block, 0..1. */
  level = 0
  /** When the take last reached full scale, for the clip indicator. */
  lastClipAt = 0
  elapsedSeconds = 0
  take: Take | null = null

  readonly maxSeconds: number

  #env: RecorderEnvironment
  #onchange: () => void
  #stream: MediaStream | null = null
  #context: AudioContext | null = null
  #nodes: AudioNode[] = []
  #chunks: Float32Array[] = []
  #sampleCount = 0
  #sampleRate = 48000
  #attempt = 0

  constructor(env: RecorderEnvironment, options: RecorderOptions = {}) {
    this.#env = env
    this.maxSeconds = options.maxSeconds ?? DEFAULT_MAX_SECONDS
    this.#onchange = options.onchange ?? (() => {})
  }

  /** Whether stopping now would lose sound the user has not saved. */
  get hasUnsavedSound(): boolean {
    return this.state === 'recording' || this.state === 'recorded'
  }

  async start(deviceId?: string): Promise<void> {
    if (this.state === 'starting' || this.state === 'recording') return
    this.#release()
    this.take = null
    this.#chunks = []
    this.#sampleCount = 0
    this.elapsedSeconds = 0
    this.level = 0
    this.lastClipAt = 0
    this.error = ''

    const unavailable = this.#unavailableReason()
    if (unavailable) return this.#fail(unavailable)

    const attempt = ++this.#attempt
    this.#set('starting')

    try {
      const stream = await this.#openMicrophone(deviceId)
      if (attempt !== this.#attempt) {
        stream.getTracks().forEach(track => track.stop())
        return
      }
      this.#stream = stream

      const context = this.#env.createContext()
      this.#context = context
      this.#sampleRate = context.sampleRate
      await context.audioWorklet.addModule(this.#env.workletUrl)
      if (attempt !== this.#attempt) return

      const source = context.createMediaStreamSource(stream)
      const recorder = this.#env.createWorkletNode(context, WORKLET_NAME)
      // The worklet is only pulled while it leads to the speakers, so it is
      // connected through a muted gain: no monitoring, no feedback.
      const mute = context.createGain()
      mute.gain.value = 0
      source.connect(recorder)
      recorder.connect(mute)
      mute.connect(context.destination)
      this.#nodes = [source, recorder, mute]

      recorder.port.onmessage = (event: MessageEvent<{ samples: Float32Array; peak: number }>) =>
        this.#receive(event.data)

      // An unplugged microphone ends the track; keep what was recorded.
      stream.getAudioTracks().forEach(track => {
        track.onended = () => {
          if (this.state === 'recording') this.stop()
        }
      })

      if (context.state === 'suspended') await context.resume()
      if (attempt !== this.#attempt) return
      this.#set('recording')
    } catch (err) {
      if (attempt !== this.#attempt) return
      this.#release()
      this.#fail(describeStartError(err))
    }
  }

  /** Ends the take and turns it into a WAV file. */
  stop(): void {
    if (this.state !== 'recording') return
    this.#release()

    if (this.#sampleCount === 0) {
      this.#fail('Er is niets opgenomen. Controleer de microfoon en probeer het opnieuw.')
      return
    }

    const file = new File(
      [encodeWav(this.#chunks, this.#sampleRate)],
      `opname-${fileStamp(this.#env.now())}.wav`,
      { type: 'audio/wav' }
    )
    this.take = {
      file,
      durationSeconds: this.#sampleCount / this.#sampleRate,
      sampleRate: this.#sampleRate,
    }
    this.#chunks = []
    this.#set('recorded')
  }

  /** Throws the take or the attempt away and frees the microphone. */
  discard(): void {
    this.#attempt++
    this.#release()
    this.#chunks = []
    this.take = null
    this.error = ''
    this.level = 0
    this.elapsedSeconds = 0
    this.#set('idle')
  }

  /** Frees the microphone for good, as when the component unmounts. */
  dispose(): void {
    this.#attempt++
    this.#release()
    this.#chunks = []
  }

  #receive({ samples, peak }: { samples: Float32Array; peak: number }): void {
    if (this.state !== 'recording') return
    this.#chunks.push(samples)
    this.#sampleCount += samples.length
    this.elapsedSeconds = this.#sampleCount / this.#sampleRate
    this.level = peak
    if (peak >= 0.99) this.lastClipAt = this.#env.now().getTime()

    if (this.elapsedSeconds >= this.maxSeconds) {
      this.stop()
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

  #unavailableReason(): string {
    if (!this.#env.isSecureContext || !this.#env.mediaDevices) {
      return 'Opnemen kan alleen via een beveiligde verbinding (https).'
    }
    return ''
  }

  #release(): void {
    for (const node of this.#nodes) {
      try {
        node.disconnect()
      } catch {
        // Already disconnected.
      }
    }
    this.#nodes = []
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
    createContext: () => new AudioContext({ latencyHint: 'interactive' }),
    createWorkletNode: (context, name) =>
      new AudioWorkletNode(context, name, { numberOfInputs: 1, numberOfOutputs: 1 }),
    workletUrl,
    now: () => new Date(),
  }
}

export function describeStartError(err: unknown): string {
  if (isNamed(err, 'NotAllowedError', 'SecurityError')) {
    return 'Geen toegang tot de microfoon. Sta de microfoon toe in je browser en probeer het opnieuw.'
  }
  if (isNamed(err, 'NotFoundError', 'OverconstrainedError')) {
    return 'Geen microfoon gevonden. Sluit een microfoon aan en probeer het opnieuw.'
  }
  if (isNamed(err, 'NotReadableError', 'AbortError')) {
    return 'De microfoon is in gebruik door een ander programma of kan niet worden gestart.'
  }
  if (err instanceof TypeError || isNamed(err, 'NotSupportedError')) {
    return 'Deze browser kan niet opnemen. Gebruik een recente versie van Chrome, Edge, Firefox of Safari.'
  }
  return 'Opnemen starten mislukt. Probeer het opnieuw.'
}

function isNamed(err: unknown, ...names: string[]): boolean {
  return (
    typeof err === 'object' && err !== null && names.includes((err as { name?: string }).name ?? '')
  )
}

function fileStamp(date: Date): string {
  const pad = (value: number) => value.toString().padStart(2, '0')
  return (
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}-` +
    `${pad(date.getHours())}${pad(date.getMinutes())}${pad(date.getSeconds())}`
  )
}
