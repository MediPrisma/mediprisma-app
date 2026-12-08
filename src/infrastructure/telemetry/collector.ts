'use client'

import { readLocalBundleVersion } from '@/src/infrastructure/fhir/services/local-bundle-version'

import { collectorModelSchema, featureSchema, isCollectorModelName, type CollectorEventV5 as CollectorEvent, type SummaryCardCounts } from '@/src/shared/contracts/collector-event'
import { customOpenAiModelIdForProfile, getModelDefinition, isCustomOpenAiModelId } from '@/src/shared/constants/ai-models.constants'
import { sameModelVersion } from '@/src/shared/utils/ai-model-execution'
import { captureCollectorAuth } from './collector-auth'
import { localNetworkPermission } from '@/src/shared/utils/local-network-permission'
import { collectorEventV12Schema, summaryRatingEventSchema, type SummaryRatingEvent, MAX_COLLECTOR_REQUEST_DETAILS,type CollectorEventV6, type CollectorEventV7, type CollectorEventV8, type CollectorEventV9, type CollectorEventV10, type CollectorEventV11, type CollectorEventV12, type CollectorAppSurface, type CollectorRequestV12 as CollectorRequest, type SummaryAttempt, type TokenUsage } from '@/src/shared/contracts/collector-event'
const nowMs = () => typeof performance !== 'undefined' ? performance.now() : Date.now()

type Diagnostics = CollectorEvent['diagnostics']
type ResourceCounts = Partial<Record<'resource_count' | 'encounter_count' | 'med_count' | 'obs_count' | 'report_count' | 'doc_count', number>>
type PreparedCounts = Partial<Record<'fed_resource_count' | 'fed_encounter_count' | 'fed_med_count' | 'fed_obs_count' | 'fed_report_count' | 'fed_doc_count', number>>
export interface CollectorContext {
  /** Per-run capability; never serialized or inferred from patient/slot/time. */
  operation?: CollectorOperation
  /** Custom summary template; its title is user-typed and sent as-is by owner decision (gateway D071). */
  template?: { id: string; title: string }
  counts?: ResourceCounts
  fedCounts?: PreparedCounts
  contextTokens?: number
  contextTrimmed?: boolean
  /** Estimated context size before and after fitting (v12); sent as two buckets, only with a trimmed context. */
  contextTrim?: { originalTokens: number; adaptedTokens: number }
}
type Start = CollectorContext & {
  feature: CollectorEvent['feature']
  modelId: string
  provider?: CollectorEvent['provider']
  sampleKind: CollectorEvent['sample_kind']
  mode: Diagnostics['mode']
}
type Finish = {
  outcome: 'ok' | NonNullable<CollectorEvent['error_class']>
  phase?: Diagnostics['phase']
  responseComplete?: boolean | null
  modelId?: string
  modelSource?: CollectorEvent['model_source']
  httpStatus?: number
  /** What the hospital AI gateway answered a refused request with (v12): its fixed error code, whether it
   *  reached the upstream model, and its random request ID. Never the message or body. */
  gateway?: GatewayFailure
  /** Why the model stopped producing output (v12), as the AI service reported it. */
  finishReason?: CollectorEventV12['diagnostics']['finish_reason']
  /** Why a request was cancelled (v12). Sent only with an aborted or timed-out outcome. */
  abortReason?: CollectorAbortReason
  /** Token counts the AI service reported for this request; never an estimate. */
  usage?: { inputTokens?: number; outputTokens?: number }
  summaryCards?: SummaryCardCounts
  summaryAttempt?: SummaryAttempt
  /** Random run ID shared with this summary's v7 attempts; names the operation (v8). */
  summaryRunId?: string
}
export type CollectorAbortReason = NonNullable<CollectorEventV12['diagnostics']['abort_reason']>
export type GatewayFailure = Pick<CollectorEventV12['diagnostics'], 'gateway_error_code' | 'upstream_attempted' | 'gateway_request_id'>
/** One user operation: AI requests made inside it are recorded into its single event. */
export interface CollectorOperation { observeRequest: (input: Start) => Observation }
interface Observation { finish: (result: Finish) => void; firstChunk: () => void; operation?: CollectorOperation }
const NOOP: Observation = Object.freeze({ finish: () => {}, firstChunk: () => {} })
const REQUEST_TIMEOUT_MS = 5_000
const MAX_IN_FLIGHT = 2
let generation = 0
const active = new Set<AbortController>()
// Bounded technical-only queue absorbs simultaneous lane completion. No bodies.
type WireEvent = CollectorEvent | CollectorEventV6 | CollectorEventV7 | CollectorEventV8 | CollectorEventV9 | CollectorEventV10 | CollectorEventV11 | CollectorEventV12
const isSummaryAttemptEvent = (event: WireEvent) => (event.schema_version === 7 || event.schema_version >= 10) && 'summary_attempt' in event.diagnostics
const pending: Array<{event: WireEvent; owner: number; endpoint: string; auth: ReturnType<typeof captureCollectorAuth>}> = []
const MAX_PENDING = 64
let failures = 0
let cooldownUntil = 0
let sent = 0
let dropped = 0
let pageBrowserId: string | undefined
const BROWSER_ID_KEY = 'mediprisma.collector.browser-id.v1'

