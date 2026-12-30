<script lang="ts">
  import { untrack } from 'svelte'
  import { X, TriangleAlert, Mic } from './icons'
  import Toast from './Toast.svelte'
  import AudioRecorder from './ui/AudioRecorder.svelte'
  import VoicePicker from './ui/VoicePicker.svelte'
  import { showModal } from '#lib/utils/dialog.js'
  import { formatDuration } from '#lib/utils/format.js'
  import { rememberedVoice } from '#lib/utils/prefs.js'
  import type { StoryRecording, Voice } from '#lib/types/index.js'

  interface RecordOptions {
    voices: Voice[]
    recordings: StoryRecording[]
    /** Why this story cannot be recorded for now. */
    hint?: string
    /** Uploads the take as the voice's recording; rejects when that failed. */
    onupload: (file: File, voiceId: number) => Promise<void>
  }

  interface Props {
    text: string | undefined
    onclose: () => void
    /** Offers recording while reading, for users who may upload audio. */
    record?: RecordOptions
  }

  let { text, onclose, record }: Props = $props()

  let showRecorder = $state(false)
  // AI voices get their audio generated.
  const voices = $derived(record?.voices.filter(voice => !voice.elevenlabs_voice_id) ?? [])
  let voiceId = $state(untrack(() => rememberedVoice(voices)))
  let pendingTake = $state(false)
  let uploading = $state(false)

  function dropsTake(): boolean {
    return pendingTake && !confirm('De opname is nog niet opgeslagen. Toch sluiten?')
  }

  function requestClose(): void {
    if (!dropsTake()) onclose()
  }

  async function uploadTake(file: File): Promise<void> {
    uploading = true
    try {
      await record!.onupload(file, voiceId)
      showRecorder = false
    } finally {
      uploading = false
    }
  }

  let scrollContainer = $state<HTMLDivElement | null>(null)
  let scrollProgress = $state(0)

  let wakeLock: WakeLockSentinel | null = null

  $effect(() => {
    let disposed = false

    async function requestWakeLock(): Promise<void> {
      if ('wakeLock' in navigator) {
        try {
          const sentinel = await navigator.wakeLock.request('screen')
          // The overlay may have closed while the request was pending.
          if (disposed) {
            sentinel.release()
            return
          }
          wakeLock?.release()
          wakeLock = sentinel
        } catch {
          // Some browsers deny wake lock while hidden, low on power, or unsupported.
        }
      }
    }

    requestWakeLock()

    function handleVisibilityChange(): void {
      if (document.visibilityState === 'visible') {
        requestWakeLock()
      }
    }

    document.addEventListener('visibilitychange', handleVisibilityChange)

    return () => {
      disposed = true
      document.removeEventListener('visibilitychange', handleVisibilityChange)
      wakeLock?.release()
      wakeLock = null
    }
  })

  function handleScroll(): void {
    if (!scrollContainer) return
    const { scrollTop, scrollHeight, clientHeight } = scrollContainer
    const maxScroll = scrollHeight - clientHeight
    scrollProgress = maxScroll > 0 ? (scrollTop / maxScroll) * 100 : 0
  }

  const hasText = $derived(!!text?.trim())

  const wordCount = $derived(text?.trim().split(/\s+/).filter(Boolean).length ?? 0)
  // Broadcast reading pace: 150 words per minute.
  const readingTimeSeconds = $derived(Math.ceil((wordCount / 150) * 60))
  const readingTimeFormatted = $derived(formatDuration(readingTimeSeconds))

  // Focus the dialog itself, not its close button, so Space keeps scrolling the script.
  function openFocused(dialog: HTMLDialogElement): () => void {
    const teardown = showModal(dialog)
    dialog.focus()
    return teardown
  }

  function handleKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') {
      event.preventDefault()
      requestClose()
      return
    }

    // Space scrolls the script, but must still activate a focused button.
    if (event.key === ' ' && event.target instanceof HTMLButtonElement) return
    // The microphone list and the take's player keep their keys.
    if (event.target instanceof Element && event.target.closest('select, audio')) return

    if (!scrollContainer) return

    const scrollAmount = 100

    switch (event.key) {
      case ' ':
      case 'ArrowDown':
        event.preventDefault()
        scrollContainer.scrollBy({ top: scrollAmount, behavior: 'smooth' })
        break
      case 'ArrowUp':
        event.preventDefault()
        scrollContainer.scrollBy({ top: -scrollAmount, behavior: 'smooth' })
        break
      case 'Home':
        event.preventDefault()
        scrollContainer.scrollTo({ top: 0, behavior: 'smooth' })
        break
      case 'End':
        event.preventDefault()
        scrollContainer.scrollTo({ top: scrollContainer.scrollHeight, behavior: 'smooth' })
        break
      case 'PageDown':
        event.preventDefault()
        scrollContainer.scrollBy({ top: scrollContainer.clientHeight * 0.8, behavior: 'smooth' })
        break
      case 'PageUp':
        event.preventDefault()
        scrollContainer.scrollBy({ top: -scrollContainer.clientHeight * 0.8, behavior: 'smooth' })
        break
    }
  }
