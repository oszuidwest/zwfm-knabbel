/**
 * Rules for what happens to a recorded take, kept apart from the components so
 * they can be tested without a browser.
 */

/** The message shown when a form is saved while the microphone is still on. */
export const savingWhileRecordingMessage = 'Stop eerst de opname, dan kun je opslaan.'

/** A form may not be saved while a take is still being recorded: it would be lost. */
export function maySave(recorderBusy: boolean): boolean {
  return !recorderBusy
}

/** A discarded take is only cleared from the form when it is the one the form holds. */
export function afterDiscard(current: File | null, discarded: File): File | null {
  return current === discarded ? null : current
}

/** Story fields needed to decide about recording in read mode. */
export interface RecordableStory {
  title?: string
  voice_id?: number | null
  audio_file?: string
}

/**
 * Whether a take may be recorded for a story. Like the story form, a story
 * needs a voice, and an AI voice gets its audio generated rather than recorded.
 */
export function recordingHint(
  story: RecordableStory,
  voice: { elevenlabs_voice_id?: string | null } | undefined
): string {
  if (!story.voice_id) return 'Kies eerst de stem die in de opname te horen is.'
  if (voice?.elevenlabs_voice_id) {
    return 'Dit bericht heeft een AI-stem; de audio wordt gegenereerd, niet opgenomen.'
  }
  return ''
}

export interface UploadTakeSteps {
  upload: (file: File) => Promise<unknown>
  confirm: (message: string) => boolean
  onfailed: (error: unknown) => void
  onsaved: () => void | Promise<void>
}

/** Thrown when the user keeps the story's existing audio; the take stays. */
export class TakeKept extends Error {}

/**
 * Uploads a take as a story's audio. Existing audio is only replaced after
 * confirmation; a declined or failed upload throws, so the recorder keeps the
 * take for another try.
 */
export async function uploadTake(
  story: RecordableStory,
  file: File,
  steps: UploadTakeSteps
): Promise<void> {
  if (
    story.audio_file &&
    !steps.confirm(`"${story.title ?? 'Dit bericht'}" heeft al audio. Vervangen door deze opname?`)
  ) {
    throw new TakeKept()
  }
  try {
    await steps.upload(file)
  } catch (err) {
    steps.onfailed(err)
    throw err
  }
  await steps.onsaved()
}