/** Exactly one site parameter, exact value. No remembered site from another route. */
export function isCollectorSite(): boolean {
  try {
    const sites = new URL(window.location.href).searchParams.getAll('site')
    return sites.length === 1 && sites[0] === 'vghtpe'
  } catch { return false }
}

/** Client-claimed deployment entry, used only for encrypted event attribution. */
export function collectorAppSurface(): CollectorAppSurface {
  try {
    const path = new URL(window.location.href).pathname.replace(/\/+$/, '') || '/'
    if (path === '/app-hmc' || path.startsWith('/app-hmc/')) return 'app-hmc'
    if (path === '/app' || path.startsWith('/app/')) return 'app'
  } catch { /* Unknown route is explicitly labeled below. */ }
  return 'other'
}

export function configuredEndpoint(): string | null {
  try {
    // Public deployment setting contains a URL only, never a token.
    const url = new URL(process.env.NEXT_PUBLIC_COLLECTOR_ORIGIN || 'http://127.0.0.1:8787')
    if (url.username || url.password || url.search || url.hash || url.pathname !== '/') return null
    if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(url.hostname))) return null
    return `${url.origin}/collector/v1/events`
  } catch { return null }
}

/** Cancel old-page observations, not an opt-in switch. Next operation is automatic. */
export function cancelCollectorRequests(): void {
  generation++
  dropped += pending.length
  pending.length = 0
  failures = 0
  cooldownUntil = 0
  for (const controller of active) controller.abort()
}

function browserIdentity() {
  try {
    const stored = localStorage.getItem(BROWSER_ID_KEY)
    if (stored && /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(stored)) {
      return { browser_id: stored, browser_id_scope: 'persistent' as const }
    }
    const id = crypto.randomUUID()
    localStorage.setItem(BROWSER_ID_KEY, id)
    return { browser_id: id, browser_id_scope: 'persistent' as const }
  } catch {
    pageBrowserId ??= crypto.randomUUID()
    return { browser_id: pageBrowserId, browser_id_scope: 'page' as const }
  }
}

export function collectorStatus() {
  return { enabled: Boolean(isCollectorSite() && configuredEndpoint()),
    in_flight: active.size, queued: pending.length, sent, dropped, cooling_down: Date.now() < cooldownUntil }
}

const countKeys = { total: 'resource_count', encounters: 'encounter_count', medications: 'med_count',
  observations: 'obs_count', reports: 'report_count', documents: 'doc_count' } as const
