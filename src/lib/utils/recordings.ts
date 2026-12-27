import { recordableVoices } from '#lib/session/queue.js'
import type { Recording, Voice } from '#lib/types/index.js'

/**
 * The select options for adding a recording: people whose take Babbel keeps as
 * their own recording. That needs story audio in a voice; a take of that voice,
 * or of any voice while there is none, becomes the story audio, which is the
 * story form's job. A voice that has a recording already says it is replaced.
 * The voice of a take that still waits for its save stays, also once it reads
 * the story, so the take is not lost.
 */
export function recordingVoiceOptions(
  voices: readonly Voice[],
  recordings: readonly Recording[],
  waiting?: number
): { value: string; label: string }[] {
  const storyVoice = recordings.find(recording => recording.is_story_voice)?.voice_id
  if (storyVoice === undefined) return []
  const recorded = new Set(recordings.map(recording => recording.voice_id))
  return recordableVoices(voices)
    .filter(voice => voice.id !== storyVoice || voice.id === waiting)
    .map(voice => ({
      value: String(voice.id),
      label: recorded.has(voice.id) ? `${voice.name} (vervangt opname)` : voice.name,
    }))
}
