<script lang="ts">
  import type { Snippet } from 'svelte'
  import { getMediaUrl } from '#lib/api/client.js'
  import { AUDIO_ACCEPT } from '#lib/audio/upload.js'
  import { AudioLines, Trash2, X } from '#lib/components/icons.js'
  import AudioRecorder from '#lib/components/ui/AudioRecorder.svelte'
  import VoicePicker from '#lib/components/ui/VoicePicker.svelte'
  import { AudioPlayer, fieldA11y, fieldMessages } from '#lib/components/ui/index.js'
  import { confirmLeave } from '#lib/utils/routes.js'
  import type { StoryRecording, Voice } from '#lib/types/index.js'

  interface Props {
    voices: Voice[]
    /** The voice to record or generate audio for, zero while none is chosen. */
    voiceId: number
    /** A take or picked file for that voice, uploaded when the story is saved. */
    audioFile: File | null
    /** True while the microphone is in use; the page must not save then. */
    recording: boolean
    /** What a saved story has, one recording per voice. */
    recordings?: StoryRecording[]
    /** Changes the players' address, so they load new audio. */
    audioVersion?: number
    canWrite: boolean
    disabled: boolean
    generating: boolean
    error?: string
    ongenerate: () => void
    ondelete?: (recording: StoryRecording) => void
    /** Shown above the recordings. */
    children?: Snippet
  }

  let {
    voices,
    voiceId = $bindable(),
    audioFile = $bindable(),
    recording = $bindable(),
    recordings,
    audioVersion,
    canWrite,
    disabled,
    generating,
    error = $bindable(),
    ongenerate,
    ondelete,
    children,
  }: Props = $props()

  let fileInput = $state<HTMLInputElement | null>(null)
  // Bumped to remount the recorder and file input, which drops the take and empties the input.
  let recorderKey = $state(0)

  const isAi = (id: number) => !!voices.find(voice => voice.id === id)?.elevenlabs_voice_id

  // The error is about the audio sent last.
  function setAudio(file: File | null): void {
    audioFile = file
    error = undefined
  }

  // A picked file replaces any take.
  function pickFile(file: File | null): void {
    setAudio(file)
    recorderKey++
  }

  // A take or a picked file is only uploaded on save.
  confirmLeave('De audio is nog niet opgeslagen.', () => !!audioFile)
</script>

<fieldset class="fieldset">
  <legend class="fieldset-legend text-base font-medium">Audio</legend>
  <div class="flex flex-col gap-4 text-base">
    {@render children?.()}

    {#if recordings}
      <ul class="space-y-2">
        {#each recordings as entry (entry.voice_id)}
          {@const label = `Opname van ${entry.voice_name}`}
          <li class="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span class="w-24 text-sm font-medium wrap-break-word">
              {entry.voice_name}
              {#if isAi(entry.voice_id)}
                <span class="badge badge-ghost badge-sm">AI</span>
              {/if}
            </span>
            <div class="order-last min-w-0 basis-full sm:order-0 sm:flex-1 sm:basis-0">
              <AudioPlayer
                src={getMediaUrl(`${entry.audio_url}?v=${audioVersion}`)}
                duration={entry.duration_seconds}
                {label}
                size="sm"
              />
            </div>
            {#if canWrite}
              <button
                type="button"
                class="btn ml-auto btn-square btn-ghost btn-sm hover:text-error"
                aria-label="{label} verwijderen"
                onclick={() => ondelete?.(entry)}
                {disabled}
              >
                <Trash2
                  aria-hidden="true"
                  class="h-4 w-4"
                />
              </button>
            {/if}
          </li>
        {:else}
          <li class="text-sm text-base-content/60">Nog niemand heeft dit bericht ingesproken.</li>
        {/each}
      </ul>
    {/if}

    {#if canWrite}
      <div class={['flex flex-col gap-3', recordings && 'border-t border-base-300 pt-4']}>
        <VoicePicker
          bind:voiceId
          {voices}
          {recordings}
          busy={recording || !!audioFile}
          {disabled}
        >
          {#if isAi(voiceId)}
            <button
              type="button"
              class="btn btn-outline"
              onclick={ongenerate}
              {disabled}
            >
              {#if generating}
                <span class="loading loading-sm loading-spinner"></span>
                Genereren…
              {:else}
                <AudioLines
                  aria-hidden="true"
                  class="h-4 w-4"
                />
                Audio genereren
              {/if}
            </button>
          {:else}
            {#key recorderKey}
              <!-- A take is the story's audio as soon as it stops, uploaded on save like a picked file. -->
              <AudioRecorder
                ontakechange={setAudio}
                bind:pending={recording}
                disabled={disabled || !voiceId}
              >
                {#snippet children(hasTake: boolean)}
                  <button
                    type="button"
                    class="link text-sm disabled:pointer-events-none disabled:opacity-50"
                    {...fieldA11y('audio', error)}
                    onclick={() => fileInput?.click()}
                    disabled={disabled || !voiceId}
                  >
                    Bestand uploaden
                  </button>
                  {#if audioFile && !hasTake}
                    <span class="text-sm text-base-content/70">{audioFile.name}</span>
                    <button
                      type="button"
                      class="btn btn-square btn-ghost btn-sm"
                      aria-label="{audioFile.name} weggooien"
                      onclick={() => pickFile(null)}
                      {disabled}
                    >
                      <X
                        aria-hidden="true"
                        class="h-4 w-4"
                      />
                    </button>
                  {/if}
                {/snippet}
              </AudioRecorder>

              <input
                bind:this={fileInput}
                type="file"
                accept={AUDIO_ACCEPT}
                class="hidden"
                onchange={e => pickFile(e.currentTarget.files?.[0] ?? null)}
              />
            {/key}
          {/if}
        </VoicePicker>
        {#if isAi(voiceId)}
          <p class="text-sm text-base-content/70">Het bericht wordt eerst opgeslagen.</p>
        {/if}
      </div>
    {/if}
  </div>
  {@render fieldMessages('audio', error)}
</fieldset>
