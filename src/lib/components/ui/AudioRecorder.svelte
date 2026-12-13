<script lang="ts">
  import { onDestroy, onMount, tick } from 'svelte'
  import { Check, Mic, RefreshCw, Square, Trash2 } from '#lib/components/icons.js'
  import workletUrl from '#lib/audio/recorder-worklet.js?url&no-inline'
  import {
    browserEnvironment,
    DEFAULT_MAX_SECONDS,
    listMicrophones,
    Recorder,
    toDbfs,
    type RecorderEnvironment,
    type RecorderState,
  } from '#lib/audio/recorder.js'
  import { formatDuration } from '#lib/utils/format.js'

  interface Props {
    /**
     * Receives the take as a WAV file. With `autoUse` it is called as soon as
     * the take stops; otherwise when the user hands it over, and a rejection
     * keeps the take for another try.
     */
    ontake: (file: File) => void | Promise<void>
    /** Called when the user throws a take away. */
    ondiscard?: (file: File) => void
    /** Reports whether the microphone is in use and whether sound would be lost. */
    onstatechange?: (status: { busy: boolean; pending: boolean }) => void
    /** Use a take as soon as it stops, for forms that save it later. */
    autoUse?: boolean
    disabled?: boolean
    /** Label of the button that hands the take over, without `autoUse`. */
    takeLabel?: string
    /** Lighter text and borders for the dark read mode. */
    dark?: boolean
    maxSeconds?: number
    /** Replaces the browser for tests. */
    environment?: RecorderEnvironment
  }

  let {
    ontake,
    ondiscard,
    onstatechange,
    autoUse = false,
    disabled = false,
    takeLabel = 'Opname gebruiken',
    dark = false,
    maxSeconds = DEFAULT_MAX_SECONDS,
    environment,
  }: Props = $props()

  const DEVICE_KEY = 'knabbel.recorder.deviceId'
  const CLIP_HOLD_MS = 1500
  const PEAK_HOLD_MS = 1500
  const DECAY_DB_PER_SECOND = 24

  let recorderState = $state<RecorderState>('idle')
  let error = $state('')
  let meterDb = $state(-60)
  let holdDb = $state(-60)
  let clipping = $state(false)
  let elapsed = $state(0)
  let limit = $state(0)
  let takeUrl = $state<string | undefined>()
  let takeSeconds = $state(0)
  let handingOver = $state(false)
  let pending = $state(false)
  let announcement = $state('')
  let microphones = $state<{ id: string; label: string }[]>([])
  let deviceId = $state(readDeviceId())
  let container = $state<HTMLDivElement | null>(null)
  let primary = $state<HTMLButtonElement | null>(null)
  let rerecordButton = $state<HTMLButtonElement | null>(null)

  let takeFile: File | null = null
  let lastMeterAt = 0
  let holdAt = 0

  // The browser is only touched once someone presses record.
  let recorder: Recorder | null = null

  function env(): RecorderEnvironment {
    return environment ?? browserEnvironment(workletUrl)
  }

  function getRecorder(): Recorder {
    recorder ??= new Recorder(env(), {
      maxSeconds,
      onchange: sync,
      ontake: autoUse ? take => void ontake(take.file) : undefined,
    })
    return recorder
  }

  function sync(): void {
    if (!recorder) return
    const previousState = recorderState
    const previousTake = takeUrl
    recorderState = recorder.state
    error = recorder.error
    elapsed = recorder.elapsedSeconds
    limit = recorder.effectiveMaxSeconds
    handingOver = recorder.handingOver
    clipping = recorder.lastClipAt > 0 && Date.now() - recorder.lastClipAt < CLIP_HOLD_MS
    updateMeter(recorder.busy ? recorder.level : 0)

    const file = recorder.take?.file
    if (file && file !== takeFile) {
      if (previousTake) URL.revokeObjectURL(previousTake)
      takeFile = file
      takeUrl = URL.createObjectURL(file)
      takeSeconds = recorder.take!.durationSeconds
    } else if (!file && previousTake) {
      URL.revokeObjectURL(previousTake)
      takeFile = null
      takeUrl = undefined
    }

    if (recorderState !== previousState) announce(previousState)

    pending = recorder.busy || (recorderState === 'recorded' && !autoUse)
    onstatechange?.({ busy: recorder.busy, pending })
  }

  function updateMeter(level: number): void {
    const now = performance.now()
    const db = toDbfs(level)
    const decayed = meterDb - (DECAY_DB_PER_SECOND * (now - lastMeterAt)) / 1000
    lastMeterAt = now
    meterDb = Math.max(db, decayed, -60)
    if (db >= holdDb || now - holdAt > PEAK_HOLD_MS) {
      holdDb = db
      holdAt = now
    }
  }

  function announce(previous: RecorderState): void {
    if (recorderState === 'recording') announcement = 'Opname gestart'
    else if (recorderState === 'recorded')
      announcement = `Opname gestopt, ${formatDuration(takeSeconds)} opgenomen`
    else if (recorderState === 'idle' && previous === 'recorded') announcement = 'Opname weggegooid'

    // A control that disappears takes the focus with it; move it to the control
    // that replaced it, unless the user is busy somewhere else on the page.
    void tick().then(() => {
      const active = document.activeElement
      if (active && active !== document.body && !container?.contains(active)) return
      const target = recorderState === 'recorded' && autoUse ? rerecordButton : primary
      target?.focus()
    })
  }

  function record(): void {
    const active = getRecorder()
    // Started synchronously from the click: Safari only lets audio start there.
    void active.start(deviceId || undefined).then(refreshMicrophones)
  }

  function stop(): void {
    void recorder?.stop()
  }

  function discard(): void {
    const file = recorder?.take?.file
    recorder?.discard()
    if (file) ondiscard?.(file)
  }

  function handOver(): void {
    void recorder?.handOver(ontake)
  }

  async function refreshMicrophones(): Promise<void> {
    microphones = await listMicrophones(env().mediaDevices)
  }

  function chooseDevice(id: string): void {
    deviceId = id
    try {
      localStorage.setItem(DEVICE_KEY, id)
    } catch {
      // Private windows and blocked storage simply forget the choice.
    }
  }

  function readDeviceId(): string {
    try {
      return globalThis.localStorage?.getItem(DEVICE_KEY) ?? ''
    } catch {
      return ''
    }
  }

  onMount(() => {
    void refreshMicrophones()
    const mediaDevices = env().mediaDevices as MediaDevices | undefined
    const onDeviceChange = () => void refreshMicrophones()
    mediaDevices?.addEventListener?.('devicechange', onDeviceChange)
    return () => mediaDevices?.removeEventListener?.('devicechange', onDeviceChange)
  })

  // Leaving the page while recording, or with a take not handed over, asks first.
  $effect(() => {
    if (!pending) return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  })

  onDestroy(() => {
    recorder?.dispose()
    if (takeUrl) URL.revokeObjectURL(takeUrl)
  })

  const muted = $derived(dark ? 'text-white/60' : 'text-base-content/60')
  const remaining = $derived(Math.max(0, (limit || maxSeconds) - elapsed))
  const busy = $derived(
    recorderState === 'starting' || recorderState === 'recording' || recorderState === 'stopping'
  )
  const meterPercent = (db: number) => ((db + 60) / 60) * 100
