import { getStoriesId, patchStoriesId, postStoriesIdAudio, putStoriesId } from './generated/sdk.gen'
import type { GetStoriesData, PostStoriesData, StoryUpdate } from './generated/types.gen'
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
export const revisionOf = (story: object): number | undefined =>
  (story as { revision?: number }).revision

/** Babbel answers 412 when the story changed since the revision a write sent. */
export const isStoryModified = (err: unknown): boolean =>
  err instanceof ApiError && err.status === 412

/**
 * Saves the story only while it still has revision, and returns its new revision.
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
 * Runs an audio upload or TTS, which raise the revision without returning it, and
 * returns the revision to save with next. The new one is taken only when the story
 * still had ours before the write, so a change made elsewhere still stops that save.
 */
export async function revisionAfter(
  id: number,
  revision: number | undefined,
  write: () => Promise<unknown>
): Promise<number | undefined> {
  if (revision === undefined) {
    await write()
    return undefined
  }
  const read = () => getStoriesId({ path: { id } }).then(revisionOf, () => undefined)
  const before = await read()
  await write()
  return before === revision ? ((await read()) ?? revision) : revision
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
): Promise<void> {
  if (story.hasAudio && !confirm(`"${story.title}" heeft al audio. Vervangen door deze opname?`)) {
    throw new Error('Bestaande audio behouden')
  }
  try {
    await postStoriesIdAudio({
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
