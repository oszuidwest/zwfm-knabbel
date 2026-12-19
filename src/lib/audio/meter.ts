// IEC 60268-10 Type I fallback: 20 dB in 1.7 s.
const DECAY_DB_PER_SECOND = 20 / 1.7
// Hold the bar a moment: a voice moves a bare peak meter on every syllable.
const BAR_HOLD_MS = 500
const PEAK_HOLD_MS = 1500
const CLIP_HOLD_MS = 1500
/** A peak at 0.99 of full scale counts as clipping. */
export const CLIP_DB = 20 * Math.log10(0.99)

/** The bar and peak marker of a level meter in dBFS: instant attack, then hold and fall. */
export class MeterBallistics {
  bar = -60
  peak = -60
  /** When the level last reached full scale; set it to -Infinity to forget a clip. */
  clipAt = -Infinity

  #lastAt = 0
  #barHoldAt = 0
  #peakAt = 0

  update(db: number, now: number): void {
    if (db >= CLIP_DB) this.clipAt = now
    const fallback = (DECAY_DB_PER_SECOND * (now - this.#lastAt)) / 1000
    this.#lastAt = now
    const barDecay = now - this.#barHoldAt > BAR_HOLD_MS ? fallback : 0
    this.bar = Math.max(db, this.bar - barDecay)
    if (this.bar === db) this.#barHoldAt = now
    if (db >= this.peak) {
      this.peak = db
      this.#peakAt = now
    } else if (now - this.#peakAt > PEAK_HOLD_MS) {
      this.peak = Math.max(this.bar, this.peak - 2 * fallback)
    }
  }

  /** Whether the level reached full scale a moment ago, for the clip indicator. */
  clipping(now: number): boolean {
    return now - this.clipAt < CLIP_HOLD_MS
  }
}

/** Where a level sits on a -60..0 dBFS meter, in percent. */
export const meterPercent = (db: number) => ((db + 60) / 60) * 100
