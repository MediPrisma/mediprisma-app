import { getProxyIdToken } from '../utils/proxy-auth'
import { launchSiteFromSearchParams } from '@/src/shared/utils/launch-site'
import { observeIntranetFetch } from '@/src/shared/utils/intranet-connection'

export const INTRANET_LUNA_ID = 'gpt-6-luna'
export const INTRANET_TVGHBRAIN_ID = 'tvghbrain3.5'

/** The unbilled chat path must never carry a request for a billed model. */
function isTvghbrainChatBody(body: BodyInit | null | undefined): boolean {
  if (typeof body !== 'string') return false
  try { return (JSON.parse(body) as { model?: unknown }).model === INTRANET_TVGHBRAIN_ID } catch { return false }
}

export function intranetMaxRetries(model: string | { modelId: string }): 0 | undefined {
  return (typeof model === 'string' ? model : model.modelId) === INTRANET_LUNA_ID ? 0 : undefined
}

const currentHref = () => typeof window === 'undefined' ? '' : window.location.href

function vghtpeLaunchOn(paths: readonly string[], href: string): boolean {
  if (!process.env.NEXT_PUBLIC_INTRANET_AI_ORIGIN) return false
  try {
    const url = new URL(href)
    return paths.some(path => url.pathname === path || url.pathname.startsWith(`${path}/`)) &&
      launchSiteFromSearchParams(url.searchParams) !== null
  } catch { return false }
}

/** Where clinicians may pick the intranet Luna themselves. */
export function intranetGatewayAvailable(href = currentHref()): boolean {
  return vghtpeLaunchOn(['/app-staging', '/app-hmc'], href)
}

/** Where a failed hospital-model request may be resent to GPT-6 Luna through
 * the hospital gateway (owner, 2026-12-10). The gateway forwards to Azure
 * GlobalStandard processing. Production /app gets the fallback only; its
 * picker does not offer the model. */
export function intranetLunaFallbackAvailable(href = currentHref()): boolean {
  return vghtpeLaunchOn(['/app', '/app-staging', '/app-hmc'], href)
}

/** Firebase authenticates the user; only the hospital VM holds the Azure key.
 * No retry/fallback: a lost response may already have incurred a charge. */
/** The one path each intranet caller may reach: Luna uses the Responses API,
 * the hospital-hosted TVGHBrain only Chat Completions. */
export type IntranetApiPath = '/v1/responses' | '/v1/chat/completions'

export function createIntranetFetch(
  origin: string,
  fetchImpl: typeof fetch = globalThis.fetch.bind(globalThis),
  path: IntranetApiPath = '/v1/responses',
): typeof fetch {
  const base = new URL(origin)
  if (base.protocol !== 'https:' || base.origin !== origin || base.username || base.password) {
    throw new Error('院內 AI 入口設定錯誤')
  }
  // 只觀察真的送出的那一次；上面這些本機檢查擋下的不算連線結果。
  const send = observeIntranetFetch(fetchImpl)
  return async (input, init) => {
    // Luna is billed, so it stays behind the intranet entries (on /app only as
    // a fallback, which the provider factory decides). TVGHBrain costs
    // nothing per token and appears wherever the gateway is reachable.
    if (path === '/v1/responses' && !intranetLunaFallbackAvailable()) throw new Error('院內 GPT 僅供北榮院內入口使用')
    const request = typeof Request !== 'undefined' && input instanceof Request ? input : undefined
    const url = new URL(request?.url ?? String(input))
    if (url.origin !== base.origin || url.pathname !== path || url.search || url.hash) {
      throw new Error('院內 AI 請求路徑不符')
    }
    const body = init?.body ?? (request ? await request.text() : undefined)
    if (path === '/v1/chat/completions' && !isTvghbrainChatBody(body)) {
      throw new Error('院內 gateway 這條路只送 TVGHBrain')
    }
    const token = await getProxyIdToken()
    if (!token) throw new Error('請先登入或等待訪客登入完成')
    // SDK headers, including its dummy key, never reach the server.
    const headers = new Headers({ 'Content-Type': 'application/json', Authorization: `Bearer ${token}` })
    return send(url, {
      ...init,
      method: init?.method ?? request?.method ?? 'POST',
      body,
      signal: init?.signal ?? request?.signal,
      headers, credentials: 'omit', redirect: 'error', referrerPolicy: 'no-referrer',
    })
  }
}
