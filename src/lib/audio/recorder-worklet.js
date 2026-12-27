/* global AudioWorkletProcessor, registerProcessor */

// About 23 messages a second instead of one per 128-frame render block.
const BATCH_FRAMES = 2048

// Mixes every input channel to mono, since browsers do not always honour a mono
// request and the microphone may be on the second channel only, and hands the
// samples to the page in batches with their peak for the level meter.
class RecorderProcessor extends AudioWorkletProcessor {
  constructor() {
    super()
    this.buffer = new Float32Array(BATCH_FRAMES)
    this.filled = 0
    this.peak = 0
    this.take = false
    // Only audio between 'start' and a flush is the take's; the rest is only for the meter.
    this.port.onmessage = ({ data }) => {
      this.send()
      this.take = data?.type === 'start'
      if (!this.take) this.port.postMessage({ type: 'flushed' })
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
    this.port.postMessage({ type: 'samples', samples, peak: this.peak, take: this.take }, [
      samples.buffer,
    ])
    this.filled = 0
    this.peak = 0
  }
}

registerProcessor('knabbel-recorder', RecorderProcessor)
