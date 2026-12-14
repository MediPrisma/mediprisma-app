// 連到院內 AI 的結果（#773）。只分這四種，詢問改用雲端 Gemini 的流程只對
// 「unreachable」反應：
//
// - ok：服務有回應且成功。
// - not-authorized：瀏覽器尚未允許這個頁面連區域網路（Local Network Access），
//   沒有真的連線。維持現況：不顯示經 gateway 的院內模型，也不詢問。
// - unreachable：連不上或逾時（VPN 沒連、院內服務停了、DNS 查不到）。
// - error：服務有回應但回錯誤（401、額度用完、5xx…），顯示原本的錯誤。
//
// 只記結果種類，不記網址、內容或病人資料。
//
// 串流已收到回應標頭之後才停住（逾時）的情況，fetch 這一層已經回報過 ok，
// 由串流的逾時處理點另外回報 unreachable（ai-sdk-stream.adapter、深度模式）。
import { localNetworkPermission } from '@/src/shared/utils/local-network-permission'

/** 北榮院內 tvghbrain 直連端點（擴充功能帶入憑證）。這是院內服務網址，不是院區。 */
export const HOSPITAL_TVGHBRAIN_BASE_URL = 'https://whisper.vghtpe.gov.tw:30001/v1'

export function isHospitalTvghbrainBaseUrl(baseUrl: string): boolean {
  try { return new URL(baseUrl).origin === new URL(HOSPITAL_TVGHBRAIN_BASE_URL).origin } catch { return false }
}

/** 這個 OpenAI 相容設定是否走院內網路（經 VM gateway，或 tvghbrain 直連）。 */
export function isIntranetOpenAiCompatible(config: { baseUrl: string; transport?: string } | null | undefined): boolean {
  if (!config) return false
  return config.transport === 'intranet-ai-gateway' || isHospitalTvghbrainBaseUrl(config.baseUrl)
}

export type IntranetConnectionOutcome = 'ok' | 'not-authorized' | 'unreachable' | 'error'

type Listener = (outcome: IntranetConnectionOutcome) => void
const listeners = new Set<Listener>()

/** 訂閱院內 AI 的連線結果；回傳取消訂閱。 */
export function onIntranetConnectionOutcome(listener: Listener): () => void {
  listeners.add(listener)
  return () => { listeners.delete(listener) }
}

export function reportIntranetConnectionOutcome(outcome: IntranetConnectionOutcome): void {
  for (const listener of [...listeners]) {
    try { listener(outcome) } catch { /* 一個訂閱者出錯不影響其他人與請求本身 */ }
  }
}

function isTimeout(reason: unknown): boolean {
  return reason instanceof Error && reason.name === 'TimeoutError'
}

/**
 * 依一次 fetch 的結局分類。`error` 是 fetch 丟出的例外（沒有就傳 undefined）；
 * `signal` 是呼叫端的中止訊號：使用者取消、換病人等主動中止不算連線結果（null），
 * 逾時則算「連不上或逾時」。
 */
export function classifyIntranetFetch(
  result: { response: Response } | { error: unknown },
  signal?: AbortSignal | null,
): IntranetConnectionOutcome | null {
  if ('response' in result) return result.response.ok ? 'ok' : 'error'
  if (signal?.aborted) return isTimeout(signal.reason) ? 'unreachable' : null
  if (isTimeout(result.error)) return 'unreachable'
  // 使用者自己中止、但 signal 不是這一個（例如 SDK 另包一層）時，例外是 AbortError。
  if (result.error instanceof Error && result.error.name === 'AbortError') return null
  // fetch 連不上一律是 TypeError（Chrome「Failed to fetch」、Safari「Load failed」）。
  return result.error instanceof TypeError ? 'unreachable' : null
}

function requestUrl(input: Parameters<typeof fetch>[0]): string | null {
  try {
    return typeof input === 'string' ? input : input instanceof URL ? input.href : (input as Request).url
  } catch { return null }
}

/**
 * 連線失敗（TypeError）時再看瀏覽器的區域網路權限：明確拒絕或還沒允許，是
 * 「未授權」而不是「連不上」。查不到權限（舊瀏覽器、查詢失敗）照連不上算。
 */
async function refineByPermission(
  outcome: IntranetConnectionOutcome,
  input: Parameters<typeof fetch>[0],
): Promise<IntranetConnectionOutcome> {
  if (outcome !== 'unreachable') return outcome
  const url = requestUrl(input)
  if (!url) return outcome
  const permission = await localNetworkPermission(url)
  return permission && permission.state !== 'granted' ? 'not-authorized' : outcome
}

/** 包一層 fetch：照常回傳或丟出，同時回報這次連到院內 AI 的結果。 */
export function observeIntranetFetch(fetchImpl: typeof fetch): typeof fetch {
  return async (input, init) => {
    const signal = init?.signal ?? (typeof Request !== 'undefined' && input instanceof Request ? input.signal : null)
    let response: Response
    try {
      response = await fetchImpl(input, init)
    } catch (error) {
      const outcome = classifyIntranetFetch({ error }, signal)
      if (outcome) reportIntranetConnectionOutcome(await refineByPermission(outcome, input).catch(() => outcome))
      throw error
    }
    const outcome = classifyIntranetFetch({ response }, signal)
    if (outcome) reportIntranetConnectionOutcome(outcome)
    return response
  }
}
