<script lang="ts">
  import { onMount } from 'svelte'
  import { getStories, patchStoriesId, postStoriesIdAudio } from '#lib/api/generated/sdk.gen.js'
  import { getUploadFailure } from '#lib/api/client.js'
  import { getAuthContext } from '#lib/stores/auth.svelte.js'
  import { toast } from '#lib/stores/toast.js'
  import { Mic, RefreshCw } from '#lib/components/icons.js'
  import { PageHeader } from '#lib/components/ui/index.js'
  import { buildQueue, recordableVoices } from '#lib/session/queue.js'
  import { COUNTDOWN_KEY, DEVICE_KEY, VOICE_KEY, readPref, writePref } from '#lib/session/prefs.js'
  import { mayActivate } from '#lib/session/story-edit.js'
  import { openTakeStore } from '#lib/session/take-store.js'
  import { UploadQueue, type UploadItem } from '#lib/session/uploads.js'
  import { toLocalDateString } from '#lib/utils/format.js'
  import { resolveInternalHref } from '#lib/utils/routes.js'
  import type { Story, Voice } from '#lib/types/index.js'
  import MicCheck from './MicCheck.svelte'
  import SessionReader from './SessionReader.svelte'

  let { data } = $props()
  const auth = getAuthContext()

  type Phase = 'voice' | 'check' | 'reading' | 'summary'

  let phase = $state<Phase>('voice')
  let voice = $state.raw<Voice | undefined>()
  let stories = $state<Story[]>([])
  let loading = $state(false)
  let empty = $state(false)
  let deviceId = $state(readPref(DEVICE_KEY))
  let countdown = $state(readPref(COUNTDOWN_KEY) === '1')
  let leftover = $state(0)
  let persistent = $state(true)
  let counts = $state({ saved: 0, failed: 0, busy: 0 })
  let failedItems = $state.raw<UploadItem[]>([])
  let uploadStatus = $state.raw(new Map<number, UploadItem['status']>())
  let uploads = $state.raw<UploadQueue | null>(null)

  const voices = $derived(recordableVoices(data.voices))
  const rememberedVoiceId = Number(readPref(VOICE_KEY)) || undefined
  const canActivate = $derived(mayActivate(auth))

  function syncUploads(): void {
    if (!uploads) return
    counts = uploads.counts
    failedItems = uploads.items.filter(item => item.status === 'failed')
    uploadStatus = new Map(uploads.items.map(item => [item.take.storyId, item.status]))
  }

  onMount(() => {
    let disposed = false
    void openTakeStore().then(async store => {
      if (disposed) return
      persistent = store.persistent
      uploads = new UploadQueue(
        store,
        {
          upload: (storyId, file) =>
            postStoriesIdAudio({ path: { id: storyId }, body: { audio: file } }),
          activate: storyId =>
            patchStoriesId({ path: { id: storyId }, body: { status: 'active' } }),
          describe: err => getUploadFailure(err) ?? 'Upload mislukt',
        },
        syncUploads
      )
      leftover = (await store.list()).length
    })
    return () => {
      disposed = true
    }
  })

  // Takes are kept in the browser until uploaded, but a closing tab still asks
  // while uploads run or the reader is recording.
  $effect(() => {
    if (counts.busy === 0 && phase !== 'reading') return
    const warn = (event: BeforeUnloadEvent) => event.preventDefault()
    window.addEventListener('beforeunload', warn)
    return () => window.removeEventListener('beforeunload', warn)
  })

  async function resumeLeftover(): Promise<void> {
    if (!uploads) return
    const count = await uploads.resume()
    leftover = 0
    toast.info(`${count} ${count === 1 ? 'opname wordt' : 'opnames worden'} alsnog geüpload`)
  }

  async function chooseVoice(chosen: Voice): Promise<void> {
    voice = chosen
    writePref(VOICE_KEY, String(chosen.id))
    loading = true
    empty = false
    try {
      const response = await getStories({
        query: {
          filter: { voice_id: chosen.id, has_audio: false },
          sort: 'start_date:asc,id:asc',
          limit: 100,
        },
      })
      stories = buildQueue(response.data, chosen.id, toLocalDateString())
      empty = stories.length === 0
      if (!empty) phase = 'check'
    } catch {
      toast.error('Berichten laden mislukt')
    } finally {
      loading = false
    }
  }
