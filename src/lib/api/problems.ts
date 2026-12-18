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
    'Deze koppeling is nog in gebruik, bijvoorbeeld in het stemrooster van de zender',
  'stationvoice.pair_changed':
    'Zender of stem van deze koppeling is tijdens de upload gewijzigd, upload opnieuw',
  'bulletin.no_stories': 'Geen actieve berichten met audio voor deze zender',
  'internal.database_busy': 'De server was even bezet, herlaad de pagina en probeer het opnieuw',
  'internal.generation_failed': 'Bulletin genereren mislukt',
  'internal.retries_exhausted': 'Bulletin genereren mislukt na meerdere pogingen',
  'internal.timeout': 'De server deed er te lang over',
  'story.audio_exists': 'Dit bericht heeft al audio',
  'story.deleted': 'Dit bericht staat in de prullenbak, herstel het daar eerst',
  'story.no_text': 'Het bericht heeft geen tekst',
  'story.no_voice': 'Het bericht heeft geen stem',
  'story.tts_text_too_long': 'De tekst is te lang voor spraakgeneratie',
  'story.voice_locked': 'Dit bericht heeft al audio, een andere stem kan alleen met nieuwe audio',
  'story.voice_recording':
    'De opname van de stem van het bericht is de audio van het bericht, wijzig die bij het bericht zelf',
  'tts.not_configured': 'Spraakgeneratie is niet geconfigureerd',
  'tts.rate_limited': 'Limiet van ElevenLabs bereikt, probeer het later opnieuw',
  'tts.upstream_failed': 'ElevenLabs gaf een fout, probeer het later opnieuw',
  'user.last_admin': 'De laatste beheerder kan niet worden verwijderd, gedegradeerd of geschorst',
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
  bed_fade_out: 'Uitfaden',
  bed_loop: 'Jingle herhalen',
  elevenlabs_voice_id: 'ElevenLabs voice ID',
  email: 'E-mail',
  end_date: 'Einddatum',
  full_name: 'Volledige naam',
  intro: 'Intro',
  jingle: 'Jingle',
  max_stories_per_block: 'Max. berichten per blok',
  mix_point: 'Mixpunt',
  name: 'Naam',
  outro: 'Outro',
  password: 'Wachtwoord',
  pause_seconds: 'Pauze',
  role: 'Rol',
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

export function describeProblemCode(code: string | undefined): string | undefined {
  if (!code) return undefined
  return problemMessages[code] ?? problemSuffixMessages[code.slice(code.lastIndexOf('.') + 1)]
}

export function describeFieldError(error: ProblemFieldError): string | undefined {
  if (error.field === 'password' && error.code === 'invalid_format') {
    // The password policy is server configuration; its message names the missing class.
    return `Voldoet niet aan het wachtwoordbeleid${error.message ? ` (${error.message})` : ''}`
  }
  // Only a station's voice roster refers to other records under weekdays.
  if (error.field === 'weekdays' && error.code === 'not_found') {
    return 'Een stem in het stemrooster is niet (meer) aan de zender gekoppeld'
  }
  return fieldErrorMessages[error.code as FieldError['code']] ?? error.message
}

export function describeProblem(status: number, problem: ProblemDetails): string | undefined {
  // tts.upstream_failed is a 502, except a 503 when ElevenLabs rejects the API credentials.
  if (problem.code === 'tts.upstream_failed' && status === 503) {
    return 'ElevenLabs weigert de API-sleutel, controleer de configuratie'
  }

  const codeMessage = describeProblemCode(problem.code)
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
    if (error.field && message && !result[error.field]) {
      result[error.field] = message
    }
  }
  return result
}
