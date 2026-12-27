import {
  deleteStoriesIdRecordingsVoiceId,
  patchStoriesId,
  postStoriesIdAudio,
  postStoriesIdRecordingsVoiceId,
  putStoriesId,
} from './generated/sdk.gen'
import type {
  GetStoriesData,
  MessageResponse,
  PostStoriesData,
  Story,
  StoryUpdate,
} from './generated/types.gen'
import { ApiError, getUploadFailure } from './client'
import type { StoryFormData } from '#lib/schemas/story.js'
import { toast } from '#lib/stores/toast.js'
import { weekdaysToMask } from '#lib/types/index.js'
import { toNumberOrNull } from '#lib/utils/form.js'

export type StoryFilters = NonNullable<GetStoriesData['query']>
export type StoryCreateInput = PostStoriesData['body']

export const toStoryApiFormat = (data: StoryFormData): StoryCreateInput => ({
  title: data.title,
  text: data.text,
  voice_id: toNumberOrNull(data.voice_id),
  status: data.status,
  start_date: data.start_date,
  end_date: data.end_date,
  weekdays: weekdaysToMask(data.weekdays),
  is_breaking: data.is_breaking,
})

// Babbel releases up to v1.4.0 have no story revision, so the generated Story type lacks it.
export const revisionOf = (story: Story & { revision?: number }): number | undefined =>
  story.revision

/** Babbel answers 412 when the story changed since the revision a write sent. */
export const isStoryModified = (err: unknown): boolean =>
  err instanceof ApiError && err.status === 412

/**
 * Saves the story only while it still has this revision, and returns its new revision.
 * Without a revision, from a Babbel before story revisions, the write is unconditional.
 */
export async function updateStory(
  id: number,
  body: StoryUpdate,
  revision: number | undefined
): Promise<number | undefined> {
  const headers = revision === undefined ? undefined : { 'If-Match': `"${revision}"` }
  return revisionOf(await putStoriesId({ path: { id }, body, headers }))
}

/**
 * Audio uploads and TTS answer with the revision they gave the story. It counts only when it
 * is one above ours: a bigger step means another write landed in between, so the old
 * revision stays and the next save stops. Babbel up to v1.4.0 answers without a revision.
 */
export const revisionAfterAudio = (
  revision: number | undefined,
  answer: MessageResponse & { revision?: number }
): number | undefined =>
  revision !== undefined && answer.revision === revision + 1 ? answer.revision : revision

/** Saves a voice's own recording; it raises the story's revision as new audio does. */
export async function saveRecording(
  id: number,
  voiceId: number,
  file: File,
  revision: number | undefined
): Promise<number | undefined> {
  const path = { id, voice_id: voiceId }
  return revisionAfterAudio(
    revision,
    await postStoriesIdRecordingsVoiceId({ path, body: { audio: file } })
  )
}

/** Removes a voice's own recording; that raises the story's revision too. */
export async function deleteRecording(
  id: number,
  voiceId: number,
  revision: number | undefined
): Promise<number | undefined> {
  return revisionAfterAudio(
    revision,
    await deleteStoriesIdRecordingsVoiceId({ path: { id, voice_id: voiceId } })
  )
}

/** Babbel restores and sets a draft status in one transaction, so a draft never airs. */
export const restoreStory = (id: number, asDraft: boolean) =>
  patchStoriesId({
    path: { id },
    body: asDraft ? { deleted_at: '', status: 'draft' } : { deleted_at: '' },
  })

/** Saves a take from read mode; a declined or failed upload throws, so the recorder keeps the take. */
export async function saveTake(
  file: File,
  story: { id: number; title: string; hasAudio: boolean; voiceId?: number }
): Promise<MessageResponse> {
  if (story.hasAudio && !confirm(`"${story.title}" heeft al audio. Vervangen door deze opname?`)) {
    throw new Error('Bestaande audio behouden')
  }
  try {
    return await postStoriesIdAudio({
      path: { id: story.id },
      query: { voice_id: story.voiceId },
      body: { audio: file },
    })
  } catch (err) {
    const reason = getUploadFailure(err)
    if (reason) toast.error(`Opname opslaan mislukt: ${reason}`)
    throw err
  }
}
