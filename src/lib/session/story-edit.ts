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
