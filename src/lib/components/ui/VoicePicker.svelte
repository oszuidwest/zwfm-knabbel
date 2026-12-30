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
    /** Records or generates the audio of the chosen voice. */
    children: Snippet
  }

  let {
    voiceId = $bindable(),
    voices,
    recordings = [],
    busy,
    disabled = false,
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
  <label class="flex items-center gap-3 text-sm font-medium">
    Opname door
    <select
      class="select w-40"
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
