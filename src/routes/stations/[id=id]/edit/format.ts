import type {
  Asset,
  AssetKind,
  BulletinFormat,
  FormatBed,
  FormatElement,
} from '#lib/api/generated/types.gen.js'

export type { FormatBed, FormatElement }
export type ElementType = FormatElement['type']
export type AudioRef = Pick<FormatBed, 'scope' | 'slot'>

export const OWNER_LABELS = { station_voice: 'nieuwslezer', station: 'zender' } as const

export const MAX_ELEMENTS = 50
export const MAX_STORIES = 20

/** Stands for the bed where a block ID is expected; IDs cannot hold a #. */
export const BED = '#bed'

/** Usual slots of a newsreader's own audio, which the station does not know. */
const VOICE_SLOTS: Record<AssetKind, string[]> = { speech: ['intro', 'outro'], sound: ['jingle'] }

/** Lengths to draw with where the real ones depend on the newsreader. */
const STORY_SECONDS = 25
const VOICE_ASSET = { duration_seconds: 5, mix_point: 3, fade_seconds: 2 }

/** Labels for error paths below an element or the bed. */
const FIELD_LABELS: Record<string, string> = {
  scope: 'Audio',
  slot: 'Audio',
  duration: 'Duur',
  offset: 'Pauze of overlap',
  first: 'Eerste blok',
  last: 'Laatste blok',
  lead_in: 'Muziek vooraf',
  gain: 'Volume',
  end: 'Einde',
  fade_seconds: 'Uitfaden',
}

/** "nieuws_kort" as "Nieuws kort". */
export const slotLabel = (slot = ''): string =>
  slot ? slot[0].toUpperCase() + slot.slice(1).replaceAll('_', ' ') : 'Kies audio'

const elementName = ({ type, slot }: FormatElement): string =>
  type === 'story' ? 'Bericht' : type === 'gap' ? 'Stilte' : slotLabel(slot)

/** The name of a block, numbered for stories and for blocks that share a name. */
export function elementLabel(element: FormatElement, elements: FormatElement[]): string {
  const name = elementName(element)
  const same = elements.filter(e => elementName(e) === name)
  if (element.type !== 'story' && same.length === 1) return name
  return `${name} ${same.findIndex(e => e.id === element.id) + 1}`
}

export function offsetLabel(offset = 0): string {
  const seconds = Math.abs(offset).toLocaleString('nl-NL')
  return offset > 0 ? `${seconds} s pauze` : offset < 0 ? `${seconds} s overlap` : 'direct'
}

/** The audio a block or bed of this kind can play. */
export const audioOptions = (kind: AssetKind, assets: Asset[]): AudioRef[] => [
  ...VOICE_SLOTS[kind].map(slot => ({ scope: 'station_voice' as const, slot })),
  ...assets.filter(a => a.kind === kind).map(a => ({ scope: 'station' as const, slot: a.slot })),
]

/** A new block for position at, with an ID no other block has. */
export function newElement(
  type: ElementType,
  elements: FormatElement[],
  at: number,
  assets: Asset[]
): FormatElement {
  const ids = new Set(elements.map(e => e.id))
  let n = 1
  while (ids.has(`${type}-${n}`)) n++
  const id = `${type}-${n}`
  if (type === 'gap') return { id, type, duration: 0.5 }
  if (type === 'story') {
    // Keeps the pause that is already between the stories.
    const next = [elements[at], elements[at - 1]].find(e => e?.type === 'story')
    return { id, type, offset: Math.max(0, next?.offset ?? 0) || undefined }
  }
  if (type === 'voice') return { id, type, scope: 'station_voice', slot: 'intro', required: true }
  const slot = assets.find(a => a.kind === 'sound')?.slot ?? ''
  return { id, type, scope: 'station', slot, required: true }
}

/** A copy of elements with one block moved to another index. */
export const moveElement = (elements: FormatElement[], from: number, to: number): FormatElement[] =>
  elements.toSpliced(from, 1).toSpliced(to, 0, elements[from])

/** The IDs of the blocks the bed plays under. */
export function idsUnderBed(elements: FormatElement[], bed: FormatBed | null): string[] {
  const ids = elements.map(e => e.id)
  return bed ? ids.slice(ids.indexOf(bed.first), ids.indexOf(bed.last) + 1) : []
}

