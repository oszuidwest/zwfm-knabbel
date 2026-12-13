/**
 * Encodes mono Float32 samples as a 16-bit PCM WAV file.
 *
 * Takes are kept uncompressed so the bulletin only goes through one lossy
 * encode, at broadcast time. Babbel converts the sample rate itself, so the
 * take is written at the rate the browser recorded it.
 */
export function encodeWav(chunks: readonly Float32Array[], sampleRate: number): ArrayBuffer {
  const sampleCount = chunks.reduce((total, chunk) => total + chunk.length, 0)
  const dataSize = sampleCount * 2
  const buffer = new ArrayBuffer(44 + dataSize)
  const view = new DataView(buffer)

  writeAscii(view, 0, 'RIFF')
  view.setUint32(4, 36 + dataSize, true)
  writeAscii(view, 8, 'WAVE')
  writeAscii(view, 12, 'fmt ')
  view.setUint32(16, 16, true) // fmt chunk size
  view.setUint16(20, 1, true) // PCM
  view.setUint16(22, 1, true) // mono
  view.setUint32(24, sampleRate, true)
  view.setUint32(28, sampleRate * 2, true) // byte rate
  view.setUint16(32, 2, true) // block align
  view.setUint16(34, 16, true) // bits per sample
  writeAscii(view, 36, 'data')
  view.setUint32(40, dataSize, true)

  let offset = 44
  for (const chunk of chunks) {
    for (const sample of chunk) {
      view.setInt16(offset, toInt16(sample), true)
      offset += 2
    }
  }

  return buffer
}

/** Converts one float sample to 16-bit, clipping what lies outside -1..1. */
export function toInt16(sample: number): number {
  if (Number.isNaN(sample)) return 0
  const clipped = Math.max(-1, Math.min(1, sample))
  return clipped < 0 ? Math.round(clipped * 0x8000) : Math.round(clipped * 0x7fff)
}

function writeAscii(view: DataView, offset: number, text: string): void {
  for (let i = 0; i < text.length; i++) view.setUint8(offset + i, text.charCodeAt(i))
}
