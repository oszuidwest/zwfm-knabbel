<script lang="ts">
  import { goto } from '$app/navigation'
  import { untrack } from 'svelte'
  import { getFieldErrors, notifyMutationError } from '#lib/api/client.js'
  import { storySchema, type StoryFormData } from '#lib/schemas/story.js'
  import {
    deleteStoriesIdAudioVoiceId,
    getStoriesId,
    getStoriesIdBulletins,
    postStoriesIdTts,
  } from '#lib/api/generated/sdk.gen.js'
  import { isStoryModified, saveTake, toStoryApiFormat, updateStory } from '#lib/api/stories.js'
  import { getAuthContext } from '#lib/stores/auth.svelte.js'
  import { toast } from '#lib/stores/toast.js'
  import { validateForm } from '#lib/utils/validation.js'
  import { deleteWithConfirm } from '#lib/utils/crud.js'
  import { formatDateTime, formatDuration, formatList } from '#lib/utils/format.js'
  import { rememberedVoice } from '#lib/utils/prefs.js'
  import { resolveInternalHref } from '#lib/utils/routes.js'
  import { FormActions, LoadErrorAlert, PageHeader } from '#lib/components/ui/index.js'
  import { CassetteTape, Eye, Podcast, TriangleAlert } from '#lib/components/icons.js'
  import ReadMode from '#lib/components/ReadMode.svelte'
  import WordPressLink from '#lib/components/WordPressLink.svelte'
  import { maskToWeekdays, type Bulletin, type StoryRecording } from '#lib/types/index.js'
  import StoryAudio from '../../StoryAudio.svelte'
  import StoryFields from '../../StoryFields.svelte'
  import type { PageData } from './$types'

  interface Props {
    data: PageData
  }

  let { data }: Props = $props()
  const auth = getAuthContext()

  let audioFile = $state<File | null>(null)
  // A take still being recorded would be lost by saving now.
  let recording = $state(false)
  let showReadMode = $state(false)

  // The page remounts this form for another story, so the state starts from the first data.
  const initial = untrack(() => data)
  const story = initial.story
  const path = { id: story.id }
  // The form saves every field, so any change made elsewhere since this revision stops a save.
  // Own audio raises it by one, here as in Babbel.
  let revision = story.revision
  let modified = $state(false)

  let form = $state<StoryFormData>({
    title: story.title ?? '',
    text: story.text ?? '',
    status: story.status ?? 'draft',
    start_date: story.start_date,
    end_date: story.end_date,
    weekdays: maskToWeekdays(story.weekdays ?? 127),
    is_breaking: story.is_breaking ?? false,
  })
  let errors = $state<Record<string, string>>({})
  let submitting = $state(false)
  let generating = $state(false)

  let voiceId = $state(rememberedVoice(initial.voices))
  let recordings = $state.raw(story.recordings)
  let audioVersion = $state(revision)
  // The text a recording made here was read from; the others have the text this page loaded.
  const recordedText = $state<Record<number, string>>({})
  let removeOutdated = $state(false)

  let bulletins = $state.raw<Bulletin[]>(initial.bulletins)
  let bulletinsTotal = $state(initial.bulletinsTotal)
  let loadingMore = $state(false)

  // New audio for the chosen voice replaces its recording, so that one is left out.
  const replacing = $derived(generating || (audioFile && !errors.audio))
  const outdated = $derived(
    recordings.filter(
      ({ voice_id }) =>
        (recordedText[voice_id] ?? story.text) !== form.text && !(replacing && voice_id === voiceId)
    )
  )
  const hasMoreBulletins = $derived(bulletins.length < bulletinsTotal)
  const canWrite = $derived(auth.can('stories', 'write'))
  const formDisabled = $derived(!canWrite || submitting || generating)

  async function loadMoreBulletins(): Promise<void> {
    if (loadingMore || !data.story.id) return
    loadingMore = true
    try {
      const res = await getStoriesIdBulletins({
        path,
        query: { limit: data.bulletinsPageSize, offset: bulletins.length },
      })
      bulletins = [...bulletins, ...res.data]
      bulletinsTotal = res.total
    } catch (err) {
      console.error('[stories] load more bulletins failed', err)
      toast.error('Kon meer bulletins niet laden')
    } finally {
      loadingMore = false
    }
  }

  function writeFailed(err: unknown, message: string): void {
    if (isStoryModified(err)) {
      modified = true
      return
    }
    errors = getFieldErrors(err)
    notifyMutationError(err, message)
  }

  /** After new audio: only Babbel knows its length. */
  async function refreshRecordings(): Promise<void> {
    audioVersion = ++revision
    recordings = (await getStoriesId({ path })).recordings
  }

  async function deleteRecording(voice_id: number): Promise<void> {
    await deleteStoriesIdAudioVoiceId({ path: { ...path, voice_id } })
    revision++
    recordings = recordings.filter(recording => recording.voice_id !== voice_id)
  }

  /** Saves the fields, and removes the outdated recordings when asked to. */
  async function saveStory(data: StoryFormData): Promise<void> {
    revision = await updateStory(story.id, toStoryApiFormat(data), revision)
    if (!removeOutdated) return
    for (const { voice_id } of outdated) await deleteRecording(voice_id)
    removeOutdated = false
  }

  async function handleSubmit(e: Event): Promise<void> {
    e.preventDefault()
    if (!canWrite) return
    if (recording) {
      toast.warning('Stop eerst de opname, dan kun je opslaan.')
      return
    }

    const result = validateForm(storySchema, form)
    if (!result.success) {
      errors = result.errors
      return
    }
    errors = {}

    submitting = true
    try {
      await saveStory(result.data)

      if (audioFile) {
        await saveTake(
          story.id,
          voiceId,
          audioFile,
          'Bericht bijgewerkt, maar audio upload mislukt'
        )
        // Uploaded, so leaving no longer asks.
        audioFile = null
      }

      toast.success('Bericht bijgewerkt')
      await goto(resolveInternalHref('/stories'))
    } catch (err) {
      writeFailed(err, 'Bijwerken mislukt')
    } finally {
      submitting = false
    }
  }

  async function uploadTake(file: File, readVoiceId: number): Promise<void> {
    await saveTake(story.id, readVoiceId, file)
    voiceId = readVoiceId
    recordedText[voiceId] = form.text
    // A later edit makes this take outdated too, and the box was not ticked for it.
    removeOutdated = false
    toast.success('Opname opgeslagen')
    await refreshRecordings()
  }

  const handleDeleteRecording = ({ voice_id, voice_name }: StoryRecording) =>
    deleteWithConfirm({
      name: `Opname van ${voice_name}`,
      deleteFn: () => deleteRecording(voice_id),
      successMessage: 'Opname verwijderd',
    })

  async function handleGenerateAudio(): Promise<void> {
    if (formDisabled) return

    const result = validateForm(storySchema, form)
    if (!result.success) {
      errors = result.errors
      toast.error('Controleer de velden')
      return
    }

    errors = {}
    generating = true
    try {
      await saveStory(result.data)
      // The page says that new audio replaces the voice's recording.
      await postStoriesIdTts({ path, query: { voice_id: voiceId, force: true } })
      recordedText[voiceId] = form.text
      await refreshRecordings()
      toast.success('Audio gegenereerd')
    } catch (err) {
      writeFailed(err, 'Audio genereren mislukt')
    } finally {
      generating = false
    }
  }
