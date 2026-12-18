<script
  module
  lang="ts"
>
  import { patchStoriesId, postStoriesIdRecordingsVoiceId } from '#lib/api/generated/sdk.gen.js'
  import { describeUploadFailure } from '#lib/session/failure.js'
  import { holdTabLock } from '#lib/session/tabs.js'
  import { openTakeStore, type TakeStore } from '#lib/session/take-store.js'
  import { UploadQueue } from '#lib/session/uploads.js'

  let tabUploads: Promise<{ store: TakeStore; queue: UploadQueue }> | undefined

  /**
   * One upload queue per tab, kept across visits to this page: it goes on
   * uploading after the page is left, and a later visit shows what it does and
   * keeps the newest take of a story last.
   */
  function openTabUploads(): Promise<{ store: TakeStore; queue: UploadQueue }> {
    return (tabUploads ??= openTakeStore().then(store => {
      holdTabLock()
      const queue = new UploadQueue(store, {
        // Babbel makes the take the story audio or the voice's own recording.
        upload: (storyId, voiceId, file) =>
          postStoriesIdRecordingsVoiceId({
            path: { id: storyId, voice_id: voiceId },
            body: { audio: file },
          }),
        activate: storyId => patchStoriesId({ path: { id: storyId }, body: { status: 'active' } }),
        describe: describeUploadFailure,
      })
      return { store, queue }
    }))
  }
</script>

