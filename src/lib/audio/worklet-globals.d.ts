// Globals of AudioWorkletGlobalScope, where recorder-worklet.js runs. The DOM
// types describe the page, not the audio thread, so they lack these.
declare class AudioWorkletProcessor {
  readonly port: MessagePort
}

declare function registerProcessor(name: string, processor: new () => AudioWorkletProcessor): void
