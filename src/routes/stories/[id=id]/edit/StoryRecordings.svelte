<script lang="ts">
  import {
    deleteStoriesIdRecordingsVoiceId,
    getStoriesIdRecordings,
    postStoriesIdRecordingsVoiceId,
  } from '#lib/api/generated/sdk.gen.js'
  import { ApiError, getMediaUrl, notifyMutationError } from '#lib/api/client.js'
  import { AUDIO_ACCEPT } from '#lib/audio/upload.js'
  import { toast } from '#lib/stores/toast.js'
  import { AudioLines, Trash2 } from '#lib/components/icons.js'
  import { AudioPlayer } from '#lib/components/ui/index.js'
  import AudioRecorder from '#lib/components/ui/AudioRecorder.svelte'
  import { recordingVoiceOptions } from '#lib/utils/recordings.js'
  import type { Recording, Voice } from '#lib/types/index.js'

  interface Props {
    storyId: number
    /** The story audio's URL; the list loads again when it changes. */
    audioUrl: string | undefined
    voices: Voice[]
    canWrite: boolean
  }

  let { storyId, audioUrl, voices, canWrite }: Props = $props()

  let recordings = $state.raw<Recording[]>([])
  let loading = $state(true)
  let loadFailed = $state(false)
  // A Babbel without recordings per voice does not know the route.
  let unsupported = $state(false)
  let voiceId = $state('')
  let uploading = $state(false)
  let fileInput = $state<HTMLInputElement | null>(null)

  const options = $derived(recordingVoiceOptions(voices, recordings))
  const chosen = $derived(options.find(option => String(option.id) === voiceId))

  async function load(): Promise<void> {
    try {
      recordings = (await getStoriesIdRecordings({ path: { id: storyId } })).data
      loadFailed = false
    } catch (err) {
      unsupported = err instanceof ApiError && err.status === 404
      loadFailed = true
    } finally {
      loading = false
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
    if (voice.replaces && !confirm(`${voice.name} heeft al een opname. Vervangen?`)) {
      throw new Error('Kept the existing recording')
    }
    uploading = true
    try {
      await postStoriesIdRecordingsVoiceId({
        path: { id: storyId, voice_id: voice.id },
        body: { audio: file },
      })
      toast.success(`Opname van ${voice.name} opgeslagen`)
      await load()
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
    if (file) await upload(file).catch(() => {})
  }

  async function remove(recording: Recording): Promise<void> {
    if (!confirm(`De opname van ${recording.voice_name} verwijderen?`)) return
    try {
      await deleteStoriesIdRecordingsVoiceId({
        path: { id: storyId, voice_id: recording.voice_id },
      })
      toast.success('Opname verwijderd')
      await load()
    } catch (err) {
      notifyMutationError(err, 'Verwijderen mislukt')
    }
  }
</script>

{#if !unsupported}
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

      {#if loading}
        <span class="loading loading-spinner"></span>
      {:else if loadFailed}
        <p class="text-sm text-error">Opnames laden mislukt.</p>
      {:else if recordings.length === 0}
        <p class="text-sm text-base-content/60">Er zijn nog geen opnames.</p>
      {:else}
        <ul class="flex flex-col gap-2">
          {#each recordings as recording (recording.voice_id)}
            <li class="flex flex-wrap items-center gap-3">
              <AudioPlayer
                src={getMediaUrl(recording.audio_url)}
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

      <!-- Without story audio, a take of any voice would become it; that is the story form's job. -->
      {#if canWrite && audioUrl && !loadFailed && options.length > 0}
        <div class="flex flex-col gap-3 border-t border-base-300 pt-4">
          <label class="flex flex-col gap-1">
            <span class="text-sm font-medium">Opname toevoegen voor</span>
            <select
              class="select w-full max-w-xs"
              bind:value={voiceId}
              disabled={uploading}
            >
              <option value="">Kies een stem</option>
              {#each options as option (option.id)}
                <option value={String(option.id)}>
                  {option.name}{option.replaces ? ' (vervangt opname)' : ''}
                </option>
              {/each}
            </select>
          </label>
          {#if chosen}
            <AudioRecorder
              onsave={upload}
              saveLabel="Opslaan als opname van {chosen.name}"
              disabled={uploading}
            >
              <button
                type="button"
                class="link text-sm disabled:pointer-events-none disabled:opacity-50"
                onclick={() => fileInput?.click()}
                disabled={uploading}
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
{/if}
