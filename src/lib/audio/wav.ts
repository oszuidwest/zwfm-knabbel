/**
 * The 44-byte header of a 16-bit mono PCM WAV file. Takes stay uncompressed, so
 * the bulletin goes through one lossy encode, and keep the browser's sample rate.
 */
export function wavHeader(sampleCount: number, sampleRate: number): ArrayBuffer {
  const dataSize = sampleCount * 2
  const view = new DataView(new ArrayBuffer(44))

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
  return view.buffer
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
