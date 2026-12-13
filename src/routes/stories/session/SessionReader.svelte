<script lang="ts">
  import { onDestroy, tick } from 'svelte'
  import {
    ArrowLeft,
    ArrowRight,
    Check,
    Mic,
    Pencil,
    Play,
    RefreshCw,
    Square,
    X,
  } from '#lib/components/icons.js'
  import { LevelMeter, Modal } from '#lib/components/ui/index.js'
  import { browserEnvironment, Recorder, type RecorderState } from '#lib/audio/recorder.js'
  import { putStoriesId } from '#lib/api/generated/sdk.gen.js'
  import { getUploadFailure } from '#lib/api/client.js'
  import { toast } from '#lib/stores/toast.js'
  import { takeWarnings } from '#lib/session/checks.js'
  import { fitFontSize } from '#lib/session/fit.js'
  import { sessionAction, type SessionAction } from '#lib/session/keys.js'
  import { COUNTDOWN_KEY, writePref } from '#lib/session/prefs.js'
  import { saveStoryText } from '#lib/session/story-edit.js'
  import type { UploadItem, UploadQueue } from '#lib/session/uploads.js'
  import { formatDuration } from '#lib/utils/format.js'
  import { estimateReadingSeconds } from '#lib/utils/reading.js'
  import type { Story } from '#lib/types/index.js'

  interface Props {
    stories: Story[]
    uploads: UploadQueue
    /** Upload state per story id, kept current by the page. */
    uploadStatus: Map<number, UploadItem['status']>
    canActivate: boolean
    deviceId: string
    countdown: boolean
    /** Called when the session ends; uploads carry on in the background. */
    onfinish: () => void
  }

  let {
    stories = $bindable(),
    uploads,
    uploadStatus,
    canActivate,
    deviceId,
    countdown = $bindable(),
    onfinish,
  }: Props = $props()

  const MIN_FONT = 20
  const MAX_FONT = 80
  const COUNTDOWN_SECONDS = 3

  let index = $state(0)
  let recorderState = $state<RecorderState>('idle')
  let error = $state('')
  let level = $state(0)
  let clipping = $state(false)
  let elapsed = $state(0)
  let takeUrl = $state<string | undefined>()
  let takeSeconds = $state(0)
  let warnings = $state<string[]>([])
  let countdownLeft = $state(0)
  let editing = $state(false)
  let editText = $state('')
  let savingText = $state(false)
  let fontSize = $state(MAX_FONT)
  let fits = $state(true)
  let textBox = $state<HTMLDivElement | null>(null)
  let measureBox = $state<HTMLDivElement | null>(null)
  let player = $state<HTMLAudioElement | null>(null)
  let root = $state<HTMLDivElement | null>(null)

  const story = $derived(stories[index])
  const estimate = $derived(estimateReadingSeconds(story?.text))
  const live = $derived(recorderState === 'recording')
  const busy = $derived(
    recorderState === 'starting' ||
      recorderState === 'countdown' ||
      recorderState === 'recording' ||
      recorderState === 'stopping'
  )
  const storyUpload = $derived(story ? uploadStatus.get(story.id) : undefined)

  const recorder = new Recorder(browserEnvironment(), sync)

  function sync(): void {
    recorderState = recorder.state
    error = recorder.error
    elapsed = recorder.elapsedSeconds
    countdownLeft = recorder.state === 'countdown' ? recorder.countdownSeconds : 0
    level = recorder.busy ? recorder.level : 0
    clipping = recorder.lastClipAt > 0 && Date.now() - recorder.lastClipAt < 1500
    const file = recorder.take
    if (file && !takeUrl) {
      takeUrl = URL.createObjectURL(file)
      takeSeconds = recorder.elapsedSeconds
      warnings = takeWarnings({
        durationSeconds: takeSeconds,
        peakLevel: recorder.peakLevel,
        estimatedSeconds: estimate,
      })
    } else if (!file && takeUrl) {
      URL.revokeObjectURL(takeUrl)
      takeUrl = undefined
      warnings = []
    }
  }

  function startTake(): void {
    if (busy || !story) return
    if (recorder.take) recorder.discard()
    // Started straight from the key press or click: Safari only lets audio start there.
    void recorder.start(deviceId || undefined, countdown ? COUNTDOWN_SECONDS : 0)
  }

  async function stopTake(): Promise<void> {
    await recorder.stop()
  }

  function toggleRecording(): void {
    // Stopping during the countdown calls the take off.
    if (recorderState === 'countdown' || recorderState === 'recording') void stopTake()
    else startTake()
  }

  function retake(): void {
    if (busy) return
    startTake()
  }

  async function save(activate: boolean): Promise<void> {
    if (recorderState === 'starting' || recorderState === 'stopping') return
    if (recorderState === 'countdown' || recorderState === 'recording') await stopTake()
    const take = recorder.take
    if (!take || !story) {
      goTo(index + 1)
      return
    }
    if (warnings.length > 0 && !confirm(`${warnings.join('\n')}\n\nToch opslaan?`)) return

    try {
      await uploads.add({
        storyId: story.id,
        storyTitle: story.title,
        activate: activate && canActivate,
        file: take,
        fileName: take.name,
      })
    } catch {
      toast.error('Opname kon niet worden bewaard. Probeer het opnieuw.')
      return
    }
    recorder.discard()
    goTo(index + 1)
  }

  function previous(): void {
    if (index === 0 || busy) return
    if (recorder.take && !confirm('De opname van dit bericht is nog niet opgeslagen. Weggooien?'))
      return
    recorder.discard()
    goTo(index - 1)
  }

  function goTo(next: number): void {
    if (next >= stories.length) {
      finish(false)
      return
    }
    index = Math.max(0, next)
  }

  function play(): void {
    if (player) {
      player.currentTime = 0
      void player.play()
    }
  }

  function finish(ask: boolean): void {
    const unsaved = busy || !!recorder.take
    if (
      ask &&
      unsaved &&
      !confirm('De huidige opname is nog niet opgeslagen. Sessie toch stoppen?')
    ) {
      return
    }
    recorder.dispose()
    onfinish()
  }

  function toggleCountdown(): void {
    countdown = !countdown
    writePref(COUNTDOWN_KEY, countdown ? '1' : '')
  }

  function openEditor(): void {
    if (busy || !story) return
    editText = story.text
    editing = true
  }

  // Back on the reader, so Space scrolls and no button stays focused.
  function closeEditor(): void {
    editing = false
    void tick().then(() => root?.focus())
  }

  async function saveText(): Promise<void> {
    if (!story) return
    savingText = true
    try {
      const text = await saveStoryText(story.id, editText, (id, body) =>
        putStoriesId({ path: { id }, body })
      )
      stories[index] = { ...story, text }
      closeEditor()
      toast.success('Tekst opgeslagen')
    } catch (err) {
      const message =
        err instanceof Error && !('status' in err) ? err.message : getUploadFailure(err)
      // No message: the API client already showed the problem.
      if (message) toast.error(message)
    } finally {
      savingText = false
    }
  }

  const handlers: Record<SessionAction, () => void> = {
    record: toggleRecording,
    retake,
    next: () => void save(false),
    previous,
    stop: () => finish(true),
    play,
  }

  function handleKeydown(event: KeyboardEvent): void {
    if (editing) return
    const action = sessionAction(event)
    if (!action) return
    event.preventDefault()
    handlers[action]()
  }

  // The whole text should fit without scrolling; only when it does not fit at
  // the smallest size does the reader scroll, with Space as before.
  function fit(): void {
    if (!textBox || !measureBox) return
    const available = textBox.clientHeight
    measureBox.style.width = `${textBox.clientWidth}px`
    const result = fitFontSize(
      size => {
        measureBox!.style.fontSize = `${size}px`
        return measureBox!.scrollHeight
      },
      available,
      MIN_FONT,
      MAX_FONT
    )
    fontSize = result.size
    fits = result.fits
  }

  $effect(() => {
    void story?.text
    if (!textBox) return
    void tick().then(fit)
    const observer = new ResizeObserver(fit)
    observer.observe(textBox)
    return () => observer.disconnect()
  })

  // A new story starts at the top of its text.
  $effect(() => {
    void index
    textBox?.scrollTo({ top: 0 })
  })

  onDestroy(() => {
    recorder.dispose()
    if (takeUrl) URL.revokeObjectURL(takeUrl)
  })

  const uploadLabels: Record<UploadItem['status'], string> = {
    pending: 'Wacht op upload',
    uploading: 'Wordt geüpload',
    saved: 'Opgeslagen',
    failed: 'Upload mislukt',
  }
