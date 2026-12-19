import type { StationRoster, StationRosterInput } from '#lib/types/index.js'

/** Babbel numbers weekdays from Sunday (0); the roster shows the week from Monday. */
export const ROSTER_WEEKDAYS = [
  { weekday: 1, label: 'Maandag' },
  { weekday: 2, label: 'Dinsdag' },
  { weekday: 3, label: 'Woensdag' },
  { weekday: 4, label: 'Donderdag' },
  { weekday: 5, label: 'Vrijdag' },
  { weekday: 6, label: 'Zaterdag' },
  { weekday: 0, label: 'Zondag' },
] as const

/** The voice per weekday as select values; '' is a day without a fixed voice. */
export function rosterSelection(roster: StationRoster): Record<number, string> {
  const selection: Record<number, string> = {}
  for (const { weekday } of ROSTER_WEEKDAYS) selection[weekday] = ''
  for (const entry of roster.weekdays) selection[entry.weekday] = String(entry.voice_id)
  return selection
}

/** The whole roster for PUT /stations/{id}/voice-roster: the days that have a voice. */
export function rosterUpdate(selection: Record<number, string>): StationRosterInput {
  return {
    weekdays: ROSTER_WEEKDAYS.filter(({ weekday }) => selection[weekday]).map(({ weekday }) => ({
      weekday,
      voice_id: Number(selection[weekday]),
    })),
  }
}
