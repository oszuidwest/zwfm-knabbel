/* global AudioWorkletProcessor, registerProcessor */

// Runs on the audio thread. It hands every block of the first input channel to
// the page, together with the block's peak, so the page can both keep the take
// and drive its level meter without a second analyser.
class RecorderProcessor extends AudioWorkletProcessor {
  /** @param {Float32Array[][]} inputs */
  process(inputs) {
    const channel = inputs[0]?.[0]
    if (channel) {
      // The engine reuses this buffer for the next block, so it is copied.
      const samples = channel.slice()
      let peak = 0
      for (const sample of samples) {
        const level = Math.abs(sample)
        if (level > peak) peak = level
      }
      this.port.postMessage({ samples, peak }, [samples.buffer])
    }
    return true
  }
}

registerProcessor('knabbel-recorder', RecorderProcessor)
