import type { StoryFilters } from '#lib/api/stories.js'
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
    return { problem: `${voice.name} is een AI-stem; de audio daarvan wordt gegenereerd.` }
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
 * The stories a voice still has to record: not expired, so a newsreader can
 * also read ahead the stories that start later. Other voices' stories only
 * matter to a station that reads in one voice.
 */
export function queueFilter(
  voiceId: number,
  today: string,
  { otherVoices }: { otherVoices: boolean }
): NonNullable<StoryFilters['filter']> {
  return {
    needs_recording_by: voiceId,
    status: { in: 'draft,active' },
    end_date: { gte: today },
    ...(otherVoices ? {} : { voice_id: voiceId }),
  }
}

/**
 * The stories a voice still has to record in reading order: breaking news
 * first, then the voice's own stories, then by the date they start airing,
 * oldest first.
 */
export function buildQueue(stories: readonly Story[], voiceId: number): Story[] {
  const own = (story: Story) => Number(story.voice_id === voiceId)
  return [...stories].sort(
    (a, b) =>
      Number(b.is_breaking) - Number(a.is_breaking) ||
      own(b) - own(a) ||
      a.start_date.localeCompare(b.start_date) ||
      a.id - b.id
  )
}
