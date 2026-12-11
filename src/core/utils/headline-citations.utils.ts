// 一句話摘要的出處: find each cited phrase in the headline as it will be shown.
// A phrase that is not there (the model paraphrased it, or the finalizer
// removed it) is skipped and the rest of the line stays plain text — a
// missing citation never costs the headline (owner, 2026-12-11).

export interface HeadlineCitationInput {
  text: string
  sourceKeys: readonly string[]
}

export interface LocatedHeadlineCitation {
  start: number
  end: number
  /** The phrase exactly as the headline writes it. */
  text: string
  sourceKeys: string[]
}

export interface HeadlineSegment {
  text: string
  /** Present only on a cited phrase. */
  sourceKeys?: string[]
}

const WORD_CHAR = /[A-Za-z0-9]/

/** An English phrase must stand as whole words: "STEMI" is not the end of
 *  "NSTEMI", "AS" is not the start of "ascites". Chinese has no word gaps,
 *  so only a Latin letter or digit on both sides of the edge counts. */
function atWordEdges(haystack: string, start: number, end: number): boolean {
  const joins = (outside: string | undefined, inside: string | undefined) =>
    !!outside && !!inside && WORD_CHAR.test(outside) && WORD_CHAR.test(inside)
  return !joins(haystack[start - 1], haystack[start]) && !joins(haystack[end], haystack[end - 1])
}

function findFree(
  haystack: string,
  needle: string,
  taken: ReadonlyArray<{ start: number; end: number }>,
): number {
  let from = 0
  while (from <= haystack.length - needle.length) {
    const index = haystack.indexOf(needle, from)
    if (index < 0) return -1
    const end = index + needle.length
    if (atWordEdges(haystack, index, end) && !taken.some((range) => index < range.end && range.start < end)) return index
    from = index + 1
  }
  return -1
}

/** Cited phrases found in `headline`, in reading order and never overlapping.
 *  Matching is exact, then case-insensitive (English headlines). */
export function locateHeadlineCitations(
  headline: string,
  citations: readonly HeadlineCitationInput[] | undefined,
): LocatedHeadlineCitation[] {
  if (!headline || !citations?.length) return []
  const lower = headline.toLowerCase()
  const caseFoldSafe = lower.length === headline.length
  const located: LocatedHeadlineCitation[] = []
  for (const citation of citations) {
    const phrase = citation.text.trim()
    const sourceKeys = [...new Set(citation.sourceKeys.map((key) => key.trim()).filter(Boolean))]
    if (!phrase || sourceKeys.length === 0) continue
    let start = findFree(headline, phrase, located)
    if (start < 0 && caseFoldSafe) {
      const lowerPhrase = phrase.toLowerCase()
      if (lowerPhrase.length === phrase.length) start = findFree(lower, lowerPhrase, located)
    }
    if (start < 0) continue
    const end = start + phrase.length
    located.push({ start, end, text: headline.slice(start, end), sourceKeys })
  }
  return located.sort((left, right) => left.start - right.start)
}

/** The headline as plain and cited pieces; joined, the pieces are `headline`. */
export function splitHeadline(
  headline: string,
  citations: readonly HeadlineCitationInput[] | undefined,
): HeadlineSegment[] {
  const segments: HeadlineSegment[] = []
  let cursor = 0
  for (const citation of locateHeadlineCitations(headline, citations)) {
    if (citation.start > cursor) segments.push({ text: headline.slice(cursor, citation.start) })
    segments.push({ text: citation.text, sourceKeys: citation.sourceKeys })
    cursor = citation.end
  }
  if (cursor < headline.length || segments.length === 0) segments.push({ text: headline.slice(cursor) })
  return segments
}
