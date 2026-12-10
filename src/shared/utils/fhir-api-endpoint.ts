/**
 * A URL on the independent FHIR API (mediprisma-fhir-server) set at build
 * time by NEXT_PUBLIC_CDSS_API_ORIGIN: an origin, optionally with one path
 * segment for a second API behind the same host (e.g. /staging). HTTPS only,
 * except loopback for local testing. Null when the setting is unusable.
 * Shared by CDSS storage and the PROMs panel.
 */
export function fhirApiEndpoint(path: string): string | null {
  try {
    const origin = new URL(process.env.NEXT_PUBLIC_CDSS_API_ORIGIN || 'http://127.0.0.1:8098')
    const prefix = /^\/(?:([a-z0-9-]{1,32})\/?)?$/.exec(origin.pathname)
    if (origin.username || origin.password || origin.search || origin.hash || !prefix) return null
    if (origin.protocol !== 'https:' && !(origin.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(origin.hostname))) return null
    return `${origin.origin}${prefix[1] ? `/${prefix[1]}` : ''}${path}`
  } catch { return null }
}
