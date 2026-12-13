/** Broadcast reading pace, in words per minute. */
export const WORDS_PER_MINUTE = 150

export function countWords(text: string | undefined | null): number {
  return text?.trim().split(/\s+/).filter(Boolean).length ?? 0
}

/** How long reading the text aloud takes at broadcast pace, in whole seconds. */
export function estimateReadingSeconds(text: string | undefined | null): number {
  return Math.ceil((countWords(text) / WORDS_PER_MINUTE) * 60)
}