function counts(input: ResourceCounts | PreparedCounts | undefined, prepared = false): Diagnostics['loaded'] {
  if (!input) return undefined
  const result: NonNullable<Diagnostics['loaded']> = {}
  for (const [name, key] of Object.entries(countKeys)) {
    const n = (input as Record<string, unknown>)[prepared ? `fed_${key}` : key]
    if (typeof n === 'number' && Number.isSafeInteger(n) && n >= 0) result[name as keyof typeof result] = n
  }
  return Object.keys(result).length ? result : undefined
}
function tokenUsage(input: Finish['usage']): TokenUsage | undefined {
  const valid = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0
  if (!input) return undefined
  const usage = { ...(valid(input.inputTokens) ? { input_tokens: input.inputTokens } : {}), ...(valid(input.outputTokens) ? { output_tokens: input.outputTokens } : {}) }
  return Object.keys(usage).length ? usage : undefined
}
function tokenBucket(n: number | undefined): Diagnostics['context_tokens_bucket'] {
  if (n === undefined || !Number.isFinite(n) || n < 0) return undefined
  return n === 0 ? '0' : n <= 2000 ? '1-2000' : n <= 8000 ? '2001-8000' : n <= 32000 ? '8001-32000' : n <= 128000 ? '32001-128000' : '128000+'
}
type CollectorModel = ReturnType<typeof collectorModelSchema.parse>
// Endpoint profiles the hospital provisions (through the authenticated Extension). Each reports
// the hospital model its profile serves when that is one of these, else the first, fixed code.
const INSTITUTION_MODEL_NAMES: ReadonlySet<string> = new Set(['tvghbrain3.5', 'tvghbrain4'])
export const INSTITUTION_ENDPOINT_MODELS: Readonly<Record<string, CollectorModel>> = Object.freeze({
  [customOpenAiModelIdForProfile('vghtpe-tvghbrain')]: 'tvghbrain3.5',
  [customOpenAiModelIdForProfile('vghtpe-tvghbrain-gateway')]: 'tvghbrain3.5',
})
// Control characters dropped, whitespace collapsed, lengths bounded to the contract (id 128, title 200).
// Unpaired surrogates, control characters (Cc) and bidi controls never leave the browser.
const UNPAIRED_SURROGATE = /[\uD800-\uDBFF](?![\uDC00-\uDFFF])|(?<![\uD800-\uDBFF])[\uDC00-\uDFFF]/g
const BIDI_CONTROL = /[\u061C\u200E\u200F\u202A-\u202E\u2066-\u2069]/g
function templateLabel(input: CollectorContext['template']): { id: string; title: string } | undefined {
  if (!input || typeof input.id !== 'string' || typeof input.title !== 'string') return undefined
  // The ID is how a template is found, so it is sent exactly or not at all.
  // Checked as given, never trimmed: surrounding whitespace also leaves the template out.
  const id = input.id
  if (!id || id !== id.trim() || id.length > 128 || /\p{Cc}/u.test(id) || new RegExp(BIDI_CONTROL.source).test(id) ||
      new RegExp(UNPAIRED_SURROGATE.source).test(id)) return undefined
  // The title is cleaned, then cut on whole characters to the contract's UTF-16 bound.
  const text = input.title.replace(UNPAIRED_SURROGATE, '').replace(BIDI_CONTROL, '')
    .replace(/\p{Cc}+/gu, ' ').replace(/\s+/g, ' ').trim()
  let title = ''
  for (const char of text) {
    if (title.length + char.length > 200) break
    title += char
  }
  title = title.trim()
  return title ? { id, title } : undefined
}
// D089: a user-defined endpoint reports the model name its profile sets, and a model missing from
// the contract list reports its own ID, when either fits the contract's format. Otherwise the event
// says 'custom' or 'unknown'. The profile's ID, display name, URL and key never leave the browser.
// The application layer supplies the lookup, since profiles live in its store.
let customEndpointModelName: (modelId: string) => string | null | undefined = () => undefined
export function setCollectorCustomModelNameResolver(resolve: (modelId: string) => string | null | undefined): void {
  customEndpointModelName = resolve
}
function wireModelName(name: unknown): string | undefined {
  const value = typeof name === 'string' ? name.trim() : ''
  return value && isCollectorModelName(value) ? value : undefined
}
function modelInfo(id: string, provider?: Start['provider']) {
  if (isCustomOpenAiModelId(id) || id === 'custom') {
    let named: string | undefined
    try { named = wireModelName(customEndpointModelName(id)) } catch { named = undefined }
    if (Object.hasOwn(INSTITUTION_ENDPOINT_MODELS, id)) {
      return { model: named && INSTITUTION_MODEL_NAMES.has(named) ? named : INSTITUTION_ENDPOINT_MODELS[id], provider: 'custom' as const }
    }
    return { model: named ?? 'custom', provider: 'custom' as const }
  }
  const model = collectorModelSchema.safeParse(id)
  const definition = getModelDefinition(id)
  return { model: model.success ? model.data : wireModelName(id) ?? 'unknown',
    provider: provider ?? (definition?.provider === 'claude' ? 'anthropic' : definition?.provider ?? 'unknown') }
}

