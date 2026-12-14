<script lang="ts">
  import { getMediaUrl } from '#lib/api/client.js'
  import { fieldLabels } from '#lib/api/problems.js'
  import { Upload, Music, Trash2, X } from '#lib/components/icons.js'
  import { AudioPlayer } from '#lib/components/ui/index.js'
  import type { StationCard } from './station-config-controller.svelte'
  import { AUDIO_ACCEPT } from '#lib/audio/upload.js'
  import { formatSeconds, subjectOf, type Slot } from './station-config'

  interface Props {
    config: StationCard
    slot: Slot
    disabled: boolean
  }

  let { config, slot, disabled }: Props = $props()

  const { audio, file } = $derived(config[slot])
  const saving = $derived(config.saving)
  const locked = $derived(disabled || saving)
  // Accessible names say which station, since every card has the same buttons.
  const subject = $derived(subjectOf(config, slot))
  let dragOver = $state(false)

  function choose(chosen: File | undefined) {
    if (chosen && !disabled) config.selectFile(slot, chosen)
  }

  const dropZone = {
    ondragover(e: DragEvent) {
      e.preventDefault()
      e.stopPropagation()
      if (!disabled) dragOver = true
    },
    ondragleave(e: DragEvent) {
      e.preventDefault()
      dragOver = false
    },
    ondrop(e: DragEvent) {
      e.preventDefault()
      e.stopPropagation()
      dragOver = false
      choose(e.dataTransfer?.files?.[0])
    },
  }

  function handleFileInput(e: Event & { currentTarget: HTMLInputElement }) {
    choose(e.currentTarget.files?.[0])
    // Lets the same file be chosen again after Annuleren.
    e.currentTarget.value = ''
  }
</script>

{#snippet fileInput(id: string, label: string)}
  <input
    {id}
    type="file"
    accept={AUDIO_ACCEPT}
    aria-label={label}
    onchange={handleFileInput}
    disabled={locked}
    class="peer sr-only"
  />
{/snippet}

{#snippet picker(kind: string, label: string, text: string)}
  {@const id = `${slot}-${kind}-${config.station.id}`}
  {@render fileInput(id, label)}
  <label
    for={id}
    class="btn btn-ghost btn-sm peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-primary"
    aria-disabled={disabled}
  >
    {text}
  </label>
{/snippet}

<div class="space-y-3">
  <div class="flex items-center justify-between">
    <span class="text-sm font-medium">{fieldLabels[slot]}</span>
    {#if audio?.durationSeconds != null}
      <span class="rounded bg-base-200 px-2 py-0.5 text-sm font-semibold tabular-nums">
        {formatSeconds(audio.durationSeconds)}
      </span>
    {/if}
  </div>

  {#if audio?.url}
    <div class="flex items-center gap-3">
      <div class="min-w-0 flex-1">
        <AudioPlayer
          src={getMediaUrl(audio.url)}
          duration={audio.durationSeconds}
          label={subject}
          size="sm"
          disabled={saving}
        />
      </div>
      {@render picker('replace', `${subject} vervangen`, 'Vervang')}
      {#if slot !== 'jingle'}
        <button
          type="button"
          class="btn btn-ghost text-error btn-sm"
          aria-label="{subject} verwijderen"
          onclick={() => config.remove(slot)}
          disabled={locked}
        >
          <Trash2
            class="h-4 w-4"
            aria-hidden="true"
          />
        </button>
      {/if}
    </div>
  {/if}

  {#if file}
    <div
      role="group"
      aria-label="{subject}: nog niet geüpload"
      class={[
        'flex flex-wrap items-center gap-3 rounded-xl border-2 p-3',
        dragOver ? 'border-primary bg-primary/10' : 'border-warning bg-warning/10',
      ]}
      {...dropZone}
    >
      <Music
        class="h-5 w-5 shrink-0 text-warning"
        aria-hidden="true"
      />
      <span class="min-w-0 flex-1 truncate text-sm font-medium">
        {file.name}
      </span>
      {@render picker('pending', `Ander bestand kiezen voor ${subject}`, 'Ander bestand')}
      <button
        type="button"
        class="btn btn-ghost btn-sm"
        aria-label="{subject} annuleren"
        onclick={() => config.selectFile(slot, null)}
        disabled={locked}
      >
        <X
          class="h-4 w-4"
          aria-hidden="true"
        />
        Annuleren
      </button>
      <button
        type="button"
        class="btn btn-sm btn-warning"
        aria-label="{subject} uploaden"
        onclick={() => config.upload(slot)}
        disabled={locked}
      >
        {#if saving}
          <span class="loading loading-xs loading-spinner"></span>
        {:else}
          <Upload
            class="h-4 w-4"
            aria-hidden="true"
          />
        {/if}
        Upload
      </button>
    </div>
  {:else if !audio}
    {@const id = `${slot}-input-${config.station.id}`}
    {@render fileInput(id, `${subject} kiezen`)}
    <label
      for={id}
      class={[
        'block rounded-xl border-2 border-dashed p-6 text-center transition-colors peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-primary peer-disabled:cursor-not-allowed peer-disabled:opacity-50',
        disabled ? 'pointer-events-none cursor-not-allowed' : 'cursor-pointer',
        dragOver
          ? 'border-primary bg-primary/10'
          : 'border-base-content/20 hover:border-primary hover:bg-primary/5',
      ]}
      {...dropZone}
    >
      <Upload
        class="mx-auto mb-2 h-8 w-8 text-base-content/30"
        aria-hidden="true"
      />
      <p class="text-sm text-base-content/70">Sleep een audiobestand of klik om te selecteren</p>
    </label>
  {/if}

  {#if slot !== 'jingle'}
    <p class="text-xs text-base-content/70">
      {slot === 'intro'
        ? 'Gesproken opening vóór de berichten'
        : 'Gesproken afsluiting na de berichten'}
    </p>
  {/if}
</div>
