import { toDbfs } from '#lib/audio/recorder.js'

/** Below this the take is mostly silence: a muted or wrong microphone. */
export const SILENT_PEAK_DBFS = -40
/** A take shorter than this share of the estimate probably misses a part. */
export const SHORT_TAKE_RATIO = 0.5

/** Reasons to look at a take again before saving it, in Dutch. */
export function takeWarnings(take: {
  durationSeconds: number
  peakLevel: number
  estimatedSeconds: number
}): string[] {
  const warnings: string[] = []
  if (toDbfs(take.peakLevel) < SILENT_PEAK_DBFS) {
    warnings.push('De opname is vrijwel stil. Staat de juiste microfoon aan?')
  }
  if (
    take.estimatedSeconds > 0 &&
    take.durationSeconds < take.estimatedSeconds * SHORT_TAKE_RATIO
  ) {
    warnings.push(
      'De opname is veel korter dan de geschatte leestijd. Is de hele tekst ingesproken?'
    )
  }
  return warnings
}
