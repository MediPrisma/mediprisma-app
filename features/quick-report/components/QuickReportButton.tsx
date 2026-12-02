"use client"

// The header's 回報 (#645), left of the menu; it stays on the collapsed
// header strip. The panel (and the lab-data report builder it reuses) loads
// on first use only.
import { useState } from "react"
import dynamic from "next/dynamic"
import { Flag } from "lucide-react"
import { Button } from "@/components/ui/button"
import { useLanguage } from "@/src/application/providers/language.provider"
import { cn } from "@/src/shared/utils/cn.utils"

const QuickReportPanel = dynamic(
  () => import("./QuickReportPanel").then((module) => module.QuickReportPanel),
  { ssr: false },
)

export function QuickReportButton({ className }: { className?: string }) {
  const { t } = useLanguage()
  const label = ((t as any).quickReport?.button as string | undefined) ?? "回報"
  const [open, setOpen] = useState(false)

  return (
    <>
      <Button
        type="button"
        variant="outline"
        size="sm"
        onClick={() => setOpen(true)}
        aria-haspopup="dialog"
        aria-label={label}
        title={label}
        className={cn("h-9 w-auto gap-1.5 px-2.5 shadow-none hover:shadow-none max-md:h-[44px] max-md:min-w-[44px]", className)}
      >
        <Flag className="h-4 w-4" aria-hidden="true" />
        <span className="max-md:hidden">{label}</span>
      </Button>
      {open && <QuickReportPanel open={open} onOpenChange={setOpen} />}
    </>
  )
}
