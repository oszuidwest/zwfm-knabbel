import type { FieldError, ProblemDetails as ApiProblemDetails } from './generated/types.gen'

// Untrusted responses may omit fields or introduce unknown codes.
type ProblemFieldError = Partial<Pick<FieldError, 'field' | 'message'>> & { code?: string }

type ProblemDetails = Partial<Pick<ApiProblemDetails, 'code' | 'detail' | 'hint'>> & {
  errors?: ProblemFieldError[]
}

export const UPLOAD_TIMEOUT_MESSAGE = 'Upload duurde te lang'

// Localize problem and job codes; Babbel's detail text is English.
const problemMessages: Record<string, string> = {
  'audio.processing_failed': 'Audio verwerken mislukt',
  'stationvoice.has_dependencies':
    'Er is intussen audio bij deze zender gekomen, herlaad de pagina en probeer opnieuw',
  'station.has_dependencies':
    'Een zender met bulletins kan niet worden verwijderd. Heeft deze zender geen bulletins, verwijder dan eerst de zenderaudio en ontkoppel de stemmen',
  'bulletin.invalid_timing': 'De tijden in het formaat passen niet bij de audio',
  'bulletin.missing_asset': 'Er ontbreekt audio die het formaat nodig heeft',
  'bulletin.no_format': 'Nog geen formaat. Deze zender maakt geen bulletins',
  'internal.database_busy': 'De server was even bezet, herlaad de pagina en probeer het opnieuw',
  'internal.generation_failed': 'Bulletin genereren mislukt',
  'internal.retries_exhausted': 'Bulletin genereren mislukt na meerdere pogingen',
  'internal.timeout': 'De server deed er te lang over',
  'story.deleted': 'Dit bericht staat in de prullenbak, herstel het daar eerst',
  'story.no_text': 'Het bericht heeft geen tekst',
  'story.tts_text_too_long': 'De tekst is te lang voor spraakgeneratie',
  'tts.not_configured': 'Spraakgeneratie is niet geconfigureerd',
  'tts.rate_limited': 'Limiet van ElevenLabs bereikt, probeer het later opnieuw',
  'tts.upstream_failed': 'ElevenLabs gaf een fout, probeer het later opnieuw',
  'user.last_admin': 'De laatste beheerder kan niet worden verwijderd, gedegradeerd of geschorst',
  'voice.has_dependencies':
    'Deze stem hoort nog bij berichten, opnames of zenders en kan daarom niet worden verwijderd',
  'voice.elevenlabs_not_found': 'ElevenLabs kent de voice ID van deze stem niet',
  'voice.no_elevenlabs_id': 'De stem heeft geen ElevenLabs voice ID',
}

// Resource-specific codes follow `{resource}.{error_type}`.
const problemSuffixMessages: Record<string, string> = {
  duplicate: 'Bestaat al',
  has_dependencies: 'Nog in gebruik, ontkoppel of verwijder eerst de gekoppelde items',
  not_found: 'Bestaat niet (meer)',
  reference_missing: 'Een gekoppeld item is intussen verwijderd, herlaad de pagina',
}

const statusMessages: Record<number, string> = {
  408: UPLOAD_TIMEOUT_MESSAGE,
  413: 'Bestand of verzoek is te groot',
}

// Field copy leaves out the field name; toasts add it as a label. date_order names
// both dates instead, because Babbel reports it on start_date or end_date.
const fieldErrorMessages: Record<FieldError['code'], string> = {
  required: 'Verplicht',
  blank: 'Mag niet leeg zijn',
  too_short: 'Te kort',
  too_long: 'Te lang',
  out_of_range: 'Buiten het toegestane bereik',
  invalid_format: 'Ongeldig formaat',
  invalid_choice: 'Ongeldige keuze',
  invalid_type: 'Ongeldig type',
  invalid_json: 'Ongeldig verzoek',
  unknown_field: 'Onbekend veld',
  not_found: 'Bestaat niet (meer)',
  date_order: 'Einddatum ligt voor de startdatum',
  empty_update: 'Geen wijzigingen',
  duplicate: 'Dubbele invoer',
  unsupported: 'Niet ondersteund',
  silent_audio: 'Stil of te zacht, controleer het opnameniveau',
  undecodable_audio: 'Geen leesbaar audiobestand',
}

export const fieldLabels: Record<string, string> = {
  audio: 'Audiobestand',
  elevenlabs_voice_id: 'ElevenLabs voice ID',
  email: 'E-mail',
  end_date: 'Einddatum',
  full_name: 'Volledige naam',
  fade_seconds: 'Uitfaden',
  kind: 'Soort',
  loop_end: 'Einde lus',
  loop_start: 'Begin lus',
  mix_point: 'Mixpunt',
  name: 'Naam',
  password: 'Wachtwoord',
  role: 'Rol',
  slot: 'Slot',
  start_date: 'Startdatum',
  station_id: 'Zender',
  status: 'Status',
  text: 'Tekst',
  title: 'Titel',
  username: 'Gebruikersnaam',
  voice_id: 'Stem',
}