/** The bed from the first to the last of these blocks, or none when they are gone. */
export function stretchBed(
  bed: FormatBed | null,
  elements: FormatElement[],
  ids: string[]
): FormatBed | null {
  const under = elements.filter(e => ids.includes(e.id))
  return bed && under.length > 0 ? { ...bed, first: under[0].id, last: under.at(-1)!.id } : null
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
    loop: true,
    end: 'fade',
    fade_seconds: null,
  }
}

const stories: FormatElement[] = [1, 2, 3, 4].map(n => ({
  id: `story-${n}`,
  type: 'story',
  offset: n > 1 ? 1 : undefined,
}))
const speech = (slot: string): FormatElement => ({
  id: slot,
  type: 'voice',
  scope: 'station_voice',
  slot,
  required: false,
})

/** Formats to start from. */
export const EXAMPLES = [
  { name: 'Jingle onder de berichten', elements: stories, bed: defaultBed(stories) },
  { name: 'Alleen berichten', elements: stories, bed: null },
  {
    name: 'Intro, berichten en outro',
    elements: [speech('intro'), ...stories, speech('outro')],
    bed: null,
  },
]

/** Start and length of every block, with the bed's lead-in and fade, in seconds. */
export function schedule(elements: FormatElement[], bed: FormatBed | null, assets: Asset[]) {
  const audio = (ref: Partial<AudioRef>) =>
    assets.find(a => ref.scope === 'station' && a.slot === ref.slot) ?? VOICE_ASSET
  let end = 0
  const blocks = elements.map(e => {
    const seconds =
      e.type === 'story'
        ? STORY_SECONDS
        : e.type === 'gap'
          ? (e.duration ?? 0)
          : audio(e).duration_seconds
    const start = end + (e.offset ?? 0)
    end = start + seconds
    return { start, seconds }
  })
  // A short last block can end before the one it overlaps.
  const total = Math.max(0, ...blocks.map(b => b.start + b.seconds))
  const first = elements.findIndex(e => e.id === bed?.first)
  const last = elements.findIndex(e => e.id === bed?.last)
  if (!bed || !blocks[first] || !blocks[last]) return { blocks, total, bed: null }

  const lead = (bed.lead_in.cue ? audio(bed).mix_point : bed.lead_in.seconds) ?? 0
  const fade = bed.end === 'fade' ? (bed.fade_seconds ?? audio(bed).fade_seconds ?? 0) : 0
  // A bed that starts before the first block moves the whole bulletin back.
  const shift = Math.max(0, lead - blocks[first].start)
  return {
    blocks: blocks.map(b => ({ ...b, start: b.start + shift })),
    total: Math.max(total, blocks[last].start + blocks[last].seconds + fade) + shift,
    bed: { first, last, lead, fade },
  }
}

/** What the bed needs and the station's sound lacks. Babbel stores that, but fails when it uses it. */
export function bedProblem(bed: FormatBed | null, assets: Asset[]): string | undefined {
  const audio = assets.find(a => bed?.scope === 'station' && a.slot === bed.slot)
  if (!bed || audio?.kind !== 'sound') return
  if (bed.lead_in.cue && audio.mix_point == null) return 'geen mixpunt'
  if (bed.end === 'backtime' && (audio.loop_end ?? Infinity) >= audio.duration_seconds)
    return 'geen eigen einde na de lus'
}

/** The document Babbel stores; an emptied lead-in is zero. */
export const toFormat = (elements: FormatElement[], bed: FormatBed | null): BulletinFormat => ({
  version: 1,
  elements,
  bed: bed && {
    ...bed,
    lead_in: bed.lead_in.cue ? { cue: 'mix_point' } : { seconds: bed.lead_in.seconds ?? 0 },
  },
})

/** The field errors of a format PUT with the ID of the block they are about, or BED. */
export function formatErrors(errors: Record<string, string>, elements: FormatElement[]) {
  return Object.entries(errors).map(([path, message]) => {
    const [target, field] = path.split('.')
    const index = /^elements\[(\d+)\]$/.exec(target)?.[1]
    const id = index ? elements[Number(index)]?.id : target === 'bed' ? BED : null
    const label = FIELD_LABELS[field]
    return { id, text: label ? `${label}: ${message}` : message }
  })
}