</script>

<div
  bind:this={container}
  class={['flex flex-col gap-3', dark && 'text-white']}
  data-recorder
>
  <p
    class="sr-only"
    aria-live="polite"
  >
    {announcement}
  </p>

  {#if recorderState === 'recording' || recorderState === 'stopping'}
    <div class="flex flex-wrap items-center gap-3">
      <button
        bind:this={primary}
        type="button"
        class="btn btn-error"
        onclick={stop}
        disabled={recorderState === 'stopping'}
      >
        {#if recorderState === 'stopping'}
          <span class="loading loading-sm loading-spinner"></span>
        {:else}
          <Square
            aria-hidden="true"
            class="h-4 w-4 fill-current"
          />
        {/if}
        Stoppen
      </button>
      <span class="font-mono tabular-nums">
        <span class="mr-1 inline-block size-2 animate-pulse rounded-full bg-error"></span>
        {formatDuration(elapsed)}
      </span>
      <span class={['text-sm', muted]}>nog {formatDuration(remaining)}</span>
    </div>
    <div
      class={[
        'relative h-2 w-full overflow-hidden rounded-full',
        dark ? 'bg-white/10' : 'bg-base-300',
      ]}
      role="meter"
      aria-label="Opnameniveau in dBFS"
      aria-valuemin={-60}
      aria-valuemax={0}
      aria-valuenow={Math.round(meterDb)}
    >
      <div
        class={['h-full', clipping ? 'bg-error' : meterDb > -6 ? 'bg-warning' : 'bg-success']}
        style="width: {meterPercent(meterDb)}%"
      ></div>
      <div
        class="absolute top-0 h-full w-0.5 bg-current opacity-70"
        style="left: {meterPercent(holdDb)}%"
      ></div>
    </div>
    <div class={['flex justify-between text-xs tabular-nums', muted]}>
      <span>-60 dB</span>
      <span>-20</span>
      <span>-6</span>
      <span>0</span>
    </div>
    {#if clipping}
      <p
        class="text-sm text-error"
        role="status"
      >
        Te hard: ga iets verder van de microfoon af.
      </p>
    {/if}
  {:else if recorderState === 'recorded' && takeUrl}
    <audio
      controls
      src={takeUrl}
      class="w-full"
      aria-label="Opname terugluisteren"
    >
      Je browser ondersteunt geen audio weergave.
    </audio>
    <p class={['text-sm', muted]}>
      Opname van {formatDuration(takeSeconds)}{autoUse ? ', wordt bij opslaan geüpload.' : ''}
    </p>
    <div class="flex flex-wrap gap-2">
      {#if !autoUse}
        <button
          bind:this={primary}
          type="button"
          class="btn btn-primary"
          onclick={handOver}
          disabled={disabled || handingOver}
        >
          {#if handingOver}
            <span class="loading loading-sm loading-spinner"></span>
          {:else}
            <Check
              aria-hidden="true"
              class="h-4 w-4"
            />
          {/if}
          {takeLabel}
        </button>
      {/if}
      <button
        bind:this={rerecordButton}
        type="button"
        class={['btn', dark ? 'btn-ghost text-white' : 'btn-outline']}
        onclick={record}
        disabled={disabled || handingOver}
      >
        <RefreshCw
          aria-hidden="true"
          class="h-4 w-4"
        />
        Opnieuw opnemen
      </button>
      <button
        type="button"
        class={['btn btn-ghost', dark && 'text-white']}
        onclick={discard}
        disabled={handingOver}
      >
        <Trash2
          aria-hidden="true"
          class="h-4 w-4"
        />
        Weggooien
      </button>
    </div>
  {:else}
    <div class="flex flex-wrap items-center gap-2">
      <button
        bind:this={primary}
        type="button"
        class={['btn', dark ? 'btn-error' : 'btn-outline']}
        onclick={record}
        disabled={disabled || recorderState === 'starting'}
      >
        {#if recorderState === 'starting'}
          <span class="loading loading-sm loading-spinner"></span>
          Microfoon starten…
        {:else}
          <Mic
            aria-hidden="true"
            class="h-4 w-4"
          />
          Opnemen
        {/if}
      </button>
    </div>
    {#if recorderState === 'error'}
      <p
        class="text-sm text-error"
        role="alert"
      >
        {error}
      </p>
    {/if}
  {/if}

  {#if microphones.length > 1}
    <label class={['flex items-center gap-2 text-sm', muted]}>
      Microfoon
      <select
        class={['select w-auto max-w-xs select-sm', dark && 'bg-black text-white']}
        value={deviceId}
        onchange={e => chooseDevice(e.currentTarget.value)}
        disabled={disabled || busy}
      >
        <option value="">Standaardmicrofoon</option>
        {#each microphones as microphone (microphone.id)}
          <option value={microphone.id}>{microphone.label}</option>
        {/each}
      </select>
    </label>
  {/if}
</div>
