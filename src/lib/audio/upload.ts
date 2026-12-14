/** Extensions Babbel accepts, for files the browser gives no audio type. */
const AUDIO_EXTENSIONS = ['wav', 'mp3', 'm4a', 'aac', 'ogg', 'flac', 'opus']

/** The file input's accept list: audio types plus the extensions above. */
export const AUDIO_ACCEPT = ['audio/*', ...AUDIO_EXTENSIONS.map(ext => `.${ext}`)].join(',')

/** Babbel rejects larger uploads with 413. */
export const MAX_UPLOAD_BYTES = 100 * 1024 * 1024

/** Why file cannot be uploaded, or null when it can. */
export function audioFileProblem(file: File): string | null {
  const extension = file.name.slice(file.name.lastIndexOf('.') + 1).toLowerCase()
  if (!file.type.startsWith('audio/') && !AUDIO_EXTENSIONS.includes(extension)) {
    return `${file.name} is geen audiobestand`
  }
  if (file.size > MAX_UPLOAD_BYTES) {
    return `${file.name} is groter dan 100 MB`
  }
  return null
}