/** Read existing browser consent only. Never probe the network to request it. */
export const collectorNetworkPermission = localNetworkPermission

/** Map only source-code labels; arbitrary panel titles and operation keys never pass through. */
export function collectorFeature(label?: string): Start['feature'] {
  const aliases: Record<string, Start['feature']> = {
    'medical-summary': 'summary', 'report-interpretation': 'report_interp',
    'clinical-insights': 'insights', 'nhi-lipid-ai-assist': 'nhi_lipid',
    'ips-problem-inference': 'ips_inference', 'chat-followup-suggestions': 'chat_followup',
    'prompt-gallery-example': 'prompt_example',
  }
  const parsed = featureSchema.safeParse(label)
  return parsed.success ? parsed.data : (label && Object.hasOwn(aliases, label) ? aliases[label] : 'ai_other')
}

function dispatch(event: WireEvent, owner: number, endpoint: string, auth: ReturnType<typeof captureCollectorAuth>) {
  if (generation !== owner || !isCollectorSite() || Date.now() < cooldownUntil) {
    dropped++
    return
  }
  if (active.size >= MAX_IN_FLIGHT) {
    // An operation event (or summary attempt) is the only record of a user operation and gets the
    // whole queue; a custom summary request may use half, and is the first to give way.
    const queued = { event, owner, endpoint, auth }
    const isAttempt = isSummaryAttemptEvent(event)
    const isTemplate = (event.schema_version === 9 || event.schema_version >= 10) && 'template' in event.diagnostics
    if (isAttempt || event.sample_kind === 'feature') {
      if (pending.length >= MAX_PENDING) {
        const templateIndex = pending.findIndex(item => item.event.schema_version === 9 ||
          (item.event.schema_version >= 10 && 'template' in item.event.diagnostics))
        if (templateIndex < 0) { dropped++; return }
        pending.splice(templateIndex, 1)
        dropped++
      }
      pending.push(queued)
    } else if (isTemplate && pending.filter(item => item.event.schema_version === 9 ||
      (item.event.schema_version >= 10 && 'template' in item.event.diagnostics)).length < MAX_PENDING / 2 && pending.length < MAX_PENDING) {
      pending.push(queued)
    } else dropped++
    return
  }
  const controller = new AbortController()
  active.add(controller)
  let onAbort: () => void = () => {}
  const aborted = new Promise<never>((_resolve, reject) => {
    onAbort = () => reject(new Error('collector_cancelled'))
    controller.signal.addEventListener('abort', onAbort, { once: true })
  })
  const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
  // Defer even the fetch invocation. The clinical caller never awaits this promise.
  const send = Promise.resolve().then(async () => {
    if (generation !== owner || !isCollectorSite() || controller.signal.aborted) return
    const permission = await collectorNetworkPermission(endpoint)
    if (generation !== owner || !isCollectorSite() || controller.signal.aborted) return
    if (permission?.state !== 'granted') {
      dropped++ // A permission skip is not a transport failure/cooldown.
      return
    }
    const credential = await auth
    if (generation !== owner || !isCollectorSite() || controller.signal.aborted) return
    const token = await credential?.getToken()
    if (!token) throw new Error('collector_auth_unavailable')
    if (generation !== owner || !isCollectorSite() || controller.signal.aborted) return
    // PermissionStatus is live: do not send if consent changed while awaiting auth.
    if (permission.state !== 'granted') { dropped++; return }
    const response = await fetch(endpoint, {
      method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
      body: JSON.stringify(event), signal: controller.signal, credentials: 'omit',
      referrerPolicy: 'no-referrer', redirect: 'error', cache: 'no-store',
    })
    // Ignore bodies: neither error echo nor clinical content enters local logs.
    void response.body?.cancel().catch(() => {})
    if (generation !== owner) return
    if (response.status !== 200 && response.status !== 201) {
      throw new Error('collector_rejected')
    }
    sent++
    failures = 0
  })
  void Promise.race([send, aborted]).catch(() => {
    dropped++
    if (generation === owner && ++failures >= 3) cooldownUntil = Date.now() + 60_000
  }).finally(() => { clearTimeout(timer); controller.signal.removeEventListener('abort', onAbort); active.delete(controller)
    while (pending.length && active.size < MAX_IN_FLIGHT) {
      const next = pending.shift()!
      dispatch(next.event, next.owner, next.endpoint, next.auth)
    }
  })
}

