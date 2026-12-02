"use client"

// The header's 回報 (#645): the page is captured first, then the panel opens
// (loaded on first use only).
import { useState } from "react"
import dynamic from "next/dynamic"
import { Flag } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useLanguage } from "@/src/application/providers/language.provider"
import { usePatient } from "@/src/application/hooks/patient/use-patient-query.hook"
import { cn } from "@/src/shared/utils/cn.utils"
import { captureReportScreenshot, patientSecrets, type ReportScreenshot } from "../screenshot"

const QuickReportPanel = dynamic(
  () => import("./QuickReportPanel").then((module) => module.QuickReportPanel),
  { ssr: false },
)

export function QuickReportButton({ className }: { className?: string }) {
  const { t } = useLanguage()
  const label = ((t as any).quickReport?.button as string | undefined) ?? "回報"
  const { patient } = usePatient()
  const [open, setOpen] = useState(false)
  const [screenshot, setScreenshot] = useState<ReportScreenshot>({ status: "capturing" })
  const dropScreenshot = (next: ReportScreenshot) => setScreenshot((current) => {
    if (current.status === "ready") URL.revokeObjectURL(current.url)
    return next
  })
  const report = () => {
    if (open) return
    dropScreenshot({ status: "capturing" })
    void captureReportScreenshot(patientSecrets(patient), () => setOpen(true)).then(dropScreenshot)
  }

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={report}
        aria-haspopup="dialog"
        aria-label={label}
        title={label}
        className={cn("h-9 w-auto gap-1.5 px-2.5 shadow-none hover:shadow-none max-md:h-[44px] max-md:min-w-[44px]", className)}
      >
        <Flag className="h-4 w-4" aria-hidden="true" />
        <span className="max-md:hidden">{label}</span>
      </Button>
      {open && (
        <QuickReportPanel
          open={open}
          onOpenChange={setOpen}
          screenshot={screenshot}
          onRemoveScreenshot={() => dropScreenshot({ status: "removed" })}
        />
      )}
    </>
  )
}
