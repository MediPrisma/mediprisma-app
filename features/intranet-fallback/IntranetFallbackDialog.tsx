"use client"

// 連不到院內 AI 時的詢問（#773）。文案照計劃「連不到院內模型時」，本院與分院的
// 稱呼由院區清單決定，這裡不判斷是哪一院。
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog"
import { chooseIntranetFallback } from "@/src/application/providers/intranet-fallback.provider"
import { useIntranetFallbackStore } from "@/src/application/stores/intranet-fallback.store"
import { siteDefinition } from "@/src/shared/constants/sites.constants"
import { currentLaunchSite } from "@/src/shared/utils/launch-site"

export function IntranetFallbackDialog() {
  const open = useIntranetFallbackStore((state) => state.promptOpen)
  const site = currentLaunchSite()
  if (!open || !site) return null
  const notice = siteDefinition(site).intranetUnreachableNotice

  return (
    // 按 Esc 關掉等同維持院內模型，這個工作階段不再問。
    <AlertDialog open onOpenChange={(next) => { if (!next) chooseIntranetFallback("keep") }}>
      <AlertDialogContent>
        <AlertDialogHeader>
          <AlertDialogTitle>{notice}</AlertDialogTitle>
          <AlertDialogDescription>
            是否改用雲端 Gemini？本次工作階段的病歷內容會傳送至雲端處理。
          </AlertDialogDescription>
        </AlertDialogHeader>
        <AlertDialogFooter>
          <AlertDialogCancel onClick={() => chooseIntranetFallback("keep")}>維持院內模型</AlertDialogCancel>
          <AlertDialogAction onClick={() => chooseIntranetFallback("gemini")}>改用雲端 Gemini</AlertDialogAction>
        </AlertDialogFooter>
      </AlertDialogContent>
    </AlertDialog>
  )
}
