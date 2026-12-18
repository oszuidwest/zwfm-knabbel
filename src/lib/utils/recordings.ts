import { becomesStoryAudio, recordableVoices } from '#lib/session/queue.js'
import type { Recording, Voice } from '#lib/types/index.js'

/**
 * The select options for adding a recording: people whose take Babbel keeps as
 * their own recording. A take that would become the story audio (the story's
 * own voice, or any voice while the story has no audio) is the story form's
 * job. A voice that has a recording already says that it is replaced.
 */
export function recordingVoiceOptions(
  voices: readonly Voice[],
  recordings: readonly Recording[],
  audioUrl: string | undefined
): { value: string; label: string }[] {
  const story = {
    voice_id: recordings.find(recording => recording.is_story_voice)?.voice_id ?? null,
    audio_file: audioUrl ?? '',
  }
  const recorded = new Set(recordings.map(recording => recording.voice_id))
  return recordableVoices(voices)
    .filter(voice => !becomesStoryAudio(story, voice.id))
    .map(voice => ({
      value: String(voice.id),
      label: recorded.has(voice.id) ? `${voice.name} (vervangt opname)` : voice.name,
    }))
}
