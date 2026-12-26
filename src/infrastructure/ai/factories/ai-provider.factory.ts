/**
 * AI Provider Factory
 * Creates AI providers (OpenAI/Gemini) with proxy or direct API configuration
 */

import { withModelReporting } from '../streaming/model-reporting.middleware'
import { createIntranetProvider } from './intranet-provider'
import { INTRANET_LUNA_ID, intranetGatewayAvailable, intranetLunaFallbackAvailable } from '../interceptors/intranet-fetch'
import { withOpenAiStatelessResponses } from '../streaming/openai-stateless.middleware'
import { withGeminiThinkingLevel } from '../streaming/gemini-thinking.middleware'
import { withModelReasoningDefaults } from '../streaming/model-reasoning.middleware'
import { withClaudeThinkingDefault } from '../interceptors/claude-thinking-fetch'
import { createOpenAI } from '@ai-sdk/openai'
import { createGoogleGenerativeAI } from '@ai-sdk/google'
import { createAnthropic } from '@ai-sdk/anthropic'
import { ENV_CONFIG } from '@/src/shared/config/env.config'
import {
  getModelDefinitionOrThrow,
  isProxyEligibleModel,
  isCustomOpenAiModelId,
  type ModelDefinition,
  type ModelProvider,
} from '@/src/shared/constants/ai-models.constants'
import type { OpenAiCompatibleConfig } from '@/src/shared/types/openai-compatible.types'
import { isOpenAiCompatibleRuntimeReady } from '@/src/shared/utils/openai-compatible.utils'
import { proxyFetchInterceptor } from '../interceptors/proxy-fetch.interceptor'
import {
  createOpenAiCompatibleChatModel,
  createConfiguredOpenAiCompatibleFetch,
} from '../openai-compatible/openai-compatible.client'

export interface ProviderConfig {
  modelId: string
  apiKey?: string
  useProxy: boolean
  onModelReported?: (modelId: string | null) => void
  onModelUnreported?: () => void
  openAiCompatible?: OpenAiCompatibleConfig | null
  /** Per-request: turn the endpoint's hidden reasoning off (custom only). */
  hiddenReasoning?: 'off'
  /** A hospital-model fallback: only the intranet Luna, never a cloud route. */
  intranetOnly?: boolean
}

export interface ProviderResult {
  model: any
  isGemini: boolean
}

export class AiProviderFactory {
  /**
   * Create AI provider with appropriate configuration
   */
  create(config: ProviderConfig): ProviderResult {
    const result = this.createProvider(config)
    const model = withModelReasoningDefaults(result.model, getModelDefinitionOrThrow(config.modelId))
    return { ...result, model: withModelReporting(model, result.isGemini, config.onModelReported, config.onModelUnreported) }
  }

  private createProvider(config: ProviderConfig): ProviderResult {
    if (config.intranetOnly) {
      if (config.modelId !== INTRANET_LUNA_ID || !intranetLunaFallbackAvailable()) {
        throw new Error('院內 GPT 備援僅供北榮院內入口使用')
      }
      return createIntranetProvider()
    }
    if (config.modelId === INTRANET_LUNA_ID && intranetGatewayAvailable()) return createIntranetProvider()
    const isCustom = isCustomOpenAiModelId(config.modelId)
    if (isCustom) {
      return this.createOpenAiCompatibleProvider(config.openAiCompatible, config.hiddenReasoning)
    }
    const definition = getModelDefinitionOrThrow(config.modelId)

    if (config.useProxy) {
      if (!isProxyEligibleModel(definition)) {
        throw new Error(`Model ${config.modelId} is not eligible for the MediPrisma proxy`)
      }
      return this.createProxyProvider(definition)
    } else {
      if (!config.apiKey) throw new Error(`API key is required for model ${config.modelId}`)
      return this.createDirectProvider(definition, config.apiKey)
    }
  }

