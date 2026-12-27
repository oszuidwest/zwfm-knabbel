import type { Story, Voice } from '#lib/types/index.js'

/** Voices a person can record for: an AI voice gets its audio generated instead. */
export function recordableVoices(voices: readonly Voice[]): Voice[] {
  return voices.filter(voice => !voice.elevenlabs_voice_id)
}

/**
 * The stories a voice still has to record, in reading order: breaking news
 * first, then by the date they start airing, oldest first. Stories with audio,
 * in the trash, expired, or past their end date are left out.
 */
export function buildQueue(stories: readonly Story[], voiceId: number, today: string): Story[] {
  return stories
    .filter(
      story =>
        story.voice_id === voiceId &&
        !story.audio_file &&
        !story.deleted_at &&
        story.status !== 'expired' &&
        story.end_date >= today
    )
    .sort(
      (a, b) =>
        Number(b.is_breaking) - Number(a.is_breaking) ||
        a.start_date.localeCompare(b.start_date) ||
        a.id - b.id
    )
}