<script lang="ts">
  import { onDestroy, onMount } from 'svelte'
  import { getStories, getStoriesId, getStoriesIdRecordings } from '#lib/api/generated/sdk.gen.js'
  import { ApiError, getAllPages } from '#lib/api/client.js'
  import { toast } from '#lib/stores/toast.js'
  import { Mic, RefreshCw, Trash2, Upload } from '#lib/components/icons.js'
  import { PageHeader } from '#lib/components/ui/index.js'
  import { browserEnvironment, Recorder } from '#lib/audio/recorder.js'
  import { assessLeftover, leftoverTakes, type LeftoverAssessment } from '#lib/session/leftover.js'
  import {
    becomesStoryAudio,
    buildQueue,
    recordableVoices,
    sessionVoice,
  } from '#lib/session/queue.js'
  import { COUNTDOWN_KEY, DEVICE_KEY, readPref, writePref } from '#lib/utils/prefs.js'
  import { liveTabIds, TAB_ID } from '#lib/session/tabs.js'
  import type { PendingTake } from '#lib/session/take-store.js'
  import type { UploadItem } from '#lib/session/uploads.js'
  import { formatDateTime, toLocalDateString } from '#lib/utils/format.js'
  import { confirmLeave, resolveInternalHref } from '#lib/utils/routes.js'
  import type { Recording, Story, Voice } from '#lib/types/index.js'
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

  const voices = $derived(recordableVoices(data.voices))
  // A newsreader reads with the voice of their account; an admin without one may pick one.
  const own = $derived(sessionVoice(data.account, data.voices))
  const mayChoose = $derived(!own.voice && data.account?.role === 'admin')

  /** Takes of earlier sessions may be another newsreader's on a shared computer. */
  function takeLabel(take: PendingTake): string {
    const name = data.voices.find(candidate => candidate.id === take.voiceId)?.name
    return `${take.storyTitle} (${name ?? 'onbekende stem'})`
  }

  // Opened for the whole session, so a take starts the moment it is asked for
  // and the meter moves between takes.
  const recorder = new Recorder(browserEnvironment(), peak => reader?.sync(peak))

  function syncUploads(): void {
    if (!uploads) return
    counts = uploads.counts
    unprotected = uploads.unprotected
    failedItems = uploads.items.filter(item => item.status === 'failed')
    // Per story, for the voice reading now: another voice's take is another recording.
    uploadStatus = new Map(
      uploads.items
        .filter(item => item.take.voiceId === voice?.id)
        .map(item => [item.take.storyId, item.status])
    )
  }

  onMount(() => {
    let disposed = false
    void openTabUploads().then(async ({ store: opened, queue }) => {
      if (disposed) return
      persistent = opened.persistent
      uploads = queue
      queue.forgetSettled()
      queue.onchange = syncUploads
      syncUploads()
      // Takes of a tab that is still open are that tab's business.
      const live = await liveTabIds()
      leftover = leftoverTakes(await opened.list(), TAB_ID, live, id => queue.isQueued(id))
      newSession()
    })
    return () => {
      disposed = true
      if (uploads?.onchange === syncUploads) uploads.onchange = () => {}
    }
  })

  onDestroy(() => recorder.dispose())

  // Takes are kept in the browser until uploaded, but leaving still asks while
  // uploads run, while a take exists only in memory, or while sound is recorded
  // (a countdown keeps none yet).
  confirmLeave(
    'Er zijn nog opnames die niet zijn opgeslagen. Pagina verlaten?',
    () =>
      counts.busy > 0 ||
      unprotected > 0 ||
      ['recording', 'stopping', 'recorded'].includes(recorder.state)
  )

  $effect(() => writePref(COUNTDOWN_KEY, countdown ? '1' : ''))

  async function assessLeftovers(): Promise<void> {
    assessing = true
    try {
      assessments = await Promise.all(
        leftover.map(async take => {
          let story: Story | null = null
          let recordings: Recording[] = []
          try {
            story = await getStoriesId({ path: { id: take.storyId } })
            // Only a take that does not become the story audio is checked against the recordings.
            if (!take.uploaded && !story.deleted_at && !becomesStoryAudio(story, take.voiceId)) {
              recordings = (await getStoriesIdRecordings({ path: { id: take.storyId } })).data
            }
          } catch (err) {
            if (!(err instanceof ApiError && err.status === 404)) throw err
          }
          return assessLeftover(take, story, recordings)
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
  }

  async function uploadLeftover(assessment: LeftoverAssessment): Promise<void> {
    if (!uploads) return
    await uploads.adopt({ ...assessment.take, activate: assessment.activate })
    settleLeftover(assessment.take)
  }

  async function discardLeftover(take: PendingTake): Promise<void> {
    await uploads?.discard(take.id)
    settleLeftover(take)
  }

  async function uploadSafeLeftovers(): Promise<void> {
    for (const assessment of assessments ?? []) {
      if (assessment.kind === 'safe') await uploadLeftover(assessment)
    }
  }

  /**
   * Back to the first screen. It loads the queue of the account's voice at
   * once, unless takes of an earlier session need a look first: the
   * microphone check would cover them.
   */
  function newSession(): void {
    phase = 'voice'
    voice = own.voice
    if (voice && !leftover.length && !counts.failed) void chooseVoice(voice)
  }

  async function chooseVoice(chosen: Voice): Promise<void> {
    voice = chosen
    syncUploads()
    loading = true
    empty = false
    const today = toLocalDateString()
    try {
      const candidates = await getAllPages(page =>
        getStories({
          query: {
            ...page,
            filter: {
              needs_recording_by: chosen.id,
              status: { in: 'draft,active' },
              start_date: { lte: today },
              end_date: { gte: today },
              // Other voices' stories only matter to a station that reads in one voice.
              ...(data.otherVoices ? {} : { voice_id: chosen.id }),
            },
            sort: 'start_date:asc,id:asc',
          },
        })
      )
      stories = buildQueue(candidates, chosen.id)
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
              <strong>{takeLabel(assessment.take)}</strong>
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
    {@render uploadProblems()}
    {#if mayChoose && voices.length > 0}
      <h2 class="text-lg font-semibold">Voor welke stem neem je in deze sessie op?</h2>
      <div class="flex flex-wrap gap-2">
        {#each voices as option (option.id)}
          <button
            type="button"
            class={['btn', option.id === voice?.id ? 'btn-primary' : 'btn-outline']}
            onclick={() => chooseVoice(option)}
            disabled={loading}
          >
            {option.name}
          </button>
        {/each}
      </div>
    {:else if own.problem}
      <p
        class="text-base-content/80"
        role="status"
      >
        {mayChoose
          ? 'Er is nog geen stem zonder AI om mee in te spreken. Voeg die eerst toe bij Stemmen.'
          : own.problem}
      </p>
    {/if}
    {#if loading}
      <span class="loading loading-spinner"></span>
    {:else if empty}
      <p
        class="text-base-content/70"
        role="status"
      >
        Er zijn geen berichten die {voice?.name} nog moet inspreken.
      </p>
    {/if}
    {#if !loading && voice && !mayChoose}
      <!-- A reader without voice buttons loads again here: after leftovers, a failure or an empty queue. -->
      <button
        type="button"
        class="btn w-fit btn-outline"
        onclick={() => voice && chooseVoice(voice)}
      >
        <RefreshCw
          aria-hidden="true"
          class="h-4 w-4"
        />
        Berichten laden
      </button>
    {/if}
  </section>
{:else if phase === 'check' && voice}
  <div class="fixed inset-0 z-40 overflow-y-auto bg-black px-5 py-10 text-white">
    <!-- The voice is no longer chosen on screen, so say which one the takes are for. -->
    <p class="mx-auto mb-2 max-w-xl text-white/70">Je spreekt in als {voice.name}.</p>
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
    {unprotected}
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
    {@render uploadProblems()}
    <div class="flex flex-wrap gap-2">
      <button
        type="button"
        class="btn btn-outline"
        onclick={newSession}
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

{#snippet uploadProblems()}
  {#if failedItems.length > 0}
    <ul class="flex flex-col gap-2 text-sm">
      {#each failedItems as item (item.take.id)}
        <li class="flex flex-wrap items-center gap-2">
          <span class="min-w-0 flex-1">
            <strong>{takeLabel(item.take)}</strong>: {item.take.error}
            {#if item.take.permanent}<span class="text-base-content/60">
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
    {#if failedItems.some(item => !item.take.permanent)}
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
{/snippet}
