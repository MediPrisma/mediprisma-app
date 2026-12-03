"use client"

// The header's 回報 (#645): opens the panel (loaded on first use only). The
// screenshot is taken only when the panel's checkbox is ticked.
import { useRef, useState } from "react"
import dynamic from "next/dynamic"
import { Flag } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useLanguage } from "@/src/application/providers/language.provider"
import { usePatient } from "@/src/application/hooks/patient/use-patient-query.hook"
import { cn } from "@/src/shared/utils/cn.utils"
import { captureReportScreenshot, patientSecrets, preloadScreenshot, type ReportScreenshot } from "../screenshot"

const QuickReportPanel = dynamic(
  () => import("./QuickReportPanel").then((module) => module.QuickReportPanel),
  { ssr: false },
)

export function QuickReportButton({ className }: { className?: string }) {
  const { t } = useLanguage()
  const label = ((t as any).quickReport?.button as string | undefined) ?? "回報"
  const { patient } = usePatient()
  const [open, setOpen] = useState(false)
  const [screenshot, setScreenshot] = useState<ReportScreenshot>({ status: "off" })
  const dropScreenshot = (next: ReportScreenshot) => setScreenshot((current) => {
    if (current.status === "ready") URL.revokeObjectURL(current.url)
    return next
  })
  // Unticking or closing bumps `captureId`, so a capture that finishes later
  // is dropped.
  const captureId = useRef(0)
  const attachScreenshot = (attach: boolean) => {
    const id = ++captureId.current
    dropScreenshot(attach ? { status: "capturing" } : { status: "off" })
    if (!attach) return
    void captureReportScreenshot(patientSecrets(patient)).then((result) => {
      if (captureId.current === id) dropScreenshot(result)
      else if (result.status === "ready") URL.revokeObjectURL(result.url)
    })
  }
  const report = () => {
    if (open) return
    dropScreenshot({ status: "off" })
    setOpen(true)
  }
  const close = (next: boolean) => {
    if (!next) captureId.current += 1
    setOpen(next)
  }

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={report}
        onPointerEnter={preloadScreenshot}
        onFocus={preloadScreenshot}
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
          onOpenChange={close}
          screenshot={screenshot}
          onAttachScreenshot={attachScreenshot}
        />
      )}
    </>
  )
}
