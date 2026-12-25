// 初診快覽 hero — the one line that positions the patient, with its copy
// button. Safety alerts live in 開藥注意 after 影像與病理重點.
"use client"

import { Fragment, useMemo } from "react"
import { Check, ClipboardList, Copy, Info, TriangleAlert } from "lucide-react"
import { toast } from "sonner"
import { Button } from "@/components/ui/button"
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover"
import { useCopyToClipboard } from "@/src/shared/hooks/use-copy-to-clipboard"
import { trackEvent } from "@/src/application/telemetry/usage-analytics"
import type { MedicalSummaryResult } from "@/src/core/entities/medical-summary.entity"
import { useOptionalLanguage } from "@/src/application/providers/language.provider"
import { localizeDemoDisplayText } from "@/src/shared/utils/demo-display"
import { splitHeadline } from "@/src/core/utils/headline-citations.utils"
import type { ResourceNavTarget } from "@/src/application/stores/resource-navigation.store"
import { SourceLink } from "./SourceLink"
import { resolveClaimSources } from "../utils/resolve-claim-sources"

interface OverviewHeroCardProps {
  result: MedicalSummaryResult
  title: string
  /** Deterministic coverage line, e.g. "健保雲端 · 至 2026-08-27". */
  dataRange: string | null
  copyLabel: string
  copiedLabel: string
  copyFailedLabel: string
  /** Text comparison details; a mismatch alone does not establish an error. */
  reviewLabel?: string
  reviewButtonLabel: string
  reviewDescription: string
  /** Failure to generate the comparison list remains visible inline. */
  reviewUnavailable?: boolean
  /** Cited headline phrases open their records like the other cards. */
  typeLabel?: (resourceType?: string) => string
  unverifiedLabel?: string
  onNavigate?: (target: ResourceNavTarget) => void
}

export function OverviewHeroCard({
  result,
  title,
  dataRange,
  copyLabel,
  copiedLabel,
  copyFailedLabel,
  reviewLabel,
  reviewButtonLabel,
  reviewDescription,
  reviewUnavailable = false,
  typeLabel,
  unverifiedLabel,
  onNavigate,
}: OverviewHeroCardProps) {
  const { copied, copy } = useCopyToClipboard()
  const locale = useOptionalLanguage()?.locale ?? "zh-TW"
  // An English run quotes the record's Chinese demo facility names.
  const headline = localizeDemoDisplayText(result.headline, locale)
  // A cited phrase the shown line no longer holds simply stays plain text.
  const segments = useMemo(() => {
    if (!typeLabel || !unverifiedLabel || !result.headlineCitations?.length) return [{ text: headline }]
    return splitHeadline(headline, result.headlineCitations.map((citation) => ({
      text: localizeDemoDisplayText(citation.text, locale),
      sourceKeys: citation.sourceKeys,
    })))
  }, [headline, locale, result.headlineCitations, typeLabel, unverifiedLabel])
  const sourceByKey = useMemo(
    () => new Map(result.sourceIndex.map((source) => [source.key, source])),
    [result.sourceIndex],
  )

  const handleCopy = async () => {
    if (!await copy(headline.trim())) {
      toast.error(copyFailedLabel)
      return
    }
    // Usage analytics: that the hero block was copied, never what was in it.
    trackEvent('summary_copy', { block: 'hero' })
  }

  return (
    <section
      data-tour="medical-summary-overview"
      className="overflow-hidden rounded-lg border border-border bg-card"
      aria-labelledby="medical-summary-overview-title"
    >
      {/* @container: title, coverage and copy share one row in a narrow panel.
          As the card narrows the copy label, then the check label, then the
          decorative tile give way; only below that does the row wrap. */}
      <div className="@container bg-primary/[0.035] px-3.5 py-3 dark:bg-primary/[0.055]">
        <div className="flex flex-wrap items-center gap-2">
          <div className="hidden h-7 w-7 shrink-0 items-center justify-center rounded-md bg-primary text-primary-foreground @min-[max(22.5rem,360px)]:flex">
            <ClipboardList className="h-4 w-4" aria-hidden="true" />
          </div>
          <h3
            id="medical-summary-overview-title"
            className="min-w-0 text-[length:max(14px,0.875rem)] font-semibold text-foreground"
          >
            {title}
          </h3>
          {reviewLabel && !reviewUnavailable ? (
            <Popover>
              <PopoverTrigger asChild>
                <Button
                  type="button"
                  variant="ghost"
                  size="sm"
                  className="min-h-[44px] min-w-[44px] shrink-0 gap-1 px-1.5 text-[length:max(13px,0.8125rem)] text-muted-foreground lg:min-h-8 lg:min-w-8"
                  aria-label={reviewButtonLabel}
                  title={reviewButtonLabel}
                >
                  <Info className="h-3.5 w-3.5" aria-hidden="true" />
                  <span className="hidden @min-[max(25.5rem,408px)]:inline">{reviewButtonLabel}</span>
                </Button>
              </PopoverTrigger>
              <PopoverContent
                align="start"
                aria-label={reviewButtonLabel}
                className="w-[min(22rem,calc(100vw-2rem))] space-y-2 break-words text-[length:max(13px,0.8125rem)] leading-relaxed"
              >
                <p className="font-medium">{reviewLabel}</p>
                <p className="text-muted-foreground">{reviewDescription}</p>
              </PopoverContent>
            </Popover>
          ) : null}
          <span className="ml-auto flex min-w-0 flex-wrap items-center gap-2">
            {dataRange ? (
              <span className="text-[length:max(14px,0.875rem)] tabular-nums text-foreground/80">{dataRange}</span>
            ) : null}
            <Button
              type="button"
              size="sm"
              variant="outline"
              className="h-[44px] min-w-[44px] shrink-0 gap-1.5 px-2 text-xs shadow-none hover:shadow-none lg:h-8 lg:min-w-8"
              onClick={handleCopy}
              aria-label={copied ? copiedLabel : copyLabel}
              title={copied ? copiedLabel : copyLabel}
            >
              {copied ? (
                <Check className="h-3.5 w-3.5 text-green-600 dark:text-green-300" aria-hidden="true" />
              ) : (
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              <span className="hidden @min-[max(27.5rem,440px)]:inline">{copied ? copiedLabel : copyLabel}</span>
            </Button>
          </span>
        </div>
        <p className="mt-1.5 text-[length:max(15px,1rem)] font-semibold leading-snug text-foreground">
          {segments.map((segment, index) => segment.sourceKeys && typeLabel && unverifiedLabel ? (
            <SourceLink
              key={index}
              sources={resolveClaimSources(segment.sourceKeys, sourceByKey)}
              typeLabel={typeLabel}
              unverifiedLabel={unverifiedLabel}
              onNavigate={onNavigate}
            >
              {segment.text}
            </SourceLink>
          ) : (
            <Fragment key={index}>{segment.text}</Fragment>
          ))}
        </p>
        {reviewLabel && reviewUnavailable ? (
          <p
            className="mt-1 inline-flex items-center gap-0.5 rounded border border-amber-500/40 px-1 text-[length:max(13px,0.8125rem)] leading-5 text-amber-700 dark:text-amber-300"
            data-headline-review
            role="status"
          >
            <TriangleAlert className="h-3 w-3 shrink-0 text-amber-500 dark:text-amber-300" aria-hidden="true" />
            {reviewLabel}
          </p>
        ) : null}
      </div>

    </section>
  )
}
