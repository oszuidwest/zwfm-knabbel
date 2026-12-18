<script lang="ts">
  import { onDestroy, onMount } from 'svelte'
  import {
    getStories,
    getStoriesId,
    patchStoriesId,
    postStoriesIdAudio,
  } from '#lib/api/generated/sdk.gen.js'
  import { ApiError, getAllPages } from '#lib/api/client.js'
  import { toast } from '#lib/stores/toast.js'
  import { Mic, RefreshCw, Trash2, Upload } from '#lib/components/icons.js'
  import { PageHeader } from '#lib/components/ui/index.js'
  import { browserEnvironment, Recorder } from '#lib/audio/recorder.js'
  import { describeUploadFailure } from '#lib/session/failure.js'
  import { assessLeftover, leftoverTakes, type LeftoverAssessment } from '#lib/session/leftover.js'
  import { buildQueue, recordableVoices } from '#lib/session/queue.js'
  import { COUNTDOWN_KEY, DEVICE_KEY, VOICE_KEY, readPref, writePref } from '#lib/session/prefs.js'
  import { holdTabLock, liveTabIds, TAB_ID } from '#lib/session/tabs.js'
  import { openTakeStore, type PendingTake, type TakeStore } from '#lib/session/take-store.js'
  import { UploadQueue, type UploadItem } from '#lib/session/uploads.js'
  import { formatDateTime, toLocalDateString } from '#lib/utils/format.js'
  import { confirmLeave, resolveInternalHref } from '#lib/utils/routes.js'
  import type { Story, Voice } from '#lib/types/index.js'
  import MicCheck from './MicCheck.svelte'
  import SessionReader from './SessionReader.svelte'

  let { data } = $props()

  type Phase = 'voice' | 'check' | 'reading' | 'summary'

  let phase = $state<Phase>('voice')
  let voice = $state.raw<Voice | undefined>()
  let stories = $state<Story[]>([])
  let loading = $state(false)
  let empty = $state(false)
  let deviceId = $state(readPref(DEVICE_KEY))
  let countdown = $state(readPref(COUNTDOWN_KEY) === '1')
  let persistent = $state(true)
  let counts = $state({ saved: 0, failed: 0, busy: 0 })
  let unprotected = $state(0)
  let failedItems = $state.raw<UploadItem[]>([])
  let uploadStatus = $state.raw(new Map<number, UploadItem['status']>())
  let uploads = $state.raw<UploadQueue | null>(null)
  let leftover = $state.raw<PendingTake[]>([])
  let assessments = $state.raw<LeftoverAssessment[] | null>(null)
  let assessing = $state(false)
  let reader = $state<SessionReader | null>(null)
  let recorderUnsaved = $state(false)

  let store: TakeStore | null = null

  const voices = $derived(recordableVoices(data.voices))
  const rememberedVoiceId = Number(readPref(VOICE_KEY)) || undefined

  // Kept open for the whole session, so a take starts the moment it is asked
  // for and the meter moves between takes.
  const recorder = new Recorder(
    browserEnvironment(),
    peak => {
      // Sound kept so far; a countdown keeps none yet.
      recorderUnsaved = ['recording', 'stopping', 'recorded'].includes(recorder.state)
      reader?.sync(peak)
    },
    { keepOpen: true }
  )

  function syncUploads(): void {
    if (!uploads) return
    counts = uploads.counts
    unprotected = uploads.unprotected
    failedItems = uploads.items.filter(item => item.status === 'failed')
    uploadStatus = new Map(uploads.items.map(item => [item.take.storyId, item.status]))
    reader?.sync()
  }

  onMount(() => {
    let disposed = false
    holdTabLock()
    void openTakeStore().then(async opened => {
      if (disposed) return
      store = opened
      persistent = opened.persistent
      uploads = new UploadQueue(
        opened,
        {
          upload: (storyId, voiceId, file) =>
            postStoriesIdAudio({
              path: { id: storyId },
              query: { voice_id: voiceId },
              body: { audio: file },
            }),
          activate: storyId =>
            patchStoriesId({ path: { id: storyId }, body: { status: 'active' } }),
          describe: describeUploadFailure,
        },
        syncUploads
      )
      // Takes of a tab that is still open are that tab's business.
      leftover = leftoverTakes(await opened.list(), TAB_ID, await liveTabIds())
    })
    return () => {
      disposed = true
    }
  })

  onDestroy(() => recorder.dispose())

  // Takes are kept in the browser until uploaded, but leaving still asks while
  // uploads run, while a take exists only in memory, or while recording.
  confirmLeave(
    'Er zijn nog opnames die niet zijn opgeslagen. Pagina verlaten?',
    () => counts.busy > 0 || unprotected > 0 || recorderUnsaved
  )

  async function assessLeftovers(): Promise<void> {
    assessing = true
    try {
      assessments = await Promise.all(
        leftover.map(async take => {
          let story: Story | null = null
          try {
            story = await getStoriesId({ path: { id: take.storyId } })
          } catch (err) {
            if (!(err instanceof ApiError && err.status === 404)) throw err
          }
          return assessLeftover(take, story)
        })
      )
    } catch {
      toast.error('Kon de berichten van de vorige sessie niet controleren')
    } finally {
      assessing = false
    }
  }

  function settleLeftover(take: PendingTake): void {
    leftover = leftover.filter(candidate => candidate.id !== take.id)
    assessments = assessments?.filter(assessment => assessment.take.id !== take.id) ?? null
    if (leftover.length === 0) assessments = null
  }

  async function uploadLeftover(assessment: LeftoverAssessment): Promise<void> {
    if (!uploads) return
    await uploads.adopt({ ...assessment.take, activate: assessment.activate })
    settleLeftover(assessment.take)
  }

  async function discardLeftover(take: PendingTake): Promise<void> {
    await store?.delete(take.id).catch(() => {})
    settleLeftover(take)
  }

  async function uploadSafeLeftovers(): Promise<void> {
    for (const assessment of assessments ?? []) {
      if (assessment.kind === 'safe') await uploadLeftover(assessment)
    }
  }

  async function chooseVoice(chosen: Voice): Promise<void> {
    voice = chosen
    writePref(VOICE_KEY, String(chosen.id))
    loading = true
    empty = false
    try {
      const candidates = await getAllPages(page =>
        getStories({
          query: {
            ...page,
            filter: { voice_id: chosen.id, has_audio: false },
            sort: 'start_date:asc,id:asc',
          },
        })
      )
      stories = buildQueue(candidates, chosen.id, toLocalDateString())
      empty = stories.length === 0
      if (!empty) phase = 'check'
    } catch {
      toast.error('Berichten laden mislukt')
    } finally {
      loading = false
    }
  }

  // Called from the click on "Begin": opening the microphone there is what
  // Safari needs to let audio run.
  function startReading(): void {
    void recorder.open(deviceId || undefined)
    phase = 'reading'
  }

  function endSession(): void {
    recorder.close()
    phase = 'summary'
  }

  const kindLabels: Record<LeftoverAssessment['kind'], string> = {
    safe: 'Klaar om te uploaden',
    changed: 'Gewijzigd',
    gone: 'Bestaat niet meer',
    failed: 'Geweigerd',
  }
