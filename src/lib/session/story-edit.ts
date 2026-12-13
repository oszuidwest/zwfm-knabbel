import type { AuthStore } from '#lib/stores/auth.svelte.js'

/** Activating a story is a status change, which needs the right to edit stories. */
export function mayActivate(auth: Pick<AuthStore, 'can'>): boolean {
  return auth.can('stories', 'write')
}

/**
 * Saves a corrected story text, and only the text: a quick typo fix in a
 * session must not touch dates, voice or status. Rejects an empty text.
 */
export async function saveStoryText(
  storyId: number,
  text: string,
  put: (storyId: number, body: { text: string }) => Promise<unknown>
): Promise<string> {
  const trimmed = text.trim()
  if (!trimmed) throw new Error('De tekst mag niet leeg zijn.')
  await put(storyId, { text: trimmed })
  return trimmed
}