/** Captures exact resource counts and a token estimate bucket at START; rechecks site at END/send.
 * A request made inside an operation is recorded into that operation's one event instead of
 * being sent on its own. */
export function beginCollectorObservation(input: Start): Observation {
  try {
    if (input.sampleKind === 'request' && input.operation) return input.operation.observeRequest(input)
    return observe(input)
  } catch { return NOOP }
}

function observe(input: Start, collect?: (event: WireEvent) => void,
  source = { version: readLocalBundleVersion() }): Observation {
  try {
    if (!isCollectorSite()) return NOOP
    const endpoint = configuredEndpoint()
    if (!endpoint) return NOOP
    const owner = generation
    const browser = browserIdentity()
    const auth = collect ? null : captureCollectorAuth().catch(() => null)
    const started = nowMs()
    const id = crypto.randomUUID()
    const loaded = counts(input.counts)
    const prepared = counts(input.fedCounts, true)
    const tokens = tokenBucket(input.contextTokens)
    const feature = collectorFeature(input.feature)
    const mode = input.mode
    const kind = input.sampleKind
    const configured = modelInfo(input.modelId, input.provider)
    const provider = input.provider
    const trimmed = input.contextTrimmed
    const trimBefore = tokenBucket(input.contextTrim?.originalTokens), trimAfter = tokenBucket(input.contextTrim?.adaptedTokens)
    const template = feature === 'insights' && kind === 'request' ? templateLabel(input.template) : undefined
    let ended = false
    let firstChunk: number | undefined
    const requests: CollectorRequest[] = []
    const requestSnapshots: Array<() => void> = []
    let requestCount = 0
    const operation: CollectorOperation | undefined = kind === 'feature' ? {
      observeRequest: (child) => {
        if (ended || generation !== owner || !isCollectorSite()) return NOOP
        requestCount++
        // Past the detail cap the request is only counted, but a summary attempt is still sent.
        if (requests.length >= MAX_COLLECTOR_REQUEST_DETAILS) return observe({ ...child, operation: undefined }, (event) => {
          if (isSummaryAttemptEvent(event)) dispatch(event, owner, endpoint, captureCollectorAuth().catch(() => null))
        }, source)
        const index = requests.length
        const childStarted = nowMs()
        requests.push({ ...modelInfo(child.modelId, child.provider), model_source: 'configured', latency_ms: 0,
          status: 'incomplete', error_class: null, response_complete: null, phase: 'unknown', mode: child.mode })
        const observation = observe({ ...child, operation: undefined }, (event) => {
          // A summary attempt (v7) is still sent on its own as soon as it ends, so a summary the
          // user abandons keeps its per-attempt diagnostics; the operation names its run (v8).
          if (isSummaryAttemptEvent(event)) dispatch(event, owner, endpoint, captureCollectorAuth().catch(() => null))
          if (ended) return
          const d = event.diagnostics
          requests[index] = { provider: event.provider, model: event.model, model_source: event.model_source,
            latency_ms: event.latency_ms, status: event.status, error_class: event.error_class,
            response_complete: event.response_complete, phase: d.phase, mode: d.mode,
            ...(d.first_chunk_ms !== undefined ? { first_chunk_ms: d.first_chunk_ms } : {}),
            ...(d.http_status !== undefined ? { http_status: d.http_status } : {}),
            ...('usage' in d && d.usage ? { usage: d.usage } : {}),
            ...('gateway_error_code' in d && d.gateway_error_code !== undefined ? { gateway_error_code: d.gateway_error_code } : {}),
            ...('upstream_attempted' in d && d.upstream_attempted !== undefined ? { upstream_attempted: d.upstream_attempted } : {}),
            ...('gateway_request_id' in d && d.gateway_request_id !== undefined ? { gateway_request_id: d.gateway_request_id } : {}),
            ...('finish_reason' in d && d.finish_reason !== undefined ? { finish_reason: d.finish_reason } : {}),
            ...('abort_reason' in d && d.abort_reason !== undefined ? { abort_reason: d.abort_reason } : {}) }
        }, source)
        // A parent may end before a cancelled transport reports; keep an explicit incomplete entry.
        requestSnapshots.push(() => {
          if (requests[index].status === 'incomplete')
            requests[index].latency_ms = Math.min(86_400_000, Math.max(0, Math.round(nowMs() - childStarted)))
        })
        return observation
      },
    } : undefined
    return {
      operation,
      firstChunk: () => { try { firstChunk ??= Math.max(0, Math.round(nowMs() - started)) } catch {} },
      finish: (result) => {
        try {
          if (ended) return
          ended = true
          if (generation !== owner || !isCollectorSite()) return
          for (const snapshot of requestSnapshots) snapshot()
          // A dated revision of the selected model is that model, not an unknown one.
          const measured = configured.provider === 'custom' || !result.modelId || sameModelVersion(input.modelId, result.modelId)
            ? configured : modelInfo(result.modelId, provider)
          // v8: a summary operation that knows its run; v6: any other operation; v7/v5: requests.
          const runId = !result.summaryAttempt && feature === 'summary' && kind === 'feature' ? result.summaryRunId : undefined
          const version = 12
          const usage = tokenUsage(result.usage)
          const parsed = collectorEventV12Schema.safeParse({
            schema_version: version, app_surface: collectorAppSurface(), ...browser, event_id: id, occurred_at: new Date().toISOString(), site: 'vghtpe',
            feature, ...measured, model_source: result.modelSource ?? 'configured', sample_kind: kind,
            latency_ms: Math.max(0, Math.round(nowMs() - started)),
            status: result.outcome === 'ok' ? 'completed' : result.outcome === 'aborted' ? 'aborted' : 'error',
            error_class: result.outcome === 'ok' ? null : result.outcome,
            response_complete: result.responseComplete ?? null,
            app_version: process.env.NEXT_PUBLIC_COLLECTOR_APP_VERSION || '0.0.0',
            build_revision: process.env.NEXT_PUBLIC_COLLECTOR_BUILD_REVISION || 'unknown',
            ...(source.version ? { medcloud_extension_version: source.version } : {}),
            diagnostics: { phase: result.phase ?? 'unknown', mode,
              ...(loaded ? { loaded } : {}), ...(prepared ? { prepared, prepared_count_basis: 'structured_input_upper_bound' } : {}),
              ...(tokens ? { context_tokens_bucket: tokens } : {}),
              ...(firstChunk !== undefined ? { first_chunk_ms: firstChunk } : {}),
              ...(result.httpStatus !== undefined ? { http_status: result.httpStatus } : {}),
              // A gateway failure describes a request that did not complete; drop it otherwise rather than lose the event.
              ...(result.outcome !== 'ok' ? result.gateway : {}),
              ...(result.finishReason ? { finish_reason: result.finishReason } : {}),
              ...(result.abortReason && (result.outcome === 'aborted' || result.outcome === 'timeout') ? { abort_reason: result.abortReason } : {}),
              ...(usage ? { usage } : {}),
              ...(result.summaryCards ? { summary_cards: result.summaryCards } : {}),
              ...(result.summaryAttempt ? { summary_attempt: result.summaryAttempt } : {}),
              ...(runId ? { summary_run_id: runId } : {}),
              ...(template ? { template } : {}),
              ...(typeof trimmed === 'boolean' ? { context_trimmed: trimmed } : {}),
              // Which record types the fitting cut is not known here: `prepared` also reflects the user's own
              // data selection, so no category is claimed.
              ...(trimmed === true && trimBefore && trimAfter ? { context_trim: { before: trimBefore, after: trimAfter, categories: [] } } : {}),
              ...(kind === 'feature' && requestCount > 0 ? { requests: { count: requestCount, omitted: requestCount - requests.length, details: requests } } : {}),
            },
          })
          if (!parsed.success) { dropped++; return }
          if (collect) collect(parsed.data as WireEvent)
          else if (auth) dispatch(parsed.data as WireEvent, owner, endpoint, auth)
        } catch { /* Telemetry must not affect clinical outcomes, even synchronously. */ }
      },
    }
  } catch { return NOOP }
}

