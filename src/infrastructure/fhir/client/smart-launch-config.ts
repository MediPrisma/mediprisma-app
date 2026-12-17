export const SMART_PATIENT_DATA_SCOPE = 'patient/*.rs'

/**
 * Resource types the app reads through the SMART client. Only used when an
 * authorization server rejects the `patient/*.rs` wildcard and each resource
 * has to be requested by name (OpenEMR, and several commercial EHRs).
 */
export const SMART_PATIENT_RESOURCE_TYPES = [
  'Patient',
  'AllergyIntolerance',
  'Basic',
  'CarePlan',
  'Composition',
  'Condition',
  'Consent',
  'Device',
  'DiagnosticReport',
  'DocumentReference',
  'Encounter',
  'ImagingStudy',
  'Immunization',
  'Medication',
  'MedicationRequest',
  'MedicationStatement',
  'Observation',
  'Procedure',
] as const

/**
 * Pick the patient data scopes for one authorization server.
 *
 * `scopesSupported` is the server's advertised `scopes_supported`. With no
 * list, or a list that contains the wildcard, the request is unchanged. A
 * list without the wildcard means the server would answer `invalid_scope`, so
 * ask for each resource the server names instead: `.rs` where offered,
 * otherwise the SMART v1 `.read`. Resources the server does not offer are left
 * out; the app already treats those queries as unavailable. The v1 wildcard
 * is only used when the server lists it and no per-resource scope.
 */
export function resolvePatientDataScopes(scopesSupported?: readonly string[]): string[] {
  if (!scopesSupported || scopesSupported.length === 0) return [SMART_PATIENT_DATA_SCOPE]
  const supported = new Set(scopesSupported)
  if (supported.has(SMART_PATIENT_DATA_SCOPE)) return [SMART_PATIENT_DATA_SCOPE]

  const perResource: string[] = []
  for (const resourceType of SMART_PATIENT_RESOURCE_TYPES) {
    const v2 = `patient/${resourceType}.rs`
    const v1 = `patient/${resourceType}.read`
    if (supported.has(v2)) perResource.push(v2)
    else if (supported.has(v1)) perResource.push(v1)
  }
  if (perResource.length > 0) return perResource
  // No per-resource scope is listed. A SMART v1 server that only lists its own
  // wildcard gets that; a list that names no data scope at all (some servers
  // only list identity scopes) keeps the default.
  return supported.has('patient/*.read') ? ['patient/*.read'] : [SMART_PATIENT_DATA_SCOPE]
}

/**
 * SMART App Launch 2.x uses different context negotiation scopes depending on
 * where launch begins: `launch` for an EHR launch and `launch/patient` when the
 * app starts outside an EHR and needs the authorization server to establish a
 * patient context.
 */
export function buildSmartScopes(launch?: string, scopesSupported?: readonly string[]): string {
  const launchScope = launch ? 'launch' : 'launch/patient'
  const dataScopes = resolvePatientDataScopes(scopesSupported).join(' ')
  return `${launchScope} openid fhirUser ${dataScopes} online_access`
}

/**
 * Read `scopes_supported` from the server's SMART discovery document. Any
 * failure returns undefined so the launch proceeds with the default scopes and
 * fhirclient reports the real error.
 */
export async function fetchSmartScopesSupported(
  iss: string,
  fetchImpl: typeof fetch = fetch,
): Promise<string[] | undefined> {
  try {
    const response = await fetchImpl(`${iss.replace(/\/+$/, '')}/.well-known/smart-configuration`, {
      headers: { Accept: 'application/json' },
    })
    if (!response.ok) return undefined
    const body: unknown = await response.json()
    const scopes = (body as { scopes_supported?: unknown } | null)?.scopes_supported
    if (!Array.isArray(scopes)) return undefined
    return scopes.filter((scope): scope is string => typeof scope === 'string')
  } catch {
    return undefined
  }
}

interface SmartAuthorizeConfigInput {
  clientId: string
  redirectUri: string
  iss: string
  launch?: string
  scopesSupported?: readonly string[]
}

/** Build the public-client authorization settings in one testable place. */
export function buildSmartAuthorizeConfig({
  clientId,
  redirectUri,
  iss,
  launch,
  scopesSupported,
}: SmartAuthorizeConfigInput) {
  return {
    clientId: clientId.trim(),
    scope: buildSmartScopes(launch, scopesSupported),
    redirectUri,
    iss,
    ...(launch ? { launch } : {}),
    completeInTarget: true,
    // SMART App Launch 2.x requires S256 PKCE for browser-based public apps.
    // `required` also prevents silently falling back to a non-PKCE flow when a
    // server's discovery document is incomplete.
    pkceMode: 'required' as const,
  }
}