</script>

<svelte:window onkeydown={handleKeydown} />

<div
  bind:this={root}
  class="fixed inset-0 z-40 flex flex-col bg-black text-white focus:outline-hidden"
  tabindex="-1"
>
  {#if live}
    <div
      class="pointer-events-none fixed inset-0 z-50 border-8 border-error"
      aria-hidden="true"
    ></div>
  {/if}

  <header
    class="flex flex-wrap items-center gap-x-4 gap-y-2 border-b border-white/10 px-4 py-3 md:px-8"
  >
    <span class="font-mono text-sm text-white/70 tabular-nums">
      {index + 1} van {stories.length}
    </span>
    <h2 class="min-w-0 flex-1 truncate font-semibold">{story?.title}</h2>
    <span class="font-mono text-sm tabular-nums">
      <span class="text-white/60">~{formatDuration(estimate)}</span>
      {#if recorderState === 'recording'}
        <span class="ml-2 text-error">● {formatDuration(elapsed)}</span>
      {:else if takeUrl}
        <span class="ml-2">{formatDuration(takeSeconds)}</span>
      {/if}
    </span>
    <div class="w-24 md:w-40">
      <LevelMeter
        compact
        {level}
        {clipping}
      />
    </div>
    <label class="flex items-center gap-2 text-sm text-white/70">
      <input
        type="checkbox"
        class="toggle toggle-xs"
        checked={countdown}
        onchange={toggleCountdown}
      />
      3-2-1
    </label>
    <button
      type="button"
      class="btn btn-ghost text-white btn-sm"
      onclick={openEditor}
      disabled={busy}
    >
      <Pencil
        aria-hidden="true"
        class="h-4 w-4"
      />
      Tekst
    </button>
    <button
      type="button"
      class="btn btn-ghost text-white btn-sm"
      onclick={() => finish(true)}
      aria-label="Sessie stoppen (Escape)"
    >
      <X
        aria-hidden="true"
        class="h-4 w-4"
      />
      Stoppen
    </button>
  </header>

  <div
    bind:this={textBox}
    class={['relative flex-1 px-5 py-6 md:px-12', fits ? 'overflow-hidden' : 'overflow-y-auto']}
  >
    <p
      class="mx-auto max-w-6xl font-mono leading-[1.6] wrap-break-word whitespace-pre-wrap text-white/95"
      style="font-size: {fontSize}px"
    >
      {story?.text}
    </p>
    {#if countdownLeft > 0}
      <div
        class="absolute inset-0 flex items-center justify-center bg-black/70 font-mono text-[10rem] font-bold text-error"
        role="status"
        aria-live="assertive"
      >
        {countdownLeft}
      </div>
    {/if}
  </div>
  <!-- Measures the text at a given size, out of sight, for the auto-fit. -->
  <div
    bind:this={measureBox}
    class="pointer-events-none invisible fixed top-0 left-0 font-mono leading-[1.6] wrap-break-word whitespace-pre-wrap"
    aria-hidden="true"
  >
    <div class="mx-auto max-w-6xl px-5 py-6 md:px-12">{story?.text}</div>
  </div>

  <footer class="flex flex-col gap-2 border-t border-white/10 px-4 py-3 md:px-8">
    <div
      class="min-h-5 text-sm"
      aria-live="polite"
    >
      {#if error}
        <span class="text-error">{error}</span>
      {:else if warnings.length > 0}
        <span class="text-warning">{warnings.join(' ')}</span>
      {:else if storyUpload}
        <span class={storyUpload === 'failed' ? 'text-error' : 'text-white/60'}>
          {uploadLabels[storyUpload]}
        </span>
      {:else if clipping}
        <span class="text-error">Te hard: ga iets verder van de microfoon af.</span>
      {/if}
    </div>
    <div class="flex flex-wrap items-center gap-2">
      <button
        type="button"
        class="btn btn-ghost text-white"
        onclick={previous}
        disabled={index === 0 || busy}
      >
        <ArrowLeft
          aria-hidden="true"
          class="h-4 w-4"
        />
        Vorige
      </button>
      <button
        type="button"
        class={[
          'btn',
          recorderState === 'recording' || recorderState === 'countdown'
            ? 'btn-error'
            : 'btn-outline text-white',
        ]}
        onclick={toggleRecording}
        disabled={recorderState === 'starting' || recorderState === 'stopping'}
      >
        {#if recorderState === 'recording' || recorderState === 'countdown'}
          <Square
            aria-hidden="true"
            class="h-4 w-4 fill-current"
          />
          {recorderState === 'countdown' ? 'Afbreken' : 'Stoppen'}
        {:else}
          <Mic
            aria-hidden="true"
            class="h-4 w-4"
          />
          Opnemen
        {/if}
        <kbd class="kbd kbd-xs">Enter</kbd>
      </button>
      <button
        type="button"
        class="btn btn-ghost text-white"
        onclick={retake}
        disabled={!takeUrl || busy}
      >
        <RefreshCw
          aria-hidden="true"
          class="h-4 w-4"
        />
        Opnieuw <kbd class="kbd kbd-xs">R</kbd>
      </button>
      <button
        type="button"
        class="btn btn-ghost text-white"
        onclick={play}
        disabled={!takeUrl}
      >
        <Play
          aria-hidden="true"
          class="h-4 w-4"
        />
        Afspelen <kbd class="kbd kbd-xs">P</kbd>
      </button>
      <span class="flex-1"></span>
      <button
        type="button"
        class="btn btn-primary"
        onclick={() => save(false)}
        disabled={recorderState === 'starting' || recorderState === 'stopping'}
      >
        {takeUrl || recorderState === 'recording' ? 'Opslaan' : 'Overslaan'}
        <ArrowRight
          aria-hidden="true"
          class="h-4 w-4"
        />
      </button>
      {#if canActivate}
        <button
          type="button"
          class="btn btn-success"
          onclick={() => save(true)}
          disabled={!(takeUrl || recorderState === 'recording') ||
            recorderState === 'starting' ||
            recorderState === 'stopping'}
        >
          <Check
            aria-hidden="true"
            class="h-4 w-4"
          />
          Opslaan en activeren
        </button>
      {/if}
    </div>
  </footer>

  {#if takeUrl}
    <audio
      bind:this={player}
      src={takeUrl}
      class="hidden"
    ></audio>
  {/if}
</div>

{#if editing && story}
  <Modal
    title="Tekst aanpassen"
    onclose={closeEditor}
  >
    <textarea
      class="textarea h-64 w-full"
      bind:value={editText}
      aria-label="Tekst van het bericht"></textarea>
    <p class="mt-2 text-sm text-base-content/60">Alleen de tekst wordt opgeslagen.</p>
    {#snippet actions()}
      <button
        type="button"
        class="btn"
        onclick={closeEditor}
      >
        Annuleren
      </button>
      <button
        type="button"
        class="btn btn-primary"
        onclick={saveText}
        disabled={savingText}
      >
        Opslaan
      </button>
    {/snippet}
  </Modal>
{/if}
