/* global AudioWorkletProcessor, registerProcessor */

// Frames per message. A message per 128-frame render block would be some 375
// a second; this keeps it near 23 while the meter still moves smoothly.
const BATCH_FRAMES = 2048

// Runs on the audio thread. It mixes every input channel down to mono and hands
// the samples to the page in batches, with the batch's peak, so the page can
// keep the take and drive its level meter without a second analyser.
//
// Browsers do not always honour a mono request: a two-input interface can
// arrive as stereo with the microphone on the second channel only, which a
// recorder that took the first channel would capture as silence.
class RecorderProcessor extends AudioWorkletProcessor {
  constructor() {
    super()
    this.buffer = new Float32Array(BATCH_FRAMES)
    this.filled = 0
    this.peak = 0
    this.port.onmessage = event => {
      if (event.data?.type === 'flush') {
        this.send()
        this.port.postMessage({ type: 'flushed' })
      }
    }
  }

  /** @param {Float32Array[][]} inputs */
  process(inputs) {
    const channels = inputs[0]
    if (!channels || channels.length === 0) return true

    const frames = channels[0].length
    for (let i = 0; i < frames; i++) {
      let sum = 0
      for (const channel of channels) sum += channel[i]
      const sample = sum / channels.length
      this.buffer[this.filled++] = sample
      const level = Math.abs(sample)
      if (level > this.peak) this.peak = level
      if (this.filled === BATCH_FRAMES) this.send()
    }
    return true
  }

  send() {
    if (this.filled === 0) return
    const samples = this.buffer.slice(0, this.filled)
    this.port.postMessage({ type: 'samples', samples, peak: this.peak }, [samples.buffer])
    this.filled = 0
    this.peak = 0
  }
}

registerProcessor('knabbel-recorder', RecorderProcessor)
