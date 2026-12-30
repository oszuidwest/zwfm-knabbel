import {
  getStoriesId,
  patchStoriesId,
  postStoriesIdAudioVoiceId,
  putStoriesId,
} from './generated/sdk.gen'
import type {
  GetStoriesData,
  PostStoriesData,
  StoryRecording,
  StoryUpdate,
} from './generated/types.gen'
import { ApiError, getUploadFailure } from './client'
import type { StoryFormData } from '#lib/schemas/story.js'
import { toast } from '#lib/stores/toast.js'
import { weekdaysToMask } from '#lib/types/index.js'

export type StoryFilters = NonNullable<GetStoriesData['query']>
export type StoryCreateInput = PostStoriesData['body']

/** Leaves out voice_id: every upload and TTS names its voice, and Babbel keeps the default it has. */
export const toStoryApiFormat = (data: StoryFormData): StoryCreateInput => ({
  title: data.title,
  text: data.text,
  status: data.status,
  start_date: data.start_date,
  end_date: data.end_date,
  weekdays: weekdaysToMask(data.weekdays),
  is_breaking: data.is_breaking,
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

/**
 * Reads the recordings after one write to them, and the revision the next save may send. One
 * step up is that write. After a bigger step someone else wrote too, so the old revision stays
 * and the save stops.
 */
export async function reloadRecordings(
  id: number,
  revision: number
): Promise<{ recordings: StoryRecording[]; revision: number }> {
  const story = await getStoriesId({ path: { id } })
  return {
    recordings: story.recordings,
    revision: story.revision === revision + 1 ? story.revision : revision,
  }
}

/** Babbel restores and sets a draft status in one transaction, so a draft never airs. */
export const restoreStory = (id: number, asDraft: boolean) =>
  patchStoriesId({
    path: { id },
    body: asDraft ? { deleted_at: '', status: 'draft' } : { deleted_at: '' },
  })

/**
 * Saves a take from read mode as the voice's recording of the story, in place of an earlier one.
 * A failed upload throws, so the recorder keeps the take.
 */
export async function saveTake(id: number, voiceId: number, file: File): Promise<void> {
  try {
    await postStoriesIdAudioVoiceId({ path: { id, voice_id: voiceId }, body: { audio: file } })
  } catch (err) {
    const reason = getUploadFailure(err)
    if (reason) toast.error(`Opname opslaan mislukt: ${reason}`)
    throw err
  }
}
