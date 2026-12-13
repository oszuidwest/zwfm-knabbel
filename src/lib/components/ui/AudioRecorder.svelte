<script lang="ts">
  import { onDestroy } from 'svelte'
  import { Check, Mic, RefreshCw, Square, Trash2 } from '#lib/components/icons.js'
  import workletUrl from '#lib/audio/recorder-worklet.js?url&no-inline'
  import {
    browserEnvironment,
    DEFAULT_MAX_SECONDS,
    listMicrophones,
    Recorder,
    type RecorderEnvironment,
    type RecorderState,
  } from '#lib/audio/recorder.js'
  import { formatDuration } from '#lib/utils/format.js'

  interface Props {
    /** Called with the take as a WAV file; a rejection keeps the take for another try. */
    ontake: (file: File) => void | Promise<void>
    /** Reports whether there is sound that has not been handed over yet. */
    onpendingchange?: (pending: boolean) => void
    disabled?: boolean
    /** Label of the button that hands the take over. */
    takeLabel?: string
    /** Lighter text and borders for the dark read mode. */
    dark?: boolean
    maxSeconds?: number
    /** Replaces the browser for tests. */
    environment?: RecorderEnvironment
  }

  let {
    ontake,
    onpendingchange,
    disabled = false,
    takeLabel = 'Opname gebruiken',
    dark = false,
    maxSeconds,
    environment,
  }: Props = $props()

  const DEVICE_KEY = 'knabbel.recorder.deviceId'
  const CLIP_HOLD_MS = 1500

  let recorderState = $state<RecorderState>('idle')
  let error = $state('')
  let level = $state(0)
  let clipping = $state(false)
  let elapsed = $state(0)
  let takeUrl = $state<string | undefined>()
  let takeSeconds = $state(0)
  let handingOver = $state(false)
  let microphones = $state<{ id: string; label: string }[]>([])
  let deviceId = $state(readDeviceId())

  // The browser is only touched once someone presses record.
  let recorder: Recorder | null = null

  function getRecorder(): Recorder {
    recorder ??= new Recorder(environment ?? browserEnvironment(workletUrl), {
      maxSeconds,
      onchange: sync,
    })
    return recorder
  }

  function sync(): void {
    if (!recorder) return
    const previousTake = takeUrl
    recorderState = recorder.state
    error = recorder.error
    level = recorder.level
    elapsed = recorder.elapsedSeconds
    clipping = recorder.lastClipAt > 0 && Date.now() - recorder.lastClipAt < CLIP_HOLD_MS

    const file = recorder.take?.file
    if (file && !previousTake) {
      takeUrl = URL.createObjectURL(file)
      takeSeconds = recorder.take!.durationSeconds
    } else if (!file && previousTake) {
      URL.revokeObjectURL(previousTake)
      takeUrl = undefined
    }
    onpendingchange?.(recorder.hasUnsavedSound)
  }

  async function record(): Promise<void> {
    const active = getRecorder()
    if (active.take) active.discard()
    await active.start(deviceId || undefined)
    if (active.state === 'recording') {
      microphones = await listMicrophones(
        (environment ?? browserEnvironment(workletUrl)).mediaDevices
      )
    }
  }

  function stop(): void {
    recorder?.stop()
  }

  function discard(): void {
    recorder?.discard()
  }

  async function handOver(): Promise<void> {
    const file = recorder?.take?.file
    if (!file || handingOver) return
    handingOver = true
    try {
      await ontake(file)
      recorder?.discard()
    } catch {
      // The caller reports the failure; the take stays for another try.
    } finally {
      handingOver = false
    }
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

  onDestroy(() => {
    recorder?.dispose()
    if (takeUrl) URL.revokeObjectURL(takeUrl)
  })

  const muted = $derived(dark ? 'text-white/60' : 'text-base-content/60')
  const remaining = $derived(Math.max(0, (maxSeconds ?? DEFAULT_MAX_SECONDS) - elapsed))
</script>

<div
  class={['flex flex-col gap-3', dark && 'text-white']}
  data-recorder
>
  {#if recorderState === 'recording'}
    <div class="flex flex-wrap items-center gap-3">
      <button
        type="button"
        class="btn btn-error"
        onclick={stop}
      >
        <Square
          aria-hidden="true"
          class="h-4 w-4 fill-current"
        />
        Stoppen
      </button>
      <span
        class="font-mono tabular-nums"
        aria-live="off"
      >
        <span class="mr-1 inline-block size-2 animate-pulse rounded-full bg-error"></span>
        {formatDuration(elapsed)}
      </span>
      <span class={['text-sm', muted]}>nog {formatDuration(remaining)}</span>
    </div>
    <div
      class={['h-2 w-full overflow-hidden rounded-full', dark ? 'bg-white/10' : 'bg-base-300']}
      role="meter"
      aria-label="Opnameniveau"
      aria-valuemin="0"
      aria-valuemax="100"
      aria-valuenow={Math.round(level * 100)}
    >
      <div
        class={['h-full transition-[width] duration-75', clipping ? 'bg-error' : 'bg-success']}
        style="width: {Math.min(100, level * 100)}%"
      ></div>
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
    <p class={['text-sm', muted]}>Opname van {formatDuration(takeSeconds)}</p>
    <div class="flex flex-wrap gap-2">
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
        {takeLabel}
      </button>
      <button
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
        Verwerpen
      </button>
    </div>
  {:else}
    <div class="flex flex-wrap items-center gap-2">
      <button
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
      {#if microphones.length > 1}
        <label
          class="sr-only"
          for="recorder-device"
        >
          Microfoon
        </label>
        <select
          id="recorder-device"
          class={['select w-auto max-w-xs select-sm', dark && 'bg-black text-white']}
          value={deviceId}
          onchange={e => chooseDevice(e.currentTarget.value)}
          {disabled}
        >
          <option value="">Standaardmicrofoon</option>
          {#each microphones as microphone (microphone.id)}
            <option value={microphone.id}>{microphone.label}</option>
          {/each}
        </select>
      {/if}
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
