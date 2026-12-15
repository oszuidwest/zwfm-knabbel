import type { BulletinFormat, FormatBed, FormatElement } from '#lib/api/generated/types.gen.js'

export type Format = BulletinFormat
export type { FormatBed, FormatElement }
export type ElementType = FormatElement['type']

export const TYPE_LABELS: Record<ElementType, string> = {
  story: 'Bericht',
  voice: 'Stem',
  sound: 'Geluid',
  gap: 'Stilte',
}

export const MAX_ELEMENTS = 50
export const MAX_STORIES = 20

/** Labels for error paths below an element or the bed. */
const FORMAT_FIELD_LABELS: Record<string, string> = {
  elements: 'Blokken',
  id: 'ID',
  type: 'Soort',
  scope: 'Eigenaar',
  slot: 'Slot',
  required: 'Verplicht',
  duration: 'Duur',
  offset: 'Verschuiving',
  first: 'Eerste blok',
  last: 'Laatste blok',
  lead_in: 'Aanloop',
  'lead_in.seconds': 'Aanloop',
  'lead_in.cue': 'Aanloop',
  gain: 'Volume',
  loop: 'Herhalen',
  end: 'Einde',
  fade_seconds: 'Uitfaden',
}

/** A new block of type with an ID no other block has. */
export function newElement(type: ElementType, elements: FormatElement[]): FormatElement {
  const ids = new Set(elements.map(e => e.id))
  let n = 1
  while (ids.has(`${type}-${n}`)) n++
  const id = `${type}-${n}`
  if (type === 'voice' || type === 'sound') {
    return {
      id,
      type,
      scope: type === 'voice' ? 'station_voice' : 'station',
      slot: '',
      required: true,
    }
  }
  if (type === 'gap') return { id, type, duration: 0.5 }
  return { id, type }
}

/** A copy of elements with the block at index moved by delta, or unchanged at an edge. */
export function moveElement(
  elements: FormatElement[],
  index: number,
  delta: -1 | 1
): FormatElement[] {
  const target = index + delta
  if (target < 0 || target >= elements.length) return elements
  const moved = [...elements]
  ;[moved[index], moved[target]] = [moved[target], moved[index]]
  return moved
}

/** A bed over all blocks, with the station-voice jingle and its mix point as lead-in. */
export function defaultBed(elements: FormatElement[]): FormatBed {
  return {
    scope: 'station_voice',
    slot: 'jingle',
    required: false,
    first: elements[0]?.id ?? '',
    last: elements.at(-1)?.id ?? '',
    lead_in: { cue: 'mix_point' },
    gain: 0,
    loop: false,
    end: 'fade',
    fade_seconds: null,
  }
}

const finite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value)

/** The document Babbel stores: only the fields each block type takes, no empty numbers. */
export function toFormat(elements: FormatElement[], bed: FormatBed | null): Format {
  return {
    version: 1,
    elements: elements.map(({ id, type, scope, slot, required, duration, offset }) => ({
      id,
      type,
      ...((type === 'voice' || type === 'sound') && { scope, slot, required }),
      ...(type === 'gap' && { duration }),
      ...(finite(offset) && { offset }),
    })),
    bed: bed && {
      ...bed,
      lead_in: bed.lead_in.cue ? { cue: 'mix_point' } : { seconds: bed.lead_in.seconds ?? 0 },
      fade_seconds: finite(bed.fade_seconds) ? bed.fade_seconds : null,
    },
  }
}

/**
 * Splits field errors of a format PUT by where they belong: each block's
 * errors under its index, the bed's, and the rest.
 */
export function groupFormatErrors(errors: Record<string, string>) {
  const blocks = new Map<number, [string, string][]>()
  const bed: [string, string][] = []
  const other: [string, string][] = []
  for (const [path, message] of Object.entries(errors)) {
    const block = /^elements\[(\d+)\]\.?(.*)$/.exec(path)
    const field = block ? block[2] : /^bed\.?(.*)$/.exec(path)?.[1]
    const entry: [string, string] = [field ? (FORMAT_FIELD_LABELS[field] ?? field) : '', message]
    if (block) {
      const index = Number(block[1])
      blocks.set(index, [...(blocks.get(index) ?? []), entry])
    } else if (field !== undefined) bed.push(entry)
    else other.push([FORMAT_FIELD_LABELS[path] ?? path, message])
  }
  return { blocks, bed, other }
}
