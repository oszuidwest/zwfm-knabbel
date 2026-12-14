<script lang="ts">
  import { onDestroy, onMount, tick, type Snippet } from 'svelte'
  import { beforeNavigate } from '$app/navigation'
  import { Check, Mic, RefreshCw, Settings2, Square, Trash2 } from '#lib/components/icons.js'
  import { browserEnvironment, Recorder, toDbfs, type RecorderState } from '#lib/audio/recorder.js'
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
    /** Leaving now would lose a recording or a take still awaiting handover. */
    pending?: boolean
    /** Use a take as soon as it stops, for forms that save it later. */
    autoUse?: boolean
    disabled?: boolean
    /** Shown after the record controls, such as an upload link. */
    children?: Snippet
  }

  let {
    ontake,
    ondiscard,
    pending = $bindable(false),
    autoUse = false,
    disabled = false,
    children,
  }: Props = $props()

  const DEVICE_KEY = 'knabbel.recorder.deviceId'
  const CLIP_HOLD_MS = 1500
  // IEC 60268-10 Type I fallback: 20 dB in 1.7 s.
  const DECAY_DB_PER_SECOND = 20 / 1.7
  // Hold the bar a moment: a voice moves a bare peak meter on every syllable.
  const BAR_HOLD_MS = 500
  const PEAK_HOLD_MS = 1500
  const READOUT_MS = 500
  const COUNTDOWN_SECONDS = 5
  const METER_SCALE = [-60, -48, -24, -12, -6, 0]

  let recorderState = $state<RecorderState>('idle')
  let error = $state('')
  let meterDb = $state(-60)
  let peakDb = $state(-60)
  let readoutDb = $state(-60)
  let clipping = $state(false)
  let elapsed = $state(0)
  let countdown = $state(0)
  let remaining = $state(0)
  let takeUrl = $state<string | undefined>()
  let handingOver = $state(false)
  let announcement = $state('')
  let microphones = $state.raw<MediaDeviceInfo[]>([])
  let deviceId = $state(readDeviceId())
  let container = $state<HTMLDivElement | null>(null)

  let lastMeterAt = 0
  let barHoldAt = 0
  let peakAt = 0
  let readoutMax = -60
  let readoutAt = 0

  const env = browserEnvironment()
  const recorder = new Recorder(env, sync)

  function sync(): void {
    const previousState = recorderState
    recorderState = recorder.state
    error = recorder.error
    elapsed = recorder.elapsedSeconds
    countdown = recorder.countdownSeconds
    remaining = Math.max(0, recorder.effectiveMaxSeconds - elapsed)
    const busy = recorder.busy
    clipping = recorder.lastClipAt > 0 && Date.now() - recorder.lastClipAt < CLIP_HOLD_MS
    updateMeter(busy ? recorder.level : 0)

    if (recorderState === previousState) return
    readoutMax = -60
    readoutAt = 0
    if (takeUrl) URL.revokeObjectURL(takeUrl)
    const file = recorder.take
    takeUrl = file ? URL.createObjectURL(file) : undefined
    if (autoUse && file) void ontake(file)
    announce(previousState)

    pending = busy || (recorderState === 'recorded' && !autoUse)
  }

  // Instant attack, then hold and fall; the number is the loudest peak per readout window.
  function updateMeter(level: number): void {
    const now = performance.now()
    const fallback = (DECAY_DB_PER_SECOND * (now - lastMeterAt)) / 1000
    lastMeterAt = now
    const db = toDbfs(level)
    const barDecay = now - barHoldAt > BAR_HOLD_MS ? fallback : 0
    meterDb = Math.max(db, meterDb - barDecay)
    if (meterDb === db) barHoldAt = now
    readoutMax = Math.max(readoutMax, db)
    if (now - readoutAt >= READOUT_MS) {
      readoutDb = readoutMax
      readoutMax = -60
      readoutAt = now
    }
    if (db >= peakDb) {
      peakDb = db
      peakAt = now
    } else if (now - peakAt > PEAK_HOLD_MS) {
      peakDb = Math.max(meterDb, peakDb - 2 * fallback)
    }
  }

  function announce(previous: RecorderState): void {
    if (recorderState === 'countdown') announcement = `Opname start over ${countdown} seconden`
    else if (recorderState === 'recording') announcement = 'Opname gestart'
    else if (recorderState === 'recorded')
      announcement = `Opname gestopt, ${formatDuration(elapsed)} opgenomen`
    else if (recorderState === 'idle')
      announcement = previous === 'countdown' ? 'Opname afgebroken' : 'Opname weggegooid'

    // A control that disappears takes the focus with it; move it to the control
    // that replaced it, unless the user is busy somewhere else on the page.
    void tick().then(() => {
      const active = document.activeElement
      if (active && active !== document.body && !container?.contains(active)) return
      container?.querySelector('button')?.focus()
    })
  }

  function record(event: MouseEvent): void {
    // Safari does not focus a clicked button; the focus handoff below needs it there.
    ;(event.currentTarget as HTMLButtonElement).focus()
    // A retake throws the previous take away, also when it is called off.
    if (recorder.take) ondiscard?.(recorder.take)
    // Started synchronously from the click: Safari only lets audio start there.
    void recorder.start(deviceId, COUNTDOWN_SECONDS).then(refreshMicrophones)
  }

  function discard(): void {
    const file = recorder.take
    recorder.discard()
    if (file) ondiscard?.(file)
  }

  // The take is forgotten once it was handed over, and kept when that failed.
  async function handOver(): Promise<void> {
    if (!recorder.take) return
    handingOver = true
    try {
      await ontake(recorder.take)
      recorder.discard()
    } catch {
      // Kept for another try.
    } finally {
      handingOver = false
    }
  }

  async function refreshMicrophones(): Promise<void> {
    if (!env.mediaDevices) return
    try {
      const devices = await env.mediaDevices.enumerateDevices()
      microphones = devices.filter(device => device.kind === 'audioinput' && device.deviceId)
    } catch {
      microphones = []
    }
  }

  function chooseDevice(select: HTMLSelectElement): void {
    deviceId = select.value
    select.closest('details')?.removeAttribute('open')
    try {
      localStorage.setItem(DEVICE_KEY, deviceId)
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
    env.mediaDevices?.addEventListener('devicechange', refreshMicrophones)
    return () => env.mediaDevices?.removeEventListener('devicechange', refreshMicrophones)
  })

  // Leaving the page while recording, or with a take not handed over, asks first;
  // cancelling an unload ('leave') makes the browser ask.
  beforeNavigate(navigation => {
    if (!pending) return
    if (
      navigation.type === 'leave' ||
      !confirm('De opname is nog niet opgeslagen. Pagina verlaten?')
    ) {
      navigation.cancel()
    }
  })

  onDestroy(() => {
    recorder.dispose()
    if (takeUrl) URL.revokeObjectURL(takeUrl)
    pending = false
  })

  const meterPercent = (db: number) => ((db + 60) / 60) * 100
