<script lang="ts">
  import { onDestroy, onMount } from 'svelte'
  import { on } from 'svelte/events'
  import { Mic, Play, Square } from '#lib/components/icons.js'
  import { LevelMeter } from '#lib/components/ui/index.js'
  import { browserEnvironment, listMicrophones, Recorder, toDbfs } from '#lib/audio/recorder.js'
  import { CLIP_DB } from '#lib/audio/meter.js'
  import { SILENT_PEAK_DBFS } from '#lib/session/checks.js'
  import { tooLoudHint } from '#lib/utils/labels.js'
  import { DEVICE_KEY, writePref } from '#lib/utils/prefs.js'

  interface Props {
    deviceId: string
    countdown: boolean
    onstart: () => void
  }

  let { deviceId = $bindable(), countdown = $bindable(), onstart }: Props = $props()

  const TEST_SECONDS = 3

  let microphones = $state.raw<MediaDeviceInfo[]>([])
  let recording = $state(false)
  let busy = $state(false)
  let error = $state('')
  let meter = $state<LevelMeter | null>(null)
  let peakDb = $state(-60)
  let testUrl = $state<string | undefined>()
  let player = $state<HTMLAudioElement | null>(null)

  const env = browserEnvironment()
  const recorder = new Recorder(
    env,
    peak => {
      recording = recorder.state === 'recording'
      busy = recorder.busy
      error = recorder.error
      meter?.update(peak)
      peakDb = toDbfs(recorder.peakLevel)
      const file = recorder.take
      if (file && !testUrl) testUrl = URL.createObjectURL(file)
    },
    { maxSeconds: TEST_SECONDS }
  )

  async function refreshMicrophones(): Promise<void> {
    microphones = await listMicrophones(env)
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

  onMount(() => {
    void refreshMicrophones()
    return env.mediaDevices && on(env.mediaDevices, 'devicechange', refreshMicrophones)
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
      {#each microphones as microphone, index (microphone.deviceId)}
        <option value={microphone.deviceId}>{microphone.label || `Microfoon ${index + 1}`}</option>
      {/each}
    </select>
  </label>

  <div class="flex flex-col gap-2">
    <!-- A fresh meter once the test take is over, so it does not stand still at the last level. -->
    {#key busy}
      <LevelMeter bind:this={meter} />
    {/key}
    <div class="flex flex-wrap items-center gap-2">
      <button
        type="button"
        class="btn btn-outline text-white"
        onclick={test}
        disabled={busy}
      >
        {#if recording}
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
          {#if peakDb < SILENT_PEAK_DBFS}
            Bijna niets gehoord. Staat de juiste microfoon aan?
          {:else if peakDb >= CLIP_DB}
            {tooLoudHint}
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
      bind:checked={countdown}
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