</script>

<PageHeader
  title="Inspreken"
  subtitle={voice ? voice.name : 'Spreek je berichten achter elkaar in'}
/>

{#if leftover.length > 0 && uploads && phase !== 'reading'}
  <section
    class="mt-4 alert flex-col items-stretch alert-warning"
    role="alert"
  >
    <div class="flex flex-wrap items-center justify-between gap-2">
      <span>
        {leftover.length}
        {leftover.length === 1
          ? 'opname uit een vorige sessie is'
          : 'opnames uit een vorige sessie zijn'} nog niet geüpload.
      </span>
      {#if !assessments}
        <button
          type="button"
          class="btn btn-sm"
          onclick={assessLeftovers}
          disabled={assessing}
        >
          {#if assessing}<span class="loading loading-sm loading-spinner"></span>{/if}
          Bekijken
        </button>
      {:else if assessments.some(assessment => assessment.kind === 'safe')}
        <button
          type="button"
          class="btn btn-sm"
          onclick={uploadSafeLeftovers}
        >
          Alle veilige uploaden
        </button>
      {/if}
    </div>
    {#if assessments}
      <ul class="flex flex-col gap-2">
        {#each assessments as assessment (assessment.take.id)}
          <li
            class="flex flex-wrap items-center gap-2 rounded-box bg-base-100 p-2 text-base-content"
          >
            <div class="min-w-0 flex-1">
              <strong>{assessment.take.storyTitle}</strong>
              <span class="text-sm text-base-content/60">
                · opgenomen {formatDateTime(new Date(assessment.take.createdAt).toISOString())}
                · {kindLabels[assessment.kind]}
              </span>
              {#if assessment.reason}
                <p class="text-sm">{assessment.reason}</p>
              {/if}
            </div>
            {#if assessment.kind !== 'gone'}
              <button
                type="button"
                class="btn btn-primary btn-sm"
                onclick={() => uploadLeftover(assessment)}
              >
                <Upload
                  aria-hidden="true"
                  class="h-4 w-4"
                />
                {assessment.kind === 'safe' ? 'Uploaden' : 'Toch uploaden'}
              </button>
            {/if}
            <button
              type="button"
              class="btn btn-ghost btn-sm"
              onclick={() => discardLeftover(assessment.take)}
            >
              <Trash2
                aria-hidden="true"
                class="h-4 w-4"
              />
              Weggooien
            </button>
          </li>
        {/each}
      </ul>
    {/if}
  </section>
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
      onstart={startReading}
    />
  </div>
{:else if phase === 'reading' && uploads && voice}
  <SessionReader
    bind:this={reader}
    bind:stories
    bind:countdown
    {uploads}
    {recorder}
    voiceId={voice.id}
    {uploadStatus}
    {deviceId}
    onfinish={endSession}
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
      <ul class="flex flex-col gap-2 text-sm">
        {#each failedItems as item (item.take.id)}
          <li class="flex flex-wrap items-center gap-2">
            <span class="min-w-0 flex-1">
              <strong>{item.take.storyTitle}</strong>: {item.error}
              {#if item.permanent}<span class="text-base-content/60">
                  (opnieuw proberen helpt niet)
                </span>{/if}
            </span>
            <button
              type="button"
              class="btn btn-ghost btn-xs"
              onclick={() => uploads?.discard(item.take.id)}
            >
              <Trash2
                aria-hidden="true"
                class="h-3 w-3"
              />
              Weggooien
            </button>
          </li>
        {/each}
      </ul>
      {#if failedItems.some(item => !item.permanent)}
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
    {/if}
    {#if unprotected > 0}
      <p class="text-sm text-warning">
        {unprotected}
        {unprotected === 1 ? 'opname staat' : 'opnames staan'} alleen in dit venster. Sluit het niet voordat
        {unprotected === 1 ? 'hij is' : 'ze zijn'} geüpload.
      </p>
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
