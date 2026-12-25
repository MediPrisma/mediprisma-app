// 「改用雲端 Gemini」是這個分頁的工作階段覆寫（#773）：讀取模型時把院內模型換成
// 該功能預設的 Gemini，不改寫存在 localStorage 的模型偏好，所以新分頁、院內恢復後
// 仍是醫師原本的選擇。
import {
  VGTPE_TVGHBRAIN_GATEWAY_LOGICAL_MODEL_ID,
  VGTPE_TVGHBRAIN_LOGICAL_MODEL_ID,
} from '@/src/application/launch/medcloud-launch-context'
import {
  type IntranetFallbackDecision,
  useIntranetFallbackStore,
} from '@/src/application/stores/intranet-fallback.store'
import { INTRANET_LUNA_ID, intranetGatewayAvailable } from '@/src/infrastructure/ai/interceptors/intranet-fetch'
import { currentLaunchSite } from '@/src/shared/utils/launch-site'

/** 走院內網路的模型：tvghbrain（直連、經 gateway），以及院內入口上的 Luna。 */
export function isIntranetModelId(modelId: string | null | undefined): boolean {
  if (!modelId) return false
  return modelId === VGTPE_TVGHBRAIN_LOGICAL_MODEL_ID
    || modelId === VGTPE_TVGHBRAIN_GATEWAY_LOGICAL_MODEL_ID
    || (modelId === INTRANET_LUNA_ID && intranetGatewayAvailable())
}

/** 院區入口上已改用 Gemini 時，院內模型讀成 `fallbackModelId`；其他模型、沒帶院區的頁面原樣。 */
export function withIntranetFallback(
  modelId: string,
  fallbackModelId: string,
  decision: IntranetFallbackDecision = useIntranetFallbackStore.getState().decision,
): string {
  return decision === 'gemini' && currentLaunchSite() !== null && isIntranetModelId(modelId)
    ? fallbackModelId
    : modelId
}

export function useIntranetFallbackModel(modelId: string, fallbackModelId: string): string {
  const decision = useIntranetFallbackStore((state) => state.decision)
  return withIntranetFallback(modelId, fallbackModelId, decision)
}

/** 醫師在模型選單手動選回院內模型：這個分頁回到院內，不再覆寫、也不再詢問。 */
export function releaseIntranetFallbackFor(modelId: string): void {
  const store = useIntranetFallbackStore.getState()
  if (store.decision === 'gemini' && isIntranetModelId(modelId)) store.choose('keep')
}
