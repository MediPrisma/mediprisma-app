"use client"

// The header's 回報 (#645): the page is captured first, then the panel opens
// (loaded on first use only).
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
  const [screenshot, setScreenshot] = useState<ReportScreenshot>({ status: "capturing" })
  const dropScreenshot = (next: ReportScreenshot) => setScreenshot((current) => {
    if (current.status === "ready") URL.revokeObjectURL(current.url)
    return next
  })
  // One capture at a time: `starting` blocks a second click before the
  // panel opens; closing or removing bumps `captureId`, so an older capture
  // that finishes later is dropped.
  const captureId = useRef(0)
  const starting = useRef(false)
  const report = () => {
    if (open || starting.current) return
    starting.current = true
    const id = ++captureId.current
    dropScreenshot({ status: "capturing" })
    void captureReportScreenshot(patientSecrets(patient), () => {
      starting.current = false
      if (captureId.current === id) setOpen(true)
    }).then((result) => {
      if (captureId.current === id) dropScreenshot(result)
      else if (result.status === "ready") URL.revokeObjectURL(result.url)
    })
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
          onRemoveScreenshot={() => {
            captureId.current += 1
            dropScreenshot({ status: "removed" })
          }}
        />
      )}
    </>
  )
}
