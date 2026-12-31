<script lang="ts">
  import { tick, type Snippet } from 'svelte'
  import { getMediaUrl } from '#lib/api/client.js'
  import { AUDIO_ACCEPT } from '#lib/audio/upload.js'
  import { AudioLines, Plus, RefreshCw, Trash2, X } from '#lib/components/icons.js'
  import AudioRecorder from '#lib/components/ui/AudioRecorder.svelte'
  import VoicePicker from '#lib/components/ui/VoicePicker.svelte'
  import { AudioPlayer, fieldA11y, fieldMessages } from '#lib/components/ui/index.js'
  import { VOICE_KEY, writePref } from '#lib/utils/prefs.js'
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

  let controls = $state<HTMLDivElement | null>(null)
  const busy = $derived(recording || !!audioFile)
  // The audio version the controls were opened for, so that only newly stored audio closes them.
  let openedFor = $state<number>()
  const adding = $derived(!recordings?.length || openedFor === audioVersion)

  const isAi = (id: number) => !!voices.find(voice => voice.id === id)?.elevenlabs_voice_id

  // The controls take the focus, because the button that opened them can be gone.
  async function add(id: number): Promise<void> {
    voiceId = id
    writePref(VOICE_KEY, String(id))
    openedFor = audioVersion
    await tick()
    controls?.querySelector('select')?.focus()
  }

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

<fieldset class="fieldset min-w-0">
  <legend class="fieldset-legend">Audio</legend>
  <div class="flex max-w-xl min-w-0 flex-col gap-4 text-base">
    {@render children?.()}

    {#if recordings?.length}
      <ul class="space-y-4">
        {#each recordings as entry (entry.voice_id)}
          {@const label = `Opname van ${entry.voice_name}`}
          <li class="flex items-center gap-2">
            <div class="min-w-0 flex-1">
              <AudioPlayer
                src={getMediaUrl(`${entry.audio_url}?v=${audioVersion}`)}
                duration={entry.duration_seconds}
                {label}
                title="{entry.voice_name}{isAi(entry.voice_id) ? ' (AI-stem)' : ''}"
              />
            </div>
            {#if canWrite}
              <button
                type="button"
                class="btn ml-1 btn-sm max-sm:btn-square"
                aria-label="{label} opnieuw maken"
                onclick={() => add(entry.voice_id)}
                disabled={disabled || busy}
              >
                <RefreshCw
                  aria-hidden="true"
                  class="h-4 w-4"
                />
                <span class="max-sm:hidden">Opnieuw</span>
              </button>
              <button
                type="button"
                class="btn btn-square btn-ghost btn-sm hover:text-error"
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
        {/each}
      </ul>
    {:else if !canWrite}
      <p class="text-sm text-base-content/60">Nog niemand heeft dit bericht ingesproken.</p>
    {/if}

    {#if canWrite && adding}
      <div
        bind:this={controls}
        class="flex flex-col gap-3"
      >
        <VoicePicker
          bind:voiceId
          {voices}
          {recordings}
          {busy}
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
                    class="btn btn-ghost"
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
    {:else if canWrite}
      <button
        type="button"
        class="btn -ml-3 w-fit btn-ghost btn-sm"
        onclick={() => add(recordings?.some(entry => entry.voice_id === voiceId) ? 0 : voiceId)}
        {disabled}
      >
        <Plus
          aria-hidden="true"
          class="h-4 w-4"
        />
        Opname toevoegen
      </button>
    {/if}
  </div>
  {@render fieldMessages('audio', error)}
</fieldset>