</script>

<svelte:window onkeydown={handleKeydown} />

<dialog
  data-theme="business"
  class="fixed inset-0 m-0 flex h-full max-h-none w-full max-w-none flex-col overflow-hidden border-0 bg-black transition-opacity duration-200 focus:outline-hidden starting:opacity-0"
  aria-label="Leesmodus"
  tabindex="-1"
  oncancel={e => {
    e.preventDefault()
    requestClose()
  }}
  {@attach openFocused}
>
  <div class="absolute top-0 right-0 left-0 z-10 h-1 bg-base-content/5">
    <div
      class="h-full origin-left bg-primary transition-transform duration-150 ease-out"
      style="transform: scaleX({scrollProgress / 100})"
    ></div>
  </div>

  {#if hasText}
    <div class="relative flex min-h-14 shrink-0 items-center justify-center px-4 py-5 md:py-4">
      <div class="flex items-center gap-2 font-mono text-xs tabular-nums md:text-sm">
        <span class="font-medium">~{readingTimeFormatted}</span>
        <span class="size-1 rounded-full bg-primary opacity-80"></span>
        <span class="text-base-content/60">{wordCount} woorden</span>
      </div>
    </div>

    <div
      bind:this={scrollContainer}
      onscroll={handleScroll}
      class="read-scroll relative flex-1 overflow-x-hidden overflow-y-auto scroll-smooth"
    >
      <div
        class={[
          'mx-auto max-w-5xl px-5 pt-4 md:px-12 md:pt-8 lg:px-16',
          showRecorder ? 'pb-4' : 'pb-24',
        ]}
      >
        <p
          class="read-script font-mono tracking-wide wrap-break-word whitespace-pre-wrap text-white"
        >
          {text}
        </p>
      </div>
    </div>

    {#if record}
      {#if showRecorder}
        <div
          class="shrink-0 border-t border-base-content/10 bg-black/95 px-20 py-4 md:px-24"
          role="region"
          aria-label="Opnemen"
        >
          {#if record.hint}
            <p class="font-mono text-sm text-base-content/70">{record.hint}</p>
          {:else}
            <VoicePicker
              bind:voiceId
              {voices}
              recordings={record.recordings}
              busy={pendingTake}
            >
              <AudioRecorder
                onsave={uploadTake}
                bind:pending={pendingTake}
                disabled={!voiceId}
              />
            </VoicePicker>
          {/if}
        </div>
      {/if}

      <button
        class={[
          'btn fixed bottom-5 left-5 z-50 btn-circle size-12 md:bottom-6 md:left-6 md:size-14',
          showRecorder && 'btn-error',
        ]}
        onclick={() => {
          if (showRecorder && dropsTake()) return
          showRecorder = !showRecorder
        }}
        disabled={uploading}
        aria-label={showRecorder ? 'Opnemen verbergen' : 'Opnemen'}
        aria-expanded={showRecorder}
      >
        <Mic
          aria-hidden="true"
          class="size-5 md:size-6"
        />
      </button>
    {/if}

    <button
      class="btn fixed right-5 bottom-5 z-50 btn-circle size-12 btn-primary md:right-6 md:bottom-6 md:size-14"
      onclick={requestClose}
      aria-label="Sluiten (Escape)"
    >
      <X
        aria-hidden="true"
        class="size-5 md:size-6"
      />
    </button>
  {:else}
    <div class="flex flex-1 flex-col items-center justify-center gap-4 text-base-content/60">
      <TriangleAlert
        aria-hidden="true"
        class="size-12 text-primary opacity-60"
      />
      <p class="font-mono text-lg">Geen tekst beschikbaar</p>
      <button
        class="mt-4 cursor-pointer border-none bg-transparent font-mono text-sm transition-colors hover:text-base-content/80"
        onclick={onclose}
      >
        Sluiten
      </button>
    </div>
  {/if}

  <!-- The page's own toasts are behind this dialog. -->
  <Toast top />
</dialog>
