/** Choices this browser remembers for the next recording. */
export const DEVICE_KEY = 'knabbel.recorder.deviceId'
export const VOICE_KEY = 'knabbel.recorder.voiceId'

/** Reads a remembered choice; private windows and blocked storage just forget. */
export function readPref(key: string): string {
  try {
    return globalThis.localStorage?.getItem(key) ?? ''
  } catch {
    return ''
  }
}

export function writePref(key: string, value: string): void {
  try {
    globalThis.localStorage?.setItem(key, value)
  } catch {
    // See readPref.
  }
}

/** The voice last recorded for, or 0 when it is not one of these voices. */
export function rememberedVoice(voices: { id: number }[]): number {
  const id = Number(readPref(VOICE_KEY))
  return voices.some(voice => voice.id === id) ? id : 0
}
