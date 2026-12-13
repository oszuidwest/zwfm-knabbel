/** Shared with the recorder, so a session and the forms use the same microphone. */
export const DEVICE_KEY = 'knabbel.recorder.deviceId'
export const VOICE_KEY = 'knabbel.session.voiceId'
export const COUNTDOWN_KEY = 'knabbel.session.countdown'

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
