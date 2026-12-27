/** The chosen microphone. */
export const DEVICE_KEY = 'knabbel.recorder.deviceId'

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
