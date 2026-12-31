<script lang="ts">
  import { Pause, Play } from '#lib/components/icons.js'
  import { formatDuration } from '#lib/utils/format.js'

  interface Props {
    src: string | undefined
    /** Known length in seconds, shown until the browser has read the file. */
    duration?: number | null
    label: string
    /** Shown above the bar, for a list of recordings. */
    title?: string
    /** `md` for a page's main audio, `sm` inside cards and rows, `icon` in table cells. */
    size?: 'md' | 'sm' | 'icon'
    disabled?: boolean
  }

  let { src, duration = null, label, title, size = 'md', disabled = false }: Props = $props()

  let audio = $state<HTMLAudioElement | null>(null)
  let paused = $state(true)
  let currentTime = $state(0)
  let mediaDuration = $state(NaN)
  // Tied to the source, so a replaced file starts without the old error.
  let failedSrc = $state<string>()

  const total = $derived((Number.isFinite(mediaDuration) && mediaDuration) || duration || 0)
  const unavailable = $derived(!src || failedSrc === src)
  const ToggleIcon = $derived(paused ? Play : Pause)

  // One clip at a time: starting any other media on the page pauses this one.
  function handlePlay(e: Event): void {
    if (audio && e.target !== audio) audio.pause()
  }

  function toggle(): void {
    if (!audio) return
    if (audio.paused) {
      // A pause before playback starts rejects with AbortError; real load errors reach onerror.
      audio.play().catch(() => {})
    } else {
      audio.pause()
    }
  }

  function seek(e: Event & { currentTarget: HTMLInputElement }): void {
    if (audio) audio.currentTime = e.currentTarget.valueAsNumber
  }
</script>

<svelte:document onplaycapture={handlePlay} />

{#snippet playButton()}
  <button
    type="button"
    class={[
      'btn btn-circle shrink-0 btn-primary',
      size === 'sm' && 'btn-sm',
      size === 'icon' && ['btn-sm', paused && 'btn-soft'],
    ]}
    onclick={toggle}
    disabled={disabled || unavailable}
    aria-label={paused ? `${label} afspelen` : `${label} pauzeren`}
    title={size === 'icon' && unavailable ? 'Audio niet beschikbaar' : undefined}
  >
    <ToggleIcon
      aria-hidden="true"
      class={[paused && 'ml-0.5', 'fill-current', size === 'md' ? 'h-4 w-4' : 'h-3.5 w-3.5']}
    />
  </button>
{/snippet}

<audio
  bind:this={audio}
  bind:paused
  bind:currentTime
  bind:duration={mediaDuration}
  {src}
  preload={size === 'icon' ? 'none' : 'metadata'}
  onerror={() => (failedSrc = src)}
></audio>

{#snippet bar()}
  {#if unavailable}
    <span class="text-sm text-base-content/60">Audio niet beschikbaar</span>
  {:else}
    <input
      type="range"
      class="range w-full min-w-0 flex-1 range-primary range-xs"
      min="0"
      max={total || 1}
      step="0.1"
      value={currentTime}
      oninput={seek}
      disabled={disabled || !total}
      aria-label="Positie in {label}"
    />
  {/if}
{/snippet}

{#snippet time()}
  {#if !unavailable}
    <span class="shrink-0 text-xs text-base-content/60 tabular-nums">
      {#if !title || currentTime}{formatDuration(currentTime)} /{/if}
      {formatDuration(total)}
    </span>
  {/if}
{/snippet}

{#if size === 'icon'}
  {@render playButton()}
{:else if title}
  <div class="flex items-center gap-3">
    {@render playButton()}
    <div class="min-w-0 flex-1">
      <div class="flex items-baseline justify-between gap-3">
        <span class="min-w-0 text-sm font-medium wrap-break-word">{title}</span>
        {@render time()}
      </div>
      {@render bar()}
    </div>
  </div>
{:else}
  <div
    class={[
      'flex items-center bg-base-200',
      size === 'md' ? 'gap-3 rounded-xl p-2 pr-4' : 'gap-2 rounded-lg p-1 pr-3',
    ]}
  >
    {@render playButton()}
    {@render bar()}
    {@render time()}
  </div>
{/if}