</script>

<div class="space-y-6">
  <PageHeader title={canWrite ? 'Bericht bewerken' : 'Bericht bekijken'}>
    {#snippet actions()}
      <div class="flex items-center gap-3">
        <WordPressLink story={data.story} />
        <button
          type="button"
          class="btn btn-outline"
          onclick={() => (showReadMode = true)}
          aria-label="Open leesmodus"
        >
          <CassetteTape
            aria-hidden="true"
            class="h-5 w-5"
          />
          Leesmodus
        </button>
      </div>
    {/snippet}
  </PageHeader>

  <div class="card bg-base-100">
    <div class="card-body">
      <form
        onsubmit={handleSubmit}
        class="space-y-6"
      >
        <StoryFields
          bind:form
          {errors}
          disabled={formDisabled}
        />

        <StoryAudio
          voices={data.voices}
          bind:voiceId
          bind:audioFile
          bind:recording
          {recordings}
          {audioVersion}
          {canWrite}
          disabled={formDisabled}
          {generating}
          error={errors.audio}
          ongenerate={handleGenerateAudio}
          ondelete={handleDeleteRecording}
        >
          {#if outdated.length}
            {@const one = outdated.length === 1}
            <div class="alert items-start alert-soft text-sm alert-warning text-base-content">
              <TriangleAlert
                aria-hidden="true"
                class="h-5 w-5 shrink-0 text-warning"
              />
              <div class="space-y-2">
                <p>
                  De tekst is aangepast. {one ? 'De opname' : 'De opnames'} van {formatList(
                    outdated.map(recording => recording.voice_name)
                  )}
                  {one ? 'heeft nog de oude tekst en kan' : 'hebben nog de oude tekst en kunnen'} in een
                  bulletin komen.
                </p>
                <label class="flex cursor-pointer items-center gap-2">
                  <input
                    type="checkbox"
                    class="checkbox checkbox-sm"
                    bind:checked={removeOutdated}
                    disabled={formDisabled}
                  />
                  Verwijder {one ? 'deze opname' : 'deze opnames'} bij opslaan
                </label>
              </div>
            </div>
          {/if}
        </StoryAudio>

        {#if modified}
          <LoadErrorAlert
            title="Bericht is intussen gewijzigd"
            error={{
              message:
                'Het bericht is aangepast nadat je het opende, bijvoorbeeld in WordPress. Je wijzigingen zijn niet opgeslagen.',
              hint: 'Kopieer je tekst als je die wilt bewaren en laad het bericht opnieuw.',
            }}
            onReload={() => location.reload()}
          />
        {/if}

        <FormActions
          cancelHref="/stories"
          {submitting}
          canSubmit={canWrite && !generating}
          forbidTooltip={canWrite ? 'Audio wordt gegenereerd…' : 'Geen rechten'}
        />
      </form>
    </div>
  </div>

  <div class="card bg-base-100">
    <div class="card-body">
      <h2 class="card-title">
        <Podcast
          aria-hidden="true"
          class="h-5 w-5"
        />
        Opgenomen in bulletins
        {#if bulletinsTotal > 0}
          <span class="text-sm font-normal text-base-content/60">({bulletinsTotal})</span>
        {/if}
      </h2>

      {#if bulletins.length === 0}
        <p class="text-sm text-base-content/60">
          Dit bericht is nog niet opgenomen in een bulletin.
        </p>
      {:else}
        <ul class="divide-y divide-base-200">
          {#each bulletins as bulletin (bulletin.id)}
            <li class="flex items-center justify-between gap-3 py-3">
              <div class="min-w-0">
                <div class="truncate font-medium">{bulletin.station_name}</div>
                <div class="flex flex-wrap items-center gap-2 text-sm text-base-content/60">
                  <span>{formatDateTime(bulletin.created_at)}</span>
                  <span>•</span>
                  <span>{formatDuration(bulletin.duration_seconds)}</span>
                  <span>•</span>
                  <span>{bulletin.story_count ?? 0} berichten</span>
                </div>
              </div>
              <a
                href={resolveInternalHref(`/bulletins/${bulletin.id}`)}
                class="btn btn-square btn-ghost btn-sm"
                aria-label="Open bulletin"
              >
                <Eye class="h-4 w-4" />
              </a>
            </li>
          {/each}
        </ul>

        {#if hasMoreBulletins}
          <div class="mt-4 flex justify-center">
            <button
              type="button"
              class="btn btn-outline btn-sm"
              onclick={loadMoreBulletins}
              disabled={loadingMore}
            >
              {loadingMore ? 'Laden…' : 'Meer laden'}
            </button>
          </div>
        {/if}
      {/if}
    </div>
  </div>
</div>

{#if showReadMode}
  <ReadMode
    text={form.text}
    onclose={() => (showReadMode = false)}
    record={canWrite
      ? {
          voices: data.voices,
          recordings,
          // Saving the form's audio later would overwrite a take saved here.
          hint: audioFile || recording ? 'Sla eerst de audio in het formulier op.' : undefined,
          onupload: uploadTake,
        }
      : undefined}
  />
{/if}
