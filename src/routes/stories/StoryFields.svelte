<script lang="ts">
  import type { StoryFormData } from '#lib/schemas/story.js'
  import { toSelectOptions } from '#lib/utils/form.js'
  import { noVoiceUploadHint, statusOptions } from '#lib/utils/labels.js'
  import AudioRecorder from '#lib/components/ui/AudioRecorder.svelte'
  import { AUDIO_ACCEPT } from '#lib/audio/upload.js'
  import {
    AIAudioField,
    BreakingToggle,
    TextInput,
    TextareaInput,
    SelectInput,
    FormField,
    fieldA11y,
    WeekdayCheckboxGroup,
  } from '#lib/components/ui/index.js'
  import type { Voice } from '#lib/types/index.js'

  interface Props {
    form: StoryFormData
    audioFile: File | null
    errors: Record<string, string>
    voices: Voice[]
    selectedVoice: Voice | undefined
    mode: 'create' | 'edit'
    generating: boolean
    disabled: boolean
    /** The saved audio of the story being edited. */
    audioUrl?: string
    /** Whether the user may record or upload audio. */
    canRecord?: boolean
    /** True while the microphone is in use; the page must not save then. */
    recording?: boolean
    ongenerate: () => void
  }

  let {
    form = $bindable(),
    audioFile = $bindable(),
    errors,
    voices,
    selectedVoice,
    mode,
    generating,
    disabled,
    audioUrl,
    canRecord = false,
    recording = $bindable(false),
    ongenerate,
  }: Props = $props()

  let fileInput = $state<HTMLInputElement | null>(null)
  let pickedFile = $state<File | null>(null)
  // Bumped to remount the recorder and file input, which drops the take and empties the input.
  let recorderKey = $state(0)

  // A picked file, or none on a cleared voice, replaces any take.
  function replaceAudio(file: File | null): void {
    audioFile = pickedFile = file
    recorderKey++
  }

  // A take is the story's audio as soon as it stops, and is uploaded on save like a picked file.
  function useTake(file: File): void {
    audioFile = file
    pickedFile = null
  }

  const voiceOptions = $derived(toSelectOptions(voices))
  const audioError = $derived(mode === 'edit' ? errors.audio : undefined)
  const audioLocked = $derived(disabled || !form.voice_id)
  const audioHint = $derived(form.voice_id ? undefined : noVoiceUploadHint)

  function setVoiceId(value: string | null | undefined): void {
    form.voice_id = value ?? ''
    if (!form.voice_id || selectedVoice?.elevenlabs_voice_id) replaceAudio(null)
  }
</script>

<TextInput
  id="title"
  label="Titel"
  bind:value={form.title}
  error={errors.title}
  placeholder="Titel van het bericht"
  {disabled}
/>

<TextareaInput
  id="text"
  label="Tekst"
  bind:value={form.text}
  error={errors.text}
  placeholder="De tekst die wordt voorgelezen"
  rows={8}
  {disabled}
/>

<div class="grid grid-cols-1 gap-6 md:grid-cols-2">
  <SelectInput
    id="voice_id"
    label="Stem"
    bind:value={() => form.voice_id, setVoiceId}
    options={voiceOptions}
    error={errors.voice_id}
    emptyOption="Geen stem geselecteerd"
    disabled={disabled || recording}
  />

  <FormField
    id="status"
    label="Status"
    error={errors.status}
  >
    <div class="join w-full">
      <select
        id="status"
        {...fieldA11y('status', errors.status)}
        class={['select join-item flex-1', errors.status && 'select-error']}
        bind:value={form.status}
        {disabled}
      >
        {#each statusOptions as option (option.value)}
          <option value={option.value}>{option.label}</option>
        {/each}
      </select>
      <BreakingToggle
        bind:checked={form.is_breaking}
        {disabled}
      />
    </div>
  </FormField>
</div>

<div class="grid grid-cols-1 gap-6 md:grid-cols-2">
  <TextInput
    id="start_date"
    label="Startdatum"
    type="date"
    bind:value={form.start_date}
    error={errors.start_date}
    {disabled}
  />

  <TextInput
    id="end_date"
    label="Einddatum"
    type="date"
    bind:value={form.end_date}
    error={errors.end_date}
    {disabled}
  />
</div>

<WeekdayCheckboxGroup
  bind:value={form.weekdays}
  {disabled}
/>

{#if selectedVoice?.elevenlabs_voice_id}
  <AIAudioField
    voiceName={selectedVoice.name}
    {mode}
    {generating}
    {disabled}
    {audioUrl}
    {ongenerate}
  />
{:else}
  <fieldset class="fieldset">
    <legend class="fieldset-legend text-base font-medium">Audio</legend>

    {#if audioUrl && !audioFile}
      <audio
        controls
        preload="metadata"
        src={audioUrl}
        class="mb-2 w-full"
        aria-label="Huidige audio"
      >
        Je browser ondersteunt geen audio weergave.
      </audio>
    {/if}

    {#if canRecord}
      {#key recorderKey}
        <AudioRecorder
          autoUse
          ontake={useTake}
          ondiscard={() => (audioFile = null)}
          bind:pending={recording}
          disabled={audioLocked}
        >
          <button
            type="button"
            class="link text-sm disabled:pointer-events-none disabled:opacity-50"
            {...fieldA11y('audio', audioError, audioHint)}
            onclick={() => fileInput?.click()}
            disabled={audioLocked}
          >
            Bestand uploaden
          </button>
          {#if pickedFile}
            <span class="text-sm text-base-content/70">{pickedFile.name}</span>
          {/if}
        </AudioRecorder>

        <input
          bind:this={fileInput}
          type="file"
          accept={AUDIO_ACCEPT}
          class="hidden"
          onchange={e => replaceAudio(e.currentTarget.files?.[0] ?? null)}
        />
      {/key}
    {/if}

    {#if audioError}
      <p
        id="audio-error"
        class="fieldset-label text-sm leading-relaxed text-error"
      >
        {audioError}
      </p>
    {/if}
    {#if canRecord && audioHint}
      <p
        id="audio-hint"
        class="fieldset-label text-sm leading-relaxed text-base-content/70"
      >
        {audioHint}
      </p>
    {/if}
  </fieldset>
{/if}
