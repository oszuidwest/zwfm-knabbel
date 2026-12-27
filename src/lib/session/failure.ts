import { ApiError, getUploadFailure } from '#lib/api/client.js'
import type { UploadFailure } from './uploads'

/**
 * Statuses a retry will not change: the story is gone (404, 410), it has no
 * voice or another conflict (409), the request or the audio was refused (400,
 * 413, 422), or the user may not do this (403).
 */
const PERMANENT = new Set([400, 403, 404, 409, 410, 413, 422])

export function describeUploadFailure(error: unknown): UploadFailure {
  return {
    // A toast the client already showed is easily missed; the session lists the reason with the take.
    reason:
      getUploadFailure(error) ??
      (error instanceof ApiError && error.message ? error.message : 'Upload mislukt'),
    permanent: error instanceof ApiError && PERMANENT.has(error.status),
  }
}
