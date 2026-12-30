'use client'

// When a 北榮 hospital-model request fails before any text arrives, the same
// request is sent once to GPT-6 Luna through the hospital gateway (owner,
// 2026-12-10, issue #755). The fallback adds no de-identification of its own:
// it resends the messages the caller already built. Most features already
// apply outbound identifier masking (`scrubFreeText` / `getFullClinicalContext`:
// Taiwan national-ID shapes, emails, labeled chart numbers, names, phones,
// addresses and birth dates, plus the loaded patient's own literals). That
// mask is not full de-identification. IPS problem inference currently sends
// discharge-summary excerpts without that scrub. The gateway then forwards
// the request to Azure GPT-6 Luna, a GlobalStandard deployment, so processing
// may occur outside eastus2 and outside the hospital. Owner Yi-Hsin chose to
// keep this fallback (2026-12-30). Compliance still depends on Azure's written
// replies: Global processing geography, abuse monitoring / ZDR, and
// store/caching. On 2026-12-10 the endpoint dropped tvghbrain4 and every
// summary failed for four hours without trying another model.

import {
  VGTPE_TVGHBRAIN_GATEWAY_LOGICAL_MODEL_ID,
  VGTPE_TVGHBRAIN_LOGICAL_MODEL_ID,
} from '@/src/application/launch/medcloud-launch-context'
import { classifyAiOutcome } from '@/src/application/telemetry/ai-outcome'
import { collectorHttpStatus } from '@/src/application/telemetry/collector'
import { INTRANET_LUNA_ID, intranetLunaFallbackAvailable } from '@/src/infrastructure/ai/interceptors/intranet-fetch'

export const HOSPITAL_MODEL_FALLBACK_ID = INTRANET_LUNA_ID

const HOSPITAL_MODEL_IDS: ReadonlySet<string> = new Set([
  VGTPE_TVGHBRAIN_LOGICAL_MODEL_ID,
  VGTPE_TVGHBRAIN_GATEWAY_LOGICAL_MODEL_ID,
])

/** `unavailable`: the endpoint refuses this model or key, so later requests
 *  skip it. `failed`: anything else the model did not answer. */
export type HospitalModelFailure = 'unavailable' | 'failed'

/** GPT-6 Luna through the hospital gateway, or null when this model has no
 *  fallback here. The gateway forwards to Azure GlobalStandard processing. */
export function hospitalModelFallbackFor(modelId: string, href?: string): string | null {
  return HOSPITAL_MODEL_IDS.has(modelId) && intranetLunaFallbackAvailable(href)
    ? HOSPITAL_MODEL_FALLBACK_ID
    : null
}

const MODEL_REFUSED = /invalid model|model[^.]{0,40}(?:not found|does not exist|not exist|unknown)|unknown model|no such model/i

function errorText(error: unknown): string {
  const parts: string[] = []
  const seen = new Set<object>()
  const visit = (value: unknown, depth: number) => {
    if (typeof value === 'string') { parts.push(value); return }
    if (typeof value !== 'object' || value === null || depth > 4 || seen.has(value)) return
    seen.add(value)
    const item = value as { message?: unknown; responseBody?: unknown; lastError?: unknown; cause?: unknown; error?: unknown; errors?: unknown }
    if (typeof item.message === 'string') parts.push(item.message)
    if (typeof item.responseBody === 'string') parts.push(item.responseBody)
    for (const nested of [item.lastError, item.cause, item.error, ...(Array.isArray(item.errors) ? item.errors : [])]) visit(nested, depth + 1)
  }
  visit(error, 0)
  return parts.join(' ')
}

/** Whether a failed hospital-model request that produced no text may go to
 *  the fallback. A user stop never does. A context overflow does not either:
 *  callers shrink the context and resend first. */
export function hospitalModelFailure(error: unknown): HospitalModelFailure | null {
  const outcome = classifyAiOutcome(error)
  if (outcome === 'aborted' || outcome === 'context_overflow') return null
  const status = collectorHttpStatus(error)
  if (status === 401 || status === 403) return 'unavailable'
  if ((status === 400 || status === 404) && MODEL_REFUSED.test(errorText(error))) return 'unavailable'
  return 'failed'
}

/** After the endpoint refuses a model, this page sends that model's requests
 *  straight to the fallback for a while instead of failing each one first. */
const UNAVAILABLE_FOR_MS = 30 * 60_000
const unavailableUntil = new Map<string, number>()

export function markHospitalModelUnavailable(modelId: string, now = Date.now()): void {
  unavailableUntil.set(modelId, now + UNAVAILABLE_FOR_MS)
}

export function hospitalModelKnownUnavailable(modelId: string, now = Date.now()): boolean {
  const until = unavailableUntil.get(modelId)
  if (until === undefined) return false
  if (now < until) return true
  unavailableUntil.delete(modelId)
  return false
}

/** Tests only. */
export function resetHospitalModelAvailability(): void {
  unavailableUntil.clear()
}