</script>

<PageHeader
  title="Inspreken"
  subtitle={voice ? voice.name : 'Spreek je berichten achter elkaar in'}
/>

{#if leftover > 0 && uploads}
  <div
    class="mt-4 alert alert-warning"
    role="alert"
  >
    <span>
      {leftover}
      {leftover === 1 ? 'opname uit een vorige sessie is' : 'opnames uit een vorige sessie zijn'} nog
      niet geüpload.
    </span>
    <button
      type="button"
      class="btn btn-sm"
      onclick={resumeLeftover}
    >
      Nu uploaden
    </button>
  </div>
{/if}

{#if !persistent}
  <p class="mt-4 text-sm text-warning">
    Deze browser bewaart opnames niet tussen sessies. Laat het venster open tot alles is geüpload.
  </p>
{/if}

{#if phase === 'voice'}
  <section class="mt-6 flex max-w-xl flex-col gap-4">
    <h2 class="text-xl font-semibold">Wie ben je?</h2>
    {#if voices.length === 0}
      <p class="text-base-content/70">
        Er zijn geen stemmen om voor op te nemen. Stemmen met een AI-stem krijgen hun audio
        gegenereerd.
      </p>
    {:else}
      <div class="flex flex-wrap gap-2">
        {#each voices as option (option.id)}
          <button
            type="button"
            class={['btn', option.id === rememberedVoiceId ? 'btn-primary' : 'btn-outline']}
            onclick={() => chooseVoice(option)}
            disabled={loading}
          >
            {option.name}
          </button>
        {/each}
      </div>
    {/if}
    {#if loading}
      <span class="loading loading-spinner"></span>
    {:else if empty}
      <p
        class="text-base-content/70"
        role="status"
      >
        {voice?.name} heeft geen berichten zonder audio om in te spreken.
      </p>
    {/if}
  </section>
{:else if phase === 'check'}
  <div class="fixed inset-0 z-40 overflow-y-auto bg-black px-5 py-10 text-white">
    <MicCheck
      bind:deviceId
      bind:countdown
      onstart={() => (phase = 'reading')}
    />
  </div>
{:else if phase === 'reading' && uploads}
  <SessionReader
    bind:stories
    bind:countdown
    {uploads}
    {uploadStatus}
    {canActivate}
    {deviceId}
    onfinish={() => (phase = 'summary')}
  />
{:else if phase === 'summary'}
  <section
    class="mt-6 flex max-w-xl flex-col gap-4"
    aria-live="polite"
  >
    <h2 class="text-xl font-semibold">Sessie klaar</h2>
    <p class="text-lg">
      {counts.saved} opgeslagen, {counts.failed} mislukt{#if counts.busy > 0}, {counts.busy} nog bezig{/if}
    </p>
    {#if failedItems.length > 0}
      <ul class="list-inside list-disc text-sm">
        {#each failedItems as item (item.take.id)}
          <li><strong>{item.take.storyTitle}</strong>: {item.error}</li>
        {/each}
      </ul>
      <button
        type="button"
        class="btn w-fit btn-warning"
        onclick={() => uploads?.retryFailed()}
      >
        <RefreshCw
          aria-hidden="true"
          class="h-4 w-4"
        />
        Mislukte opnieuw proberen
      </button>
    {/if}
    <div class="flex flex-wrap gap-2">
      <button
        type="button"
        class="btn btn-outline"
        onclick={() => {
          phase = 'voice'
          voice = undefined
        }}
      >
        <Mic
          aria-hidden="true"
          class="h-4 w-4"
        />
        Nieuwe sessie
      </button>
      <a
        class="btn btn-primary"
        href={resolveInternalHref('/stories')}
      >
        Naar de berichten
      </a>
    </div>
  </section>
{/if}
