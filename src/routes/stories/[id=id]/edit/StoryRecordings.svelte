<script lang="ts">
  import { getStoriesIdRecordings } from '#lib/api/generated/sdk.gen.js'
  import { getMediaUrl, notifyMutationError } from '#lib/api/client.js'
  import { deleteRecording, saveRecording } from '#lib/api/stories.js'
  import { AUDIO_ACCEPT, audioFileProblem } from '#lib/audio/upload.js'
  import { toast } from '#lib/stores/toast.js'
  import { AudioLines, Trash2 } from '#lib/components/icons.js'
  import { AudioPlayer, SelectInput } from '#lib/components/ui/index.js'
  import AudioRecorder from '#lib/components/ui/AudioRecorder.svelte'
  import { deleteWithConfirm } from '#lib/utils/crud.js'
  import { recordingVoiceOptions } from '#lib/utils/recordings.js'
  import type { Recording, Voice } from '#lib/types/index.js'

  interface Props {
    storyId: number
    /** The story audio's URL; the list loads again when it changes. */
    audioUrl: string | undefined
    /** Called when a save replaced the story audio; the form then shows it again. */
    onstoryaudio: () => void
    voices: Voice[]
    canWrite: boolean
    /** The story revision the form saves over; every change here raises it. */
    revision: number | undefined
  }

  let {
    storyId,
    audioUrl,
    onstoryaudio,
    voices,
    canWrite,
    revision = $bindable(),
  }: Props = $props()

  let recordings = $state.raw<Recording[]>([])
  // Babbel keeps a voice's audio URL when its recording is replaced.
  let loads = $state(0)
  let status = $state<'loading' | 'ready' | 'failed'>('loading')
  let voiceId = $state('')
  // A take being recorded or waiting for its save keeps the voice it is for.
  let pending = $state(false)
  let uploading = $state(false)
  let fileInput = $state<HTMLInputElement | null>(null)

  const options = $derived(
    recordingVoiceOptions(voices, recordings, pending ? Number(voiceId) : undefined)
  )
  const chosen = $derived(
    options.some(option => option.value === voiceId)
      ? voices.find(voice => String(voice.id) === voiceId)
      : undefined
  )

  async function load(): Promise<void> {
    try {
      recordings = (await getStoriesIdRecordings({ path: { id: storyId } })).data
      loads++
      status = 'ready'
    } catch {
      status = 'failed'
    }
  }

  // New story audio changes the list: it can take the place of a voice's recording.
  $effect(() => {
    void audioUrl
    void load()
  })

  async function upload(file: File): Promise<void> {
    const voice = chosen
    if (!voice) return
    const replaces = recordings.find(recording => recording.voice_id === voice.id)
    if (replaces && !confirm(`${voice.name} heeft al een opname. Vervangen?`)) {
      throw new Error('Kept the existing recording')
    }
    uploading = true
    try {
      revision = await saveRecording(storyId, voice.id, file, revision)
      toast.success(`Opname van ${voice.name} opgeslagen`)
      // A waiting take's voice may read the story by now; its take then becomes the story audio.
      if (replaces?.is_story_voice) onstoryaudio()
      else await load()
    } catch (err) {
      notifyMutationError(err, 'Opname opslaan mislukt')
      throw err
    } finally {
      uploading = false
    }
  }

  async function uploadFile(input: HTMLInputElement): Promise<void> {
    const file = input.files?.[0]
    input.value = ''
    if (!file) return
    const problem = audioFileProblem(file)
    if (problem) toast.warning(problem)
    else await upload(file).catch(() => {})
  }

  function remove(recording: Recording): Promise<void> {
    return deleteWithConfirm({
      name: `opname van ${recording.voice_name}`,
      deleteFn: async () => {
        revision = await deleteRecording(storyId, recording.voice_id, revision)
      },
      onSuccess: load,
      successMessage: 'Opname verwijderd',
    })
  }
</script>

<div class="card bg-base-100">
  <div class="card-body gap-4">
    <h2 class="card-title">
      <AudioLines
        aria-hidden="true"
        class="h-5 w-5"
      />
      Opnames per stem
    </h2>
    <p class="text-sm text-base-content/60">
      Een zender die niet mengt, laat het hele bulletin door één stem lezen en gebruikt dan de
      opname van die stem.
    </p>

    {#if status === 'loading'}
      <span class="loading loading-spinner"></span>
    {:else if status === 'failed'}
      <p class="text-sm text-error">Opnames laden mislukt.</p>
    {:else if recordings.length === 0}
      <p class="text-sm text-base-content/60">Er zijn nog geen opnames.</p>
    {:else}
      <ul class="flex flex-col gap-2">
        {#each recordings as recording (recording.voice_id)}
          <li class="flex flex-wrap items-center gap-3">
            <AudioPlayer
              src={getMediaUrl(`${recording.audio_url}?v=${loads}`)}
              duration={recording.duration_seconds}
              label="Opname van {recording.voice_name}"
              size="sm"
            />
            <span class="font-medium">{recording.voice_name}</span>
            {#if recording.is_story_voice}
              <span class="badge badge-outline badge-sm">audio van het bericht</span>
            {:else if canWrite}
              <button
                type="button"
                class="btn btn-ghost btn-sm"
                onclick={() => remove(recording)}
                aria-label="Opname van {recording.voice_name} verwijderen"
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
    {/if}

    {#if canWrite && status === 'ready' && options.length > 0}
      <div class="flex flex-col gap-3 border-t border-base-300 pt-4">
        <SelectInput
          id="recording_voice"
          label="Opname toevoegen voor"
          bind:value={voiceId}
          {options}
          placeholder="Kies een stem"
          disabled={uploading || pending}
        />
        {#if chosen}
          <AudioRecorder
            bind:pending
            onsave={upload}
            saveLabel="Opslaan als opname van {chosen.name}"
            disabled={uploading}
          >
            <button
              type="button"
              class="link text-sm disabled:pointer-events-none disabled:opacity-50"
              onclick={() => fileInput?.click()}
              disabled={uploading || pending}
            >
              Bestand uploaden
            </button>
          </AudioRecorder>
          <input
            bind:this={fileInput}
            type="file"
            accept={AUDIO_ACCEPT}
            class="hidden"
            onchange={e => uploadFile(e.currentTarget)}
          />
        {/if}
      </div>
    {/if}
  </div>
</div>
