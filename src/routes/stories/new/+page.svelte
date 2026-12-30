<script lang="ts">
  import { goto } from '$app/navigation'
  import { getFieldErrors, getUploadFailure, notifyMutationError } from '#lib/api/client.js'
  import { storySchema, type StoryFormData } from '#lib/schemas/story.js'
  import {
    postStories,
    postStoriesIdAudio,
    postStoriesIdTts,
    putStoriesId,
  } from '#lib/api/generated/sdk.gen.js'
  import { toStoryApiFormat } from '#lib/api/stories.js'
  import { getAuthContext } from '#lib/stores/auth.svelte.js'
  import { toast } from '#lib/stores/toast.js'
  import { validateForm } from '#lib/utils/validation.js'
  import { toLocalDateString } from '#lib/utils/format.js'
  import { resolveInternalHref } from '#lib/utils/routes.js'
  import { FormActions, PageHeader } from '#lib/components/ui/index.js'
  import { allWeekdaysTrue } from '#lib/types/index.js'
  import StoryFields from '../StoryFields.svelte'

  let { data } = $props()
  const auth = getAuthContext()
  let audioFile = $state<File | null>(null)
  // A take still being recorded would be lost by saving now.
  let recording = $state(false)
  // Set once the story is created, so saving again after a failed upload updates it.
  let storyId: number | undefined

  const today = toLocalDateString()
  const nextMonth = toLocalDateString(new Date(Date.now() + 30 * 24 * 60 * 60 * 1000))

  let form = $state<StoryFormData>({
    title: '',
    text: '',
    voice_id: '',
    status: 'draft',
    start_date: today,
    end_date: nextMonth,
    weekdays: allWeekdaysTrue(),
    is_breaking: false,
  })

  const selectedVoice = $derived(data.voices.find(voice => String(voice.id) === form.voice_id))

  let errors = $state<Record<string, string>>({})
  let submitting = $state(false)
  let generating = $state(false)
  const canWrite = $derived(auth.can('stories', 'write'))
  const formDisabled = $derived(!canWrite || submitting || generating)

  async function handleSubmit(e: Event): Promise<void> {
    e.preventDefault()
    await saveStory(false)
  }

  async function saveStory(generateAudio: boolean): Promise<void> {
    if (formDisabled) return
    if (recording) {
      toast.warning('Stop eerst de opname, dan kun je opslaan.')
      return
    }
    if (generateAudio && !selectedVoice?.elevenlabs_voice_id) return

    const result = validateForm(storySchema, form)
    if (!result.success) {
      errors = result.errors
      return
    }

    errors = {}

    generating = generateAudio
    submitting = !generateAudio

    try {
      const body = toStoryApiFormat(result.data)
      // As on the edit page, new audio carries its voice, so a retry leaves it out of the PUT.
      const { voice_id, ...rest } = body
      if (storyId) {
        await putStoriesId({ path: { id: storyId }, body: audioFile ? rest : body })
      } else {
        storyId = (await postStories({ body })).id
      }

      if (generateAudio) {
        try {
          await postStoriesIdTts({ path: { id: storyId } })
          toast.success('Bericht en audio aangemaakt')
        } catch (err) {
          notifyMutationError(err, 'Bericht aangemaakt, maar audio genereren mislukt')
        }
        await goto(resolveInternalHref(`/stories/${storyId}/edit`))
        return
      }

      if (audioFile) {
        try {
          await postStoriesIdAudio({
            path: { id: storyId },
            query: { voice_id: voice_id ?? undefined },
            body: { audio: audioFile },
          })
        } catch (err) {
          const reason = getUploadFailure(err)
          if (reason) {
            toast.warning(`Bericht aangemaakt, maar audio upload mislukt: ${reason}`)
          }
          // Keep the form and its audio, so saving again retries the upload.
          return
        }
        // Uploaded, so leaving no longer asks.
        audioFile = null
      }

      toast.success('Bericht aangemaakt')
      await goto(resolveInternalHref('/stories'))
    } catch (err) {
      errors = getFieldErrors(err)
      notifyMutationError(err, 'Opslaan mislukt')
    } finally {
      submitting = false
      generating = false
    }
  }
</script>

<div class="space-y-6">
  <PageHeader
    title="Nieuw bericht"
    subtitle="Maak een nieuw nieuwsbericht aan"
  />

  <div class="card bg-base-100">
    <div class="card-body">
      <form
        onsubmit={handleSubmit}
        class="space-y-6"
      >
        <StoryFields
          bind:form
          bind:audioFile
          canRecord={canWrite}
          bind:recording
          {errors}
          voices={data.voices}
          {selectedVoice}
          mode="create"
          {generating}
          disabled={formDisabled}
          ongenerate={() => saveStory(true)}
        />

        <FormActions
          cancelHref="/stories"
          {submitting}
          canSubmit={canWrite && !generating}
          forbidTooltip={canWrite ? 'Audio wordt gegenereerd…' : 'Geen rechten'}
        />
      </form>
    </div>
  </div>
</div>
