import { resolveInternalHref } from '#lib/utils/routes.js'
import { fieldLabels } from '#lib/api/problems.js'
import type { Station, StationVoice } from '#lib/types/index.js'

export const SLOTS = ['jingle', 'intro', 'outro'] as const
export type Slot = (typeof SLOTS)[number]
export type SpokenSlot = Exclude<Slot, 'jingle'>

/** The station-voice fields of a slot are named after this, as is its URL. */
const SLOT_FIELDS = { jingle: 'audio', intro: 'intro', outro: 'outro' } as const

export interface SlotState {
  audio: { url: string | null; durationSeconds: number | null } | null
  file: File | null
}

export type Settings = Pick<StationVoice, 'mix_point' | 'bed_loop' | 'bed_fade_out'>

export type StationConfig = ReturnType<typeof configFor>

/** Reads a slot from a station-voice. */
export function slotFromStationVoice(
  stationVoice: StationVoice | undefined,
  slot: Slot
): SlotState {
  const field = SLOT_FIELDS[slot]
  if (!stationVoice?.[`${field}_file`]) return { audio: null, file: null }
  return {
    audio: {
      url: stationVoice[`${field}_url`],
      durationSeconds:
        slot === 'jingle' ? null : (stationVoice[`${slot}_duration_seconds`] ?? null),
    },
    file: null,
  }
}

/** The path a slot's audio is served at, while Babbel cannot be asked. */
export function slotUrl(stationVoiceId: number, slot: Slot): string {
  return `/station-voices/${stationVoiceId}/${SLOT_FIELDS[slot]}`
}

/** The configuration of a station, unlinked when it has no station-voice. */
export function configFor(station: Station, stationVoice?: StationVoice) {
  const settings: Settings = {
    mix_point: stationVoice?.mix_point ?? 0,
    bed_loop: stationVoice?.bed_loop ?? false,
    bed_fade_out: stationVoice?.bed_fade_out ?? 0,
  }
  return {
    station,
    stationVoiceId: stationVoice?.id ?? null,
    ...settings,
    // The last saved values, used to roll back a failed edit.
    saved: settings,
    jingle: slotFromStationVoice(stationVoice, 'jingle'),
    intro: slotFromStationVoice(stationVoice, 'intro'),
    outro: slotFromStationVoice(stationVoice, 'outro'),
    saving: false,
  }
}

/** The question before unlinking a station, or null when it has no audio, stored or chosen, to lose. */
export function unlinkQuestion(config: StationConfig): string | null {
  const parts = SLOTS.filter(slot => config[slot].audio || config[slot].file)
  if (parts.length === 0) return null
  const list = new Intl.ListFormat('nl-NL').format(parts)
  const verb = parts.length === 1 ? 'wordt' : 'worden'
  return `${config.station.name} ontkoppelen? De ${list} van deze zender ${verb} verwijderd.`
}

/**
 * Reports whether leaving for toPathname should ask about a chosen file that
 * was not uploaded. The login page is left out: an expired session moves there
 * and must not be held up.
 */
export function shouldConfirmLeave(configs: StationConfig[], toPathname?: string): boolean {
  if (toPathname === resolveInternalHref('/login')) return false
  return configs.some(c => SLOTS.some(slot => c[slot].file))
}

/** Extensions Babbel accepts, for files the browser gives no audio type. */
const AUDIO_EXTENSIONS = ['wav', 'mp3', 'm4a', 'aac', 'ogg', 'flac', 'opus']

/** The file input's accept list: audio types plus the extensions above. */
export const AUDIO_ACCEPT = ['audio/*', ...AUDIO_EXTENSIONS.map(ext => `.${ext}`)].join(',')

/** Babbel rejects larger uploads with 413. */
const MAX_UPLOAD_BYTES = 100 * 1024 * 1024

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

/** Formats seconds the way the mix point and fade-out are shown. */
export function formatSeconds(seconds: number): string {
  return `${seconds.toFixed(1)}s`
}

/** Names a slot or setting with its station, for toasts and accessible names. */
export function subjectOf(config: StationConfig, field: keyof Settings | Slot): string {
  return `${fieldLabels[field]} voor ${config.station.name}`
}