function isOptionalString(value: unknown): value is string | undefined {
  return value === undefined || typeof value === 'string'
}

function isProblemFieldError(value: unknown): value is ProblemFieldError {
  if (typeof value !== 'object' || value === null) return false
  const candidate = value as Record<string, unknown>
  return (
    isOptionalString(candidate.field) &&
    isOptionalString(candidate.code) &&
    isOptionalString(candidate.message)
  )
}

export function isProblemDetails(value: unknown): value is ProblemDetails {
  if (typeof value !== 'object' || value === null) return false

  const candidate = value as Record<string, unknown>
  return (
    isOptionalString(candidate.code) &&
    isOptionalString(candidate.detail) &&
    isOptionalString(candidate.hint) &&
    (candidate.errors === undefined ||
      (Array.isArray(candidate.errors) && candidate.errors.every(isProblemFieldError)))
  )
}

/**
 * One newsreader fills every story block. Babbel's detail counts the best one, as in
 * "2 playable stories for 3 story blocks", and the Dutch text keeps both counts.
 */
function describeShortage(detail = ''): string {
  const [, playable, blocks] = /(\d+) playable stories for (\d+) story blocks/.exec(detail) ?? []
  const needed = blocks
    ? `${blocks} ${blocks === '1' ? 'bericht' : 'berichten'}`
    : 'genoeg berichten'
  const most = blocks ? `, het meeste is ${playable}` : ''
  return `Geen bulletin gemaakt. Geen enkele nieuwslezer van deze zender heeft ${needed} voor vandaag ingesproken${most}`
}

/** Localizes a problem or job code; detail fills in the shortage counts and names the audio. */
export function describeProblemCode(code: string | undefined, detail?: string): string | undefined {
  if (!code) return undefined
  if (code === 'bulletin.insufficient_stories' || code === 'bulletin.no_stories') {
    return describeShortage(detail)
  }
  if (detail && (code === 'bulletin.missing_asset' || code === 'bulletin.invalid_timing')) {
    return `${problemMessages[code]} (${detail})`
  }
  return problemMessages[code] ?? problemSuffixMessages[code.slice(code.lastIndexOf('.') + 1)]
}

// A format's asset reference (elements[i].slot or bed.slot) that is missing or of
// the other kind; Babbel's message names the station or station-voice.
const FORMAT_SLOT_FIELD = /^(?:elements\[\d+\]|bed)\.slot$/

export function describeFieldError(error: ProblemFieldError): string | undefined {
  if (
    error.message &&
    error.field &&
    FORMAT_SLOT_FIELD.test(error.field) &&
    (error.code === 'not_found' || error.code === 'invalid_choice')
  ) {
    return error.message
  }
  // A format without a single story block.
  if (error.field === 'elements' && error.code === 'required') {
    return 'Voeg minstens één berichtblok toe'
  }
  if (error.field === 'password' && error.code === 'invalid_format') {
    // The password policy is server configuration; its message names the missing class.
    return `Voldoet niet aan het wachtwoordbeleid${error.message ? ` (${error.message})` : ''}`
  }
  return fieldErrorMessages[error.code as FieldError['code']] ?? error.message
}

export function describeProblem(status: number, problem: ProblemDetails): string | undefined {
  // tts.upstream_failed is a 502, except a 503 when ElevenLabs rejects the API credentials.
  if (problem.code === 'tts.upstream_failed' && status === 503) {
    return 'ElevenLabs weigert de API-sleutel, controleer de configuratie'
  }

  const codeMessage = describeProblemCode(problem.code, problem.detail)
  if (codeMessage) return codeMessage

  const statusMessage = statusMessages[status]
  if (statusMessage) return statusMessage

  const [first] = problem.errors ?? []
  if (first) {
    const message = describeFieldError(first)
    const label = first.field && first.code !== 'date_order' ? fieldLabels[first.field] : undefined
    if (message) return label ? `${label}: ${message[0].toLowerCase()}${message.slice(1)}` : message
  }

  return undefined
}

export function fieldErrorsFromProblem(problem: ProblemDetails): Record<string, string> {
  const result: Record<string, string> = {}
  for (const error of problem.errors ?? []) {
    const message = describeFieldError(error)
    if (!error.field || !message) continue
    // A format slot can fail once per station-voice; keep every distinct message.
    const earlier = result[error.field]
    if (!earlier) result[error.field] = message
    else if (!earlier.split('; ').includes(message)) result[error.field] = `${earlier}; ${message}`
  }
  return result
}