  /**
   * Create provider with proxy configuration
   */
  private createProxyProvider(definition: ModelDefinition): ProviderResult {
    const { id: modelId, provider } = definition
    if (provider === 'custom') {
      throw new Error('OpenAI-compatible endpoints must be called directly from the browser')
    }
    const proxyUrl =
      provider === 'gemini' ? ENV_CONFIG.geminiProxyUrl :
      provider === 'claude' ? ENV_CONFIG.claudeProxyUrl :
      ENV_CONFIG.chatProxyUrl

    const customFetch = proxyFetchInterceptor.createProxyFetch({
      proxyUrl,
      proxyClientKey: ENV_CONFIG.proxyClientKey,
      isGemini: provider === 'gemini',
      isClaude: provider === 'claude',
      modelId,
    })

    if (provider === 'gemini') {
      const sdk = createGoogleGenerativeAI({
        baseURL: proxyUrl,
        apiKey: 'proxy', // Dummy key required by SDK
        fetch: customFetch,
      })
      return { model: withGeminiThinkingLevel(sdk(modelId), definition.thinkingLevel), isGemini: true }
    }
    if (provider === 'claude') {
      const sdk = createAnthropic({
        baseURL: proxyUrl,
        apiKey: 'proxy', // Dummy key required by SDK
        fetch: withClaudeThinkingDefault(customFetch, definition.thinkingMode),
      })
      return { model: sdk(modelId), isGemini: false }
    }
    const sdk = createOpenAI({
      baseURL: proxyUrl,
      apiKey: 'proxy', // Dummy key required by SDK
      fetch: customFetch,
    })
    if (definition.apiSurface === 'openai-chat-completions') {
      return { model: sdk.chat(modelId), isGemini: false }
    }
    if (definition.apiSurface === 'openai-responses') {
      return { model: withOpenAiStatelessResponses(sdk.responses(modelId)), isGemini: false }
    }
    throw new Error(`OpenAI model ${modelId} has incompatible API surface ${definition.apiSurface}`)
  }

  /**
   * Create provider with direct API access
   */
  private createDirectProvider(definition: ModelDefinition, apiKey: string): ProviderResult {
    const { id: modelId, provider } = definition
    if (provider === 'custom') {
      throw new Error('OpenAI-compatible connection profile is missing')
    }
    if (provider === 'gemini') {
      const sdk = createGoogleGenerativeAI({ apiKey })
      return { model: withGeminiThinkingLevel(sdk(modelId), definition.thinkingLevel), isGemini: true }
    }
    if (provider === 'claude') {
      const sdk = createAnthropic({
        apiKey,
        fetch: withClaudeThinkingDefault(globalThis.fetch, definition.thinkingMode),
        // Anthropic blocks browser-origin calls unless explicitly opted in;
        // BYO-key direct mode runs in the browser by design here
        headers: { 'anthropic-dangerous-direct-browser-access': 'true' },
      })
      return { model: sdk(modelId), isGemini: false }
    }
    const sdk = createOpenAI({ apiKey })
    if (definition.apiSurface === 'openai-responses') {
      return { model: sdk.responses(modelId), isGemini: false }
    }
    if (definition.apiSurface === 'openai-chat-completions') {
      return { model: sdk.chat(modelId), isGemini: false }
    }
    throw new Error(`OpenAI model ${modelId} has incompatible API surface ${definition.apiSurface}`)
  }

  private createOpenAiCompatibleProvider(
    config: OpenAiCompatibleConfig | null | undefined,
    hiddenReasoning?: 'off',
  ): ProviderResult {
    if (!isOpenAiCompatibleRuntimeReady(config)) {
      throw new Error('OpenAI-compatible endpoint is not configured')
    }
    // Chat Completions is the compatibility contract used by vLLM, Ollama,
    // LM Studio and hospital gateways. The user's real upstream id is sent;
    // the logical sentinel never leaves the browser.
    return {
      model: createOpenAiCompatibleChatModel(config, {
        fetchImpl: createConfiguredOpenAiCompatibleFetch(config, { hiddenReasoning }),
      }),
      isGemini: false,
    }
  }

  /**
   * Validate proxy availability
   */
  validateProxyAvailability(modelId: string): { available: boolean; error?: string } {
    if (modelId === INTRANET_LUNA_ID && intranetGatewayAvailable()) return { available: true }
    let definition: ModelDefinition
    try {
      definition = getModelDefinitionOrThrow(modelId)
    } catch (error) {
      return { available: false, error: error instanceof Error ? error.message : 'Unsupported AI model' }
    }
    const provider: ModelProvider = definition.provider

    if (provider === 'custom') {
      return {
        available: false,
        error: 'OpenAI-compatible endpoints do not use the MediPrisma proxy.',
      }
    }

    if (!isProxyEligibleModel(definition)) {
      return {
        available: false,
        error: 'This model requires a personal provider API key.',
      }
    }

    if (provider === 'gemini' && !ENV_CONFIG.hasGeminiProxy) {
      return {
        available: false,
        error: 'Gemini models require an API key for AI chat. Please add your Gemini API key in Settings or switch to an OpenAI model.',
      }
    }

    if (provider === 'claude' && !ENV_CONFIG.hasClaudeProxy) {
      return {
        available: false,
        error: 'Claude proxy is not available. Please add your Claude API key in Settings.',
      }
    }

    if (provider === 'openai' && !ENV_CONFIG.hasChatProxy) {
      return {
        available: false,
        error: 'OpenAI proxy is not available. Please add your OpenAI API key in Settings.',
      }
    }

    return { available: true }
  }
}