/** A thumbs-up or thumbs-down on one summary run: its random run ID and the rating, nothing else.
 *  Built once per rating so a resend keeps its event ID (the Collector keeps an identical resend
 *  once). Null off the 北榮 entry or when it would not validate. */
export function summaryRatingEvent(rating: SummaryRatingEvent['rating'], runId: string): SummaryRatingEvent | null {
  try {
    if (!isCollectorSite() || !configuredEndpoint()) return null
    const parsed = summaryRatingEventSchema.safeParse({
      schema_version: 1, event: 'summary_rating', event_id: crypto.randomUUID(),
      occurred_at: new Date().toISOString(), site: 'vghtpe', app_surface: collectorAppSurface(),
      app_version: process.env.NEXT_PUBLIC_COLLECTOR_APP_VERSION || '0.0.0',
      build_revision: process.env.NEXT_PUBLIC_COLLECTOR_BUILD_REVISION || 'unknown',
      rating, run_id: runId,
    })
    return parsed.success ? parsed.data : null
  } catch { return null }
}

/** Never prompts for network permission. True only when the Collector accepted the event; any failure resolves false. */
export async function postSummaryRatingEvent(event: SummaryRatingEvent): Promise<boolean> {
  try {
    const endpoint = configuredEndpoint()
    if (!endpoint || !isCollectorSite()) return false
    const auth = captureCollectorAuth().catch(() => null)
    const permission = await collectorNetworkPermission(endpoint)
    if (permission?.state !== 'granted') return false
    const token = await (await auth)?.getToken()
    if (!token || !isCollectorSite()) return false
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS)
    try {
      const response = await fetch(endpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(event), signal: controller.signal, credentials: 'omit',
        referrerPolicy: 'no-referrer', redirect: 'error', cache: 'no-store',
      })
      void response.body?.cancel().catch(() => {})
      return response.status === 200 || response.status === 201
    } finally { clearTimeout(timer) }
  } catch { return false }
}

/** Sends a rating in the background on the 北榮 entry only; any failure is dropped. */
export function sendSummaryRatingEvent(rating: SummaryRatingEvent['rating'], runId: string): void {
  const event = summaryRatingEvent(rating, runId)
  if (event) void postSummaryRatingEvent(event)
}

declare global {
  interface Window {
    mediprismaCollector?: { status: typeof collectorStatus }
  }
}
// Read-only diagnostics. No manual enablement, credentials in storage, or health probes.
if (typeof window !== 'undefined') {
  window.mediprismaCollector = Object.freeze({ status: collectorStatus })
  window.addEventListener('pagehide', cancelCollectorRequests)
}
