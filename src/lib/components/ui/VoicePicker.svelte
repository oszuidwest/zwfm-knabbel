<script lang="ts">
  import type { Snippet } from 'svelte'
  import type { StoryRecording, Voice } from '#lib/types/index.js'
  import { VOICE_KEY, writePref } from '#lib/utils/prefs.js'

  interface Props {
    /** Zero while no voice is chosen. */
    voiceId: number
    voices: Voice[]
    /** What the story already has, one recording per voice. */
    recordings?: StoryRecording[]
    /** A recording runs or waits to be saved, so it needs the room and a human voice. */
    busy: boolean
    disabled?: boolean
    /** Shows the label on screen too, for where nothing around the list says what it is for. */
    showLabel?: boolean
    /** Records or generates the audio of the chosen voice. */
    children: Snippet
  }

  let {
    voiceId = $bindable(),
    voices,
    recordings = [],
    busy,
    disabled = false,
    showLabel = false,
    children,
  }: Props = $props()

  const replacesId = $props.id()
  const replaces = $derived(recordings.find(recording => recording.voice_id === voiceId))

  function choose(id: number): void {
    voiceId = id
    writePref(VOICE_KEY, String(id))
  }
</script>

<div class="flex flex-wrap items-center gap-3">
  <label class="flex flex-wrap items-center gap-3">
    <span class={['text-sm font-medium', !showLabel && 'sr-only']}>Opname door</span>
    <select
      class="select w-56"
      bind:value={() => voiceId, choose}
      aria-describedby={replaces ? replacesId : undefined}
      {disabled}
    >
      <option
        value={0}
        disabled
      >
        Kies een stem
      </option>
      {#each voices as voice (voice.id)}
        {#if !busy || !voice.elevenlabs_voice_id}
          <option value={voice.id}>
            {voice.name}{voice.elevenlabs_voice_id ? ' (AI-stem)' : ''}
          </option>
        {/if}
      {/each}
    </select>
  </label>
  <div
    id={replacesId}
    role="status"
    class="contents"
  >
    {#if replaces}
      <p class={['basis-full text-sm text-base-content/70', !busy && 'order-last']}>
        {replaces.voice_name} heeft al een opname. Een nieuwe komt daarvoor in de plaats.
      </p>
    {/if}
  </div>
  <div class={[busy && 'basis-full']}>
    {@render children()}
  </div>
</div>
