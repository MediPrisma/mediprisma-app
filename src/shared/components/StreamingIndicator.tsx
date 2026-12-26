// A small "work in progress" indicator for streaming responses: a standard
// spinner plus the optional status label. Pure CSS animation (Tailwind
// animate-spin), no JS timers.
import { Loader2 } from "lucide-react"

export function StreamingIndicator({ label }: { label?: string }) {
  return (
    <div className="flex items-center gap-2 px-1 text-xs text-muted-foreground" role="status" aria-live="polite">
      <Loader2 className="h-3.5 w-3.5 animate-spin text-primary" aria-hidden="true" />
      {label ? <span>{label}</span> : null}
    </div>
  )
}
