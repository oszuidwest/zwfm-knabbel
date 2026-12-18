import type { Recording, Voice } from '#lib/types/index.js'

export interface RecordingVoiceOption {
  id: number
  name: string
  /** The voice has a recording already, which a new one replaces. */
  replaces: boolean
}

/**
 * The voices a recording can be added for: people, not AI voices, and not the
 * story's own voice, whose recording is the story audio and is made with the
 * story form itself.
 */
export function recordingVoiceOptions(
  voices: readonly Voice[],
  recordings: readonly Recording[]
): RecordingVoiceOption[] {
  const storyVoice = recordings.find(recording => recording.is_story_voice)?.voice_id
  const recorded = new Set(recordings.map(recording => recording.voice_id))
  return voices
    .filter(voice => !voice.elevenlabs_voice_id && voice.id !== storyVoice)
    .map(voice => ({ id: voice.id, name: voice.name, replaces: recorded.has(voice.id) }))
}
