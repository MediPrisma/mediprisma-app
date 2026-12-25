/**
 * Browser-owned connection profile for an OpenAI Chat Completions compatible
 * endpoint. `modelId` is the actual upstream model name sent to the
 * hospital/local server; a profile's separate stable id owns UI selection.
 */
/** `intranet-ai-gateway` is launch-provisioned only: the 北榮 VM gateway holds
 * the upstream key and the browser sends a Firebase ID token instead. */
export type OpenAiCompatibleTransport = 'direct' | 'mediprisma-gateway' | 'intranet-ai-gateway'
export type OpenAiCompatibleContextWindowSource = 'suggested' | 'detected' | 'manual'
export type OpenAiCompatibleAgentMode = 'auto' | 'standard'
export type OpenAiCompatibleAgentCapability = 'unknown' | 'verified' | 'unsupported'
export type OpenAiCompatibleConversationMode = 'standard' | 'deep-agent'

export interface OpenAiCompatibleConfig {
  enabled: boolean
  /** Canonical API base. Settings may accept a full `/chat/completions` URL,
   *  but the store strips that fixed suffix for SDK and Gateway routing. */
  baseUrl: string
  modelId: string
  apiKey: string | null
  /** Explicit data path. Missing legacy values always migrate to direct so a
   *  profile can never begin traversing Firebase without user consent. */
  transport?: OpenAiCompatibleTransport
  /** Upstream model's total context window. Optional only for migrating
   *  profiles saved before this setting existed. */
  contextWindowTokens?: number
  /** How the editable window was last chosen. Missing configured profiles are
   *  migrated as manual so a future probe cannot overwrite a legacy value. */
  contextWindowSource?: OpenAiCompatibleContextWindowSource
  /** User-selected conversation policy for this exact connection identity.
   * `auto` trusts a successful, patient-free tool-call capability probe, or an
   * explicit non-persisted launch attestation on a runtime-only profile;
   * `standard` never sends Agent tools. Missing, legacy manual-deep, and
   * identity-changed values normalize/reset to `auto`, which otherwise fails
   * closed to standard chat until verified. */
  agentMode?: OpenAiCompatibleAgentMode
  /** Result of the latest tool-call capability probe for this exact endpoint,
   * upstream model, transport, and credential. */
  agentCapability?: OpenAiCompatibleAgentCapability
  /** Epoch milliseconds for the latest capability probe, or null when this
   * profile has not been tested (including invalidated legacy results). */
  agentCapabilityTestedAt?: number | null
}

/** A browser-owned connection that can be selected independently from other
 * OpenAI-compatible endpoints. `profileId` is a stable, non-secret identifier;
 * it must never be derived from the endpoint URL or API key. */
export interface OpenAiCompatibleProfile extends OpenAiCompatibleConfig {
  profileId: string
  /** Ephemeral launch-managed profile. Its credential exists only in the
   * current page runtime and must never enter browser persistence. */
  runtimeOnly?: boolean
  /** A launch integration may explicitly attest that its fixed upstream model
   * supports the Agent contract. This is runtime-only trust metadata, never a
   * substitute for or persisted result of the user endpoint capability probe. */
  trustedAgentRuntime?: boolean
}

/** Keep the Settings list and every hydration/decryption pass bounded. Ten is
 * ample for normal hospital/local use while keeping the model picker usable. */
export const MAX_OPENAI_COMPATIBLE_PROFILES = 10
export const LEGACY_OPENAI_COMPATIBLE_PROFILE_ID = 'legacy'

/** Safe starting point for a newly added local/custom model. Model size alone
 * does not determine context length; endpoint metadata and explicit user input
 * still take precedence over this fallback. */
export const DEFAULT_OPENAI_COMPATIBLE_CONTEXT_WINDOW = 262144
export const MIN_OPENAI_COMPATIBLE_CONTEXT_WINDOW = 1024
export const MAX_OPENAI_COMPATIBLE_CONTEXT_WINDOW = 2_000_000

/** Conservative migration fallbacks used only when runtime metadata is not
 *  available. The user can always override them in Settings. */
export function suggestedOpenAiCompatibleContextWindow(modelId: string): number {
  const id = modelId.trim().toLowerCase()
  // Nemotron Ultra can be configured for ~1M, but NVIDIA NIM's default runtime
  // window is 262,144. Endpoint-reported max_model_len takes precedence in UI.
  if (/nemotron-3-ultra-550b-a55b/.test(id)) return 262144
  // Qwen2.5-VL ships with a 128,000-token model limit (shown as 125K by
  // Ollama). Match this before the broader Qwen2.5 family fallback.
  if (/qwen2[._-]?5[._-]?vl/.test(id)) return 128000
  if (/qwen2[._-]?5/.test(id)) return 32768
  if (/qwen3/.test(id)) return 40960
  if (/llama[._-]?3[._-]?1/.test(id)) return 131072
  return DEFAULT_OPENAI_COMPATIBLE_CONTEXT_WINDOW
}

export function normalizeOpenAiCompatibleContextWindow(
  value: unknown,
  modelId = '',
): number {
  const parsed = typeof value === 'number' ? value : Number(value)
  if (
    Number.isFinite(parsed) &&
    parsed >= MIN_OPENAI_COMPATIBLE_CONTEXT_WINDOW &&
    parsed <= MAX_OPENAI_COMPATIBLE_CONTEXT_WINDOW
  ) {
    return Math.round(parsed)
  }
  return suggestedOpenAiCompatibleContextWindow(modelId)
}

export function normalizeOpenAiCompatibleContextWindowSource(
  value: unknown,
  hasConfiguredProfile = false,
): OpenAiCompatibleContextWindowSource {
  if (value === 'suggested' || value === 'detected' || value === 'manual') return value
  return hasConfiguredProfile ? 'manual' : 'suggested'
}

export const EMPTY_OPENAI_COMPATIBLE_CONFIG: Readonly<OpenAiCompatibleConfig> = {
  enabled: false,
  baseUrl: '',
  modelId: '',
  apiKey: null,
  transport: 'direct',
  contextWindowTokens: DEFAULT_OPENAI_COMPATIBLE_CONTEXT_WINDOW,
  contextWindowSource: 'suggested',
  agentMode: 'auto',
  agentCapability: 'unknown',
  agentCapabilityTestedAt: null,
}

export function normalizeOpenAiCompatibleAgentMode(
  value: unknown,
): OpenAiCompatibleAgentMode {
  return value === 'standard' ? value : 'auto'
}

export function normalizeOpenAiCompatibleAgentCapability(
  value: unknown,
): OpenAiCompatibleAgentCapability {
  return value === 'verified' || value === 'unsupported' ? value : 'unknown'
}

export function normalizeOpenAiCompatibleAgentCapabilityTestedAt(
  value: unknown,
): number | null {
  return typeof value === 'number' && Number.isSafeInteger(value) && value >= 0
    ? value
    : null
}

export function normalizeOpenAiCompatibleTransport(
  value: unknown,
): OpenAiCompatibleTransport {
  return value === 'mediprisma-gateway' || value === 'intranet-ai-gateway' ? value : 'direct'
}

export function createEmptyOpenAiCompatibleConfig(): OpenAiCompatibleConfig {
  return { ...EMPTY_OPENAI_COMPATIBLE_CONFIG }
}
