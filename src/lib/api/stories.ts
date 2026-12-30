import { patchStoriesId, postStoriesIdAudioVoiceId, putStoriesId } from './generated/sdk.gen'
import type { GetStoriesData, PostStoriesData, StoryUpdate } from './generated/types.gen'
import { ApiError, getUploadFailure } from './client'
import type { StoryFormData } from '#lib/schemas/story.js'
import { toast } from '#lib/stores/toast.js'
import { weekdaysToMask } from '#lib/types/index.js'

export type StoryFilters = NonNullable<GetStoriesData['query']>
export type StoryCreateInput = PostStoriesData['body']

/** Leaves out voice_id: every upload and TTS names its voice, and Babbel keeps the default it has. */
export const toStoryApiFormat = (data: StoryFormData): StoryCreateInput => ({
  ...data,
  weekdays: weekdaysToMask(data.weekdays),
})

/** Babbel answers 412 when the story changed since the revision a write sent. */
export const isStoryModified = (err: unknown): boolean =>
  err instanceof ApiError && err.status === 412

/** Saves the story only while it still has this revision, and returns its new revision. */
export async function updateStory(
  id: number,
  body: StoryUpdate,
  revision: number
): Promise<number> {
  const headers = { 'If-Match': `"${revision}"` }
  return (await putStoriesId({ path: { id }, body, headers })).revision
}

/** Babbel restores and sets a draft status in one transaction, so a draft never airs. */
export const restoreStory = (id: number, asDraft: boolean) =>
  patchStoriesId({
    path: { id },
    body: asDraft ? { deleted_at: '', status: 'draft' } : { deleted_at: '' },
  })

/**
 * Uploads the voice's recording of the story, in place of an earlier one. A failure is shown
 * after the failed text and thrown, so the caller keeps the audio for another try.
 */
export async function saveTake(
  id: number,
  voiceId: number,
  file: File,
  failed = 'Opname opslaan mislukt'
): Promise<void> {
  try {
    await postStoriesIdAudioVoiceId({ path: { id, voice_id: voiceId }, body: { audio: file } })
  } catch (err) {
    const reason = getUploadFailure(err)
    if (reason) toast.error(`${failed}: ${reason}`)
    if (err instanceof ApiError) err.notified = true
    throw err
  }
}