</script>

<!-- The microphone choice is rarely changed, so it sits behind a gear. -->
{#snippet tools()}
  {#if env.mediaDevices}
    <details
      class="dropdown dropdown-top"
      ontoggle={async e => {
        if (!e.currentTarget.open || microphones.length) return
        // Browsers only list the microphones once the site may use one.
        const stream = await env.mediaDevices?.getUserMedia({ audio: true }).catch(() => null)
        stream?.getTracks().forEach(track => track.stop())
        await refreshMicrophones()
      }}
    >
      <summary
        class="btn btn-square btn-ghost"
        aria-label="Microfoon kiezen"
        title="Microfoon"
      >
        <Settings2
          aria-hidden="true"
          class="h-4 w-4"
        />
      </summary>
      <label
        class="dropdown-content z-10 mb-1 flex w-64 flex-col gap-2 rounded-box bg-base-100 p-3 text-sm font-medium shadow"
      >
        Microfoon
        <select
          class="select w-full"
          value={deviceId}
          onchange={e => chooseDevice(e.currentTarget)}
          disabled={recorderState === 'starting'}
        >
          <option value="">Standaardmicrofoon</option>
          {#each microphones as microphone, index (microphone.deviceId)}
            <option value={microphone.deviceId}>
              {microphone.label || `Microfoon ${index + 1}`}
            </option>
          {/each}
        </select>
      </label>
    </details>
    {#if children}
      <span
        class="text-base-content/30"
        aria-hidden="true"
      >
        |
      </span>
    {/if}
  {/if}
  {@render children?.()}
{/snippet}

<div
  bind:this={container}
  class="flex flex-col gap-3"
>
  <p
    class="sr-only"
    aria-live="polite"
  >
    {announcement}
  </p>

  {#if recorderState === 'countdown' || recorderState === 'recording' || recorderState === 'stopping'}
    <div class="flex flex-wrap items-center gap-3">
      <button
        type="button"
        class="btn btn-error"
        onclick={() => recorder.stop()}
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
        {recorderState === 'countdown' ? 'Afbreken' : 'Stoppen'}
      </button>
      {#if recorderState === 'countdown'}
        <span class="font-mono text-2xl font-bold tabular-nums">{countdown}</span>
        <span class="text-sm text-base-content/60">De opname start zo</span>
      {:else}
        <span class="font-mono tabular-nums">
          <span class="mr-1 inline-block size-2 animate-pulse rounded-full bg-error"></span>
          {formatDuration(elapsed)}
        </span>
        <span class="text-sm text-base-content/60">nog {formatDuration(remaining)}</span>
      {/if}
    </div>
    <!-- Grey during the countdown: the level can be checked, but nothing is recorded yet. -->
    <div
      class={[
        'flex items-center gap-3 transition-[filter,opacity] duration-300',
        recorderState === 'countdown' && 'opacity-40 grayscale',
      ]}
    >
      <div class="flex-1">
        <div
          class="relative h-4 overflow-hidden rounded-sm bg-[linear-gradient(to_right,var(--color-success)_80%,var(--color-warning)_80%_90%,var(--color-error)_90%)]"
          role="meter"
          aria-label="Opnameniveau in dBFS"
          aria-valuemin={-60}
          aria-valuemax={0}
          aria-valuenow={Math.round(meterDb)}
        >
          <div
            class="absolute inset-0 bg-base-300 transition-transform duration-75 ease-linear"
            style="translate: {meterPercent(meterDb)}%"
          ></div>
          {#if peakDb > -59}
            <div
              class={[
                'absolute inset-y-0 w-0.75 -translate-x-full transition-[left] duration-75 ease-linear',
                clipping ? 'bg-error' : 'bg-base-content',
              ]}
              style="left: {meterPercent(peakDb)}%"
            ></div>
          {/if}
        </div>
        <div class="relative mt-1 h-4 text-xs text-base-content/60 tabular-nums">
          {#each METER_SCALE as db (db)}
            <span
              class="absolute -translate-x-1/2 first:translate-x-0 last:-translate-x-full"
              style="left: {meterPercent(db)}%"
            >
              {db}
            </span>
          {/each}
        </div>
      </div>
      <span class="w-16 self-start text-right text-sm tabular-nums">{readoutDb.toFixed(1)} dB</span>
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
    <p class="text-sm text-base-content/60">
      Opname van {formatDuration(elapsed)}
    </p>
    <div class="flex flex-wrap items-center gap-2">
      {#if !autoUse}
        <button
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
          Opslaan bij dit bericht
        </button>
      {/if}
      <button
        type="button"
        class="btn btn-outline"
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
        class="btn btn-ghost"
        onclick={discard}
        disabled={handingOver}
      >
        <Trash2
          aria-hidden="true"
          class="h-4 w-4"
        />
        Weggooien
      </button>
      {@render tools()}
    </div>
  {:else}
    <div class="flex flex-wrap items-center gap-2">
      <button
        type="button"
        class="btn btn-error"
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
      {@render tools()}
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
</div>
