export type SessionAction = 'record' | 'retake' | 'next' | 'previous' | 'stop' | 'play'

/**
 * Maps a key to a session action. Presenter clickers send PageDown and PageUp,
 * so those step through the stories like the arrow keys. Space is left alone:
 * it still scrolls a text that did not fit. Typing in a field or working in a
 * dialog never counts. Enter records even with a button focused: the caller
 * prevents the default, so the button is not pressed as well.
 */
export function sessionAction(event: KeyboardEvent): SessionAction | null {
  // A held key repeats; only the first press counts, or holding Enter would
  // start and stop takes, and holding an arrow would race through stories.
  if (event.repeat) return null
  if (event.altKey || event.ctrlKey || event.metaKey) return null
  const target = event.target as HTMLElement | null
  // Leave dialogs on top of the session, such as the text editor, alone.
  if (target?.closest?.('dialog:not([data-session])') || isTextEntry(target)) return null

  switch (event.key) {
    case 'Enter':
      return 'record'
    case 'r':
    case 'R':
      return 'retake'
    case 'ArrowRight':
    case 'PageDown':
      return 'next'
    case 'ArrowLeft':
    case 'PageUp':
      return 'previous'
    case 'Escape':
      return 'stop'
    case 'p':
    case 'P':
      return 'play'
    default:
      return null
  }
}

function isTextEntry(target: HTMLElement | null): boolean {
  if (target?.tagName === 'TEXTAREA' || target?.tagName === 'SELECT') return true
  if (target?.tagName === 'INPUT') {
    const { type } = target as HTMLInputElement
    return !['button', 'checkbox', 'radio', 'range', 'submit', 'reset'].includes(type)
  }
  return !!target?.isContentEditable
}
