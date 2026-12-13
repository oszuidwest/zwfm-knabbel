<script lang="ts">
  import { onDestroy, onMount } from 'svelte'
  import { Mic, Play, Square } from '#lib/components/icons.js'
  import { LevelMeter } from '#lib/components/ui/index.js'
  import { browserEnvironment, Recorder, toDbfs, type RecorderState } from '#lib/audio/recorder.js'
  import { COUNTDOWN_KEY, DEVICE_KEY, writePref } from '#lib/session/prefs.js'

  interface Props {
    deviceId: string
    countdown: boolean
    onstart: () => void
  }

  let { deviceId = $bindable(), countdown = $bindable(), onstart }: Props = $props()

  const TEST_SECONDS = 3

  let microphones = $state<{ id: string; label: string }[]>([])
  let recorderState = $state<RecorderState>('idle')
  let error = $state('')
  let level = $state(0)
  let peakDb = $state(-60)
  let testUrl = $state<string | undefined>()
  let player = $state<HTMLAudioElement | null>(null)

  const env = browserEnvironment()
  const recorder = new Recorder(
    env,
    () => {
      recorderState = recorder.state
      error = recorder.error
      level = recorder.busy ? recorder.level : 0
      peakDb = toDbfs(recorder.peakLevel)
      const file = recorder.take
      if (file && !testUrl) testUrl = URL.createObjectURL(file)
    },
    { maxSeconds: TEST_SECONDS }
  )

  const busy = $derived(
    recorderState === 'starting' || recorderState === 'recording' || recorderState === 'stopping'
  )

  async function refreshMicrophones(): Promise<void> {
    if (!env.mediaDevices) return
    try {
      const devices = await env.mediaDevices.enumerateDevices()
      microphones = devices
        .filter(device => device.kind === 'audioinput' && device.deviceId)
        .map((device, index) => ({
          id: device.deviceId,
          label: device.label || `Microfoon ${index + 1}`,
        }))
    } catch {
      microphones = []
    }
  }

  function test(): void {
    if (testUrl) URL.revokeObjectURL(testUrl)
    testUrl = undefined
    void recorder.start(deviceId || undefined).then(refreshMicrophones)
  }

  function chooseDevice(id: string): void {
    deviceId = id
    writePref(DEVICE_KEY, id)
  }

  function toggleCountdown(on: boolean): void {
    countdown = on
    writePref(COUNTDOWN_KEY, on ? '1' : '')
  }

  onMount(() => {
    void refreshMicrophones()
    const onDeviceChange = () => void refreshMicrophones()
    navigator.mediaDevices?.addEventListener?.('devicechange', onDeviceChange)
    return () => navigator.mediaDevices?.removeEventListener?.('devicechange', onDeviceChange)
  })

  onDestroy(() => {
    recorder.dispose()
    if (testUrl) URL.revokeObjectURL(testUrl)
  })
</script>

<div class="mx-auto flex w-full max-w-xl flex-col gap-6">
  <div>
    <h2 class="text-2xl font-semibold">Microfoon controleren</h2>
    <p class="text-white/70">
      Kies je microfoon en spreek een paar woorden in. Dit hoeft maar één keer per sessie.
    </p>
  </div>

  <label class="flex flex-col gap-1">
    <span class="text-sm text-white/70">Microfoon</span>
    <select
      class="select w-full bg-black text-white"
      value={deviceId}
      onchange={e => chooseDevice(e.currentTarget.value)}
      disabled={busy}
    >
      <option value="">Standaardmicrofoon</option>
      {#each microphones as microphone (microphone.id)}
        <option value={microphone.id}>{microphone.label}</option>
      {/each}
    </select>
  </label>

  <div class="flex flex-col gap-2">
    <LevelMeter {level} />
    <div class="flex flex-wrap items-center gap-2">
      <button
        type="button"
        class="btn btn-outline text-white"
        onclick={test}
        disabled={busy}
      >
        {#if recorderState === 'recording'}
          <Square
            aria-hidden="true"
            class="h-4 w-4 fill-current"
          />
          Bezig…
        {:else}
          <Mic
            aria-hidden="true"
            class="h-4 w-4"
          />
          Test-opname ({TEST_SECONDS} s)
        {/if}
      </button>
      {#if testUrl}
        <button
          type="button"
          class="btn btn-ghost text-white"
          onclick={() => player?.play()}
        >
          <Play
            aria-hidden="true"
            class="h-4 w-4"
          />
          Terugluisteren
        </button>
        <audio
          bind:this={player}
          src={testUrl}
          class="hidden"
        ></audio>
        <span
          class="text-sm text-white/70"
          role="status"
        >
          {#if peakDb < -40}
            Bijna niets gehoord. Staat de juiste microfoon aan?
          {:else if peakDb > -1}
            Te hard: ga iets verder van de microfoon af.
          {:else}
            Niveau ziet er goed uit.
          {/if}
        </span>
      {/if}
    </div>
    {#if error}
      <p
        class="text-sm text-error"
        role="alert"
      >
        {error}
      </p>
    {/if}
  </div>

  <label class="flex items-center gap-3">
    <input
      type="checkbox"
      class="toggle"
      checked={countdown}
      onchange={e => toggleCountdown(e.currentTarget.checked)}
    />
    <span>Aftellen (3-2-1) voor elke opname</span>
  </label>

  <button
    type="button"
    class="btn btn-primary"
    onclick={onstart}
    disabled={busy}
  >
    Begin met inspreken
  </button>
</div>
