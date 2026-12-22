<script lang="ts">
  import { onDestroy, onMount, tick, untrack } from 'svelte'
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
  import type { Recorder, RecorderState } from '#lib/audio/recorder.js'
  import { putStoriesId } from '#lib/api/generated/sdk.gen.js'
  import { getFieldErrors } from '#lib/api/client.js'
  import { showModal } from '#lib/utils/dialog.js'
  import { SessionController } from '#lib/session/controller.js'
  import { fitFontSize } from '#lib/session/fit.js'
  import { becomesStoryAudio } from '#lib/session/queue.js'
  import type { UploadItem, UploadQueue } from '#lib/session/uploads.js'
  import { formatDuration } from '#lib/utils/format.js'
  import { tooLoudHint } from '#lib/utils/labels.js'
  import { estimateReadingSeconds } from '#lib/utils/reading.js'
  import { keepScreenOn } from '#lib/utils/wake-lock.js'
  import type { Story } from '#lib/types/index.js'

  interface Props {
    stories: Story[]
    /** The voice reading in this session, sent with every take. */
    voiceId: number
    uploads: UploadQueue
    /** The session's recorder, opened from the click that started the session. */
    recorder: Recorder
    /** Upload state per story id, kept current by the page. */
    uploadStatus: Map<number, UploadItem['status']>
    /** Takes only in memory, lost when the window closes. */
    unprotected: number
    deviceId: string
    countdown: boolean
    /** Called when the session ends; uploads carry on in the background. */
    onfinish: () => void
  }

  let {
    stories = $bindable(),
    voiceId,
    uploads,
    recorder,
    uploadStatus,
    unprotected,
    deviceId,
    countdown = $bindable(),
    onfinish,
  }: Props = $props()

  const MIN_FONT = 20
  const MAX_FONT = 80
  const COUNTDOWN_SECONDS = 3
  // A tab out of sight for this long gives the microphone back.
  const HIDDEN_RELEASE_MS = 60_000

  let index = $state(0)
  let saving = $state(false)
  let warnings = $state.raw<string[]>([])
  let recorderState = $state<RecorderState>('idle')
  let busy = $state(false)
  let micOpen = $state(false)
  let error = $state('')
  let meter = $state<LevelMeter | null>(null)
  let elapsed = $state(0)
  let countdownLeft = $state(0)
  let takeUrl = $state<string | undefined>()
  let lastEditedId = $state<number>()
  let editing = $state(false)
  let editText = $state('')
  let editError = $state('')
  let savingText = $state(false)
  let fontSize = $state(MAX_FONT)
  let fits = $state(true)
  let textBox = $state<HTMLDivElement | null>(null)
  let measureBox = $state<HTMLDivElement | null>(null)
  let player = $state<HTMLAudioElement | null>(null)

  let shownTake: File | null = null

  // One controller per session, on the stories and recorder it started with.
  const controller = new SessionController({
    stories: untrack(() => stories),
    voiceId: untrack(() => voiceId),
    recorder: untrack(() => recorder),
    addUpload: take => uploads.add(take),
    confirm: message => confirm(message),
    countdownSeconds: () => (countdown ? COUNTDOWN_SECONDS : 0),
    deviceId: () => deviceId || undefined,
    onchange: sync,
    onfinish: () => onfinish(),
    onplay: play,
  })

  const story = $derived(stories[index])
  const estimate = $derived(estimateReadingSeconds(story?.text))
  const live = $derived(recorderState === 'recording')
  // A take is on its way: the record button stops it.
  const armed = $derived(recorderState === 'countdown' || recorderState === 'recording')
  // The recorder or a save is between states; buttons that act on the take wait.
  const locked = $derived(recorderState === 'starting' || recorderState === 'stopping' || saving)
  const storyUpload = $derived(story ? uploadStatus.get(story.id) : undefined)
  const hasTake = $derived(!!takeUrl || recorderState === 'recording')

  // Recorder changes reach the screen through the page's onchange as well, with the meter's peak.
  export function sync(peak = 0): void {
    index = controller.index
    saving = controller.saving
    recorderState = recorder.state
    busy = recorder.busy
    micOpen = recorder.isOpen
    error = recorder.error
    elapsed = recorder.elapsedSeconds
    countdownLeft = recorder.state === 'countdown' ? recorder.countdownSeconds : 0
    meter?.update(peak)
    const file = recorder.take
    if (file !== shownTake) {
      if (takeUrl) URL.revokeObjectURL(takeUrl)
      shownTake = file
      takeUrl = file ? URL.createObjectURL(file) : undefined
      warnings = controller.warnings()
    }
  }

  // Opening the microphone can report a state before the reader mounts.
  onMount(() => sync())

  function play(): void {
    if (!player) return
    player.currentTime = 0
    void player.play()
  }

  /** Runs a button's action and gives the keyboard back to the text. */
  function act(action: () => void): void {
    action()
    textBox?.focus()
  }

  function openEditor(): void {
    if (busy || saving || !story) return
    if (
      recorder.take &&
      !confirm(
        'Er is al een opname van deze tekst. Die wordt weggegooid als je de tekst opslaat. Doorgaan?'
      )
    ) {
      return
    }
    editText = story.text
    editError = ''
    editing = true
  }

  function closeEditor(): void {
    editing = false
    void tick().then(() => textBox?.focus())
  }

  async function saveText(): Promise<void> {
    // Only the text: a quick typo fix must not touch dates, voice or status.
    const text = editText.trim()
    // The story being edited, also when the reader moves on while it is saved.
    const edited = story
    if (!edited) return
    if (!text) {
      editError = 'De tekst mag niet leeg zijn.'
      return
    }
    savingText = true
    editError = ''
    try {
      await putStoriesId({ path: { id: edited.id }, body: { text } })
      controller.textEdited({ ...edited, text })
      closeEditor()
      lastEditedId = edited.id
    } catch (err) {
      // Toasts sit behind the session dialog, so the reason shows here.
      editError =
        getFieldErrors(err).text || (err instanceof Error && err.message) || 'Tekst opslaan mislukt'
    } finally {
      savingText = false
    }
  }

  function handleKeydown(event: KeyboardEvent): void {
    if (editing) return
    if (controller.handleKey(event)) event.preventDefault()
  }

  // Escape reaches handleKeydown; the dialog's own cancel would close it unasked.
  function preventCancel(event: Event): void {
    event.preventDefault()
  }

  // The whole text should fit without scrolling. The measuring copy has the
  // same padding, width and type as the real one; only a text that does not fit
  // at the smallest size scrolls, with Space.
  function fit(): void {
    if (!textBox || !measureBox) return
    measureBox.style.width = `${textBox.getBoundingClientRect().width}px`
    const result = fitFontSize(
      size => {
        measureBox!.style.fontSize = `${size}px`
        return measureBox!.scrollHeight
      },
      textBox.clientHeight,
      MIN_FONT,
      MAX_FONT
    )
    fontSize = result.size
    fits = result.fits
  }

  $effect(() => {
    void story?.text
    if (!textBox) return
    // Also fires once on observe, which fits the new text.
    const observer = new ResizeObserver(fit)
    observer.observe(textBox)
    return () => observer.disconnect()
  })

  $effect(keepScreenOn)

  // A new story starts at the top, with the keyboard on the text.
  $effect(() => {
    void index
    textBox?.scrollTo({ top: 0 })
    textBox?.focus()
  })

  $effect(() => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const onVisibility = () => {
      clearTimeout(timer)
      if (document.visibilityState === 'hidden' && !recorder.busy) {
        timer = setTimeout(() => recorder.close(), HIDDEN_RELEASE_MS)
      }
    }
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisibility)
    }
  })

  onDestroy(() => {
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

<dialog
  data-session
  class="fixed inset-0 m-0 flex h-full max-h-none w-full max-w-none flex-col overflow-hidden border-0 bg-black p-0 text-white"
  aria-label="Inspreeksessie"
  oncancel={preventCancel}
  {@attach showModal}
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
    <!-- Babbel gives a story without audio the voice of its first take. -->
    {#if story && !story.audio_file && story.voice_id !== voiceId}
      <span class="text-sm text-warning">Bij opslaan krijgt dit bericht jouw stem</span>
    {/if}
    <span class="font-mono text-sm tabular-nums">
      <span class="text-white/60">~{formatDuration(estimate)}</span>
      {#if recorderState === 'recording'}
        <span class="ml-2 text-error">● {formatDuration(elapsed)}</span>
      {:else if takeUrl}
        <span class="ml-2">{formatDuration(elapsed)}</span>
      {/if}
    </span>
    <!-- Grey during the countdown, as on the story form: nothing is recorded yet. -->
    <div
      class={[
        'w-24 transition-[filter,opacity] duration-300 md:w-40',
        recorderState === 'countdown' && 'opacity-40 grayscale',
      ]}
    >
      <!-- A fresh meter when the microphone opens or closes, so it never stands still. -->
      {#key micOpen}
        <LevelMeter
          compact
          bind:this={meter}
        />
      {/key}
    </div>
    <label class="flex items-center gap-2 text-sm text-white/70">
      <input
        type="checkbox"
        class="toggle toggle-xs"
        checked={countdown}
        onchange={() => act(() => (countdown = !countdown))}
      />
      3-2-1
    </label>
    <button
      type="button"
      class="btn btn-ghost text-white btn-sm"
      onclick={openEditor}
      disabled={busy || saving}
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
      onclick={() => act(() => controller.finish())}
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
    class={[
      'relative flex-1 px-5 py-6 focus:outline-hidden md:px-12',
      fits ? 'overflow-hidden' : 'overflow-y-auto',
    ]}
    tabindex="-1"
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
  <!-- A measuring copy, laid out like the text above, for the auto-fit. -->
  <div
    bind:this={measureBox}
    class="pointer-events-none invisible fixed top-0 left-0 px-5 py-6 md:px-12"
    aria-hidden="true"
  >
    <p class="mx-auto max-w-6xl font-mono leading-[1.6] wrap-break-word whitespace-pre-wrap">
      {story?.text}
    </p>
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
      {:else if meter?.isClipping()}
        <span class="text-error">{tooLoudHint}</span>
      {:else if unprotected > 0}
        <span class="text-warning">
          Deze browser kon niet elke opname bewaren. Laat het venster open tot alles is geüpload.
        </span>
      {:else if storyUpload}
        <span class={storyUpload === 'failed' ? 'text-error' : 'text-white/60'}>
          {uploadLabels[storyUpload]}
        </span>
      {:else if story && lastEditedId === story.id}
        <span class="text-white/70">Tekst opgeslagen.</span>
      {/if}
    </div>
    <div class="flex flex-wrap items-center gap-2">
      <button
        type="button"
        class="btn btn-ghost text-white"
        onclick={() => act(() => controller.previous())}
        disabled={index === 0 || busy || saving}
      >
        <ArrowLeft
          aria-hidden="true"
          class="h-4 w-4"
        />
        Vorige
      </button>
      <button
        type="button"
        class={['btn', armed ? 'btn-error' : 'btn-outline text-white']}
        onclick={() => act(() => controller.toggleRecording())}
        disabled={locked}
      >
        {#if armed}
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
        onclick={() => act(() => controller.startTake())}
        disabled={!takeUrl || busy || saving}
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
        onclick={() => act(play)}
        disabled={!takeUrl}
      >
        <Play
          aria-hidden="true"
          class="h-4 w-4"
        />
        Afspelen <kbd class="kbd kbd-xs">P</kbd>
      </button>
      <span class="flex-1"></span>
      {#if hasTake}
        <button
          type="button"
          class="btn btn-primary"
          onclick={() => act(() => void controller.save(false))}
          disabled={locked}
        >
          {#if saving}<span class="loading loading-sm loading-spinner"></span>{/if}
          Opslaan
          <ArrowRight
            aria-hidden="true"
            class="h-4 w-4"
          />
        </button>
        <!-- Only a take that becomes the story audio puts the story on air. -->
        {#if story && becomesStoryAudio(story, voiceId)}
          <button
            type="button"
            class="btn btn-success"
            onclick={() => act(() => void controller.save(true))}
            disabled={locked}
          >
            <Check
              aria-hidden="true"
              class="h-4 w-4"
            />
            Opslaan en activeren
          </button>
        {/if}
      {:else}
        <button
          type="button"
          class="btn border-dashed btn-outline text-white/80"
          onclick={() => act(() => void controller.save(false))}
          disabled={busy || saving}
        >
          Overslaan
          <ArrowRight
            aria-hidden="true"
            class="h-4 w-4"
          />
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
      {#if editError}
        <p
          class="mt-2 text-sm text-error"
          role="alert"
        >
          {editError}
        </p>
      {/if}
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
</dialog>
