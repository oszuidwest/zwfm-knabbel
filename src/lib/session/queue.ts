import type { Session, Story, Voice } from '#lib/types/index.js'

/** Voices a person can record for: an AI voice gets its audio generated instead. */
export function recordableVoices(voices: readonly Voice[]): Voice[] {
  return voices.filter(voice => !voice.elevenlabs_voice_id)
}

/** The voice the signed-in user reads with, or why they cannot read with one. */
export function sessionVoice(
  user: Pick<Session, 'voice_id'> | null | undefined,
  voices: readonly Voice[]
): { voice?: Voice; problem: string } {
  const voice = voices.find(candidate => candidate.id === user?.voice_id)
  if (!voice) {
    return { problem: 'Je account is nog niet aan een stem gekoppeld. Vraag een beheerder daarom.' }
  }
  if (voice.elevenlabs_voice_id) {
    return { voice, problem: `${voice.name} is een AI-stem; de audio daarvan wordt gegenereerd.` }
  }
  return { voice, problem: '' }
}

/**
 * Whether Babbel makes a take of this voice the story audio, as it does for
 * the story's own voice and for a story without audio (or whose audio has no
 * voice); any other take becomes the voice's own recording.
 */
export function becomesStoryAudio(
  story: Pick<Story, 'voice_id' | 'audio_file'>,
  voiceId: number
): boolean {
  return story.voice_id === voiceId || !story.audio_file || story.voice_id == null
}

/**
 * The stories Babbel says a voice still has to record, in reading order:
 * breaking news first, then the voice's own stories, then by the date they
 * start airing, oldest first. Other voices' stories are only for stations
 * that read a bulletin in one voice; without those they are left out.
 */
export function buildQueue(
  stories: readonly Story[],
  voiceId: number,
  { otherVoices }: { otherVoices: boolean }
): Story[] {
  const own = (story: Story) => Number(story.voice_id === voiceId)
  return stories
    .filter(story => otherVoices || own(story))
    .sort(
      (a, b) =>
        Number(b.is_breaking) - Number(a.is_breaking) ||
        own(b) - own(a) ||
        a.start_date.localeCompare(b.start_date) ||
        a.id - b.id
    )
}
