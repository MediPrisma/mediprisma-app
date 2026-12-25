/**
 * Resizable Layout Hook
 * 
 * Manages resizable split panel layout with drag functionality.
 * Reusable across any split-panel layout in the application.
 * 
 * @param initialWidth - Initial width percentage (default: 50)
 * @param minWidth - Minimum width percentage (default: 30)
 * @param maxWidth - Maximum width percentage (default: 70)
 * @param preferLeftContentPx - Widen the initial split, once on mount, to give
 *   the left panel at least this many CSS pixels — but never past `maxWidth`,
 *   and never narrower than `initialWidth`. A display too small to reach it
 *   simply keeps `initialWidth`, so a laptop is not handed a split that fits
 *   neither side. Never applied over a width the reader set themselves.
 * @param storageKey - localStorage key the reader's own width is kept under.
 *   A width they chose (a drag, a divider control) outlives the patient and
 *   the page load: a clinic day is one chart after another, and setting the
 *   same split again for each of them is work nobody asked for.
 */
import { useState, useRef, useEffect, useLayoutEffect, useCallback } from "react"

const useIsomorphicLayoutEffect =
  typeof globalThis.window === 'undefined' ? useEffect : useLayoutEffect

interface UseResizableLayoutOptions {
  initialWidth?: number
  minWidth?: number
  maxWidth?: number
  preferLeftContentPx?: number
  storageKey?: string
}

/** The reader's stored width, or null when there is none inside the limits. */
export function readStoredSplit(storageKey: string, minPct: number, maxPct: number): number | null {
  try {
    const raw = globalThis.localStorage?.getItem(storageKey)
    if (!raw) return null
    const value = Number(raw)
    return Number.isFinite(value) && value >= minPct && value <= maxPct ? value : null
  } catch {
    // Storage can be blocked outright (a private window, a framing page's
    // policy). The split then simply starts from its default.
    return null
  }
}

function writeStoredSplit(storageKey: string | undefined, percent: number) {
  if (!storageKey) return
  try {
    globalThis.localStorage?.setItem(storageKey, String(Math.round(percent * 100) / 100))
  } catch {
    // Not remembered this time; the split itself still moved.
  }
}

/**
 * Smallest split percentage that gives the left panel `targetPx`, or null when
 * that would need more than `maxPct`. Never returns less than `currentPct`:
 * this widens a split, it does not narrow one.
 */
export function preferredSplitPercent(
  usablePx: number,
  targetPx: number,
  currentPct: number,
  maxPct: number,
): number | null {
  if (!(usablePx > 0) || !(targetPx > 0)) return null
  const required = (targetPx / usablePx) * 100
  if (required > maxPct) return null
  return Math.max(currentPct, required)
}

export function useResizableLayout(options: UseResizableLayoutOptions = {}) {
  const {
    initialWidth = 50,
    minWidth = 30,
    maxWidth = 70,
    preferLeftContentPx,
    storageKey,
  } = options

  const [leftWidth, setLeftWidth] = useState(initialWidth)
  const [isDragging, setIsDragging] = useState(false)
  const containerRef = useRef<HTMLElement | null>(null)
  // A split the reader chose is theirs; nothing recomputes it afterwards —
  // not a resize, not the next patient, not the next page load.
  const userAdjustedRef = useRef(false)
  const draggedWidthRef = useRef<number | null>(null)
  // The workspace does not exist until a patient is loaded, so a plain ref
  // object is still null when the effects below first run — and nothing would
  // ever tell them it had arrived. This callback ref re-renders on attach,
  // which is what actually starts the measuring.
  const [containerEl, setContainerEl] = useState<HTMLElement | null>(null)
  const attachContainer = useCallback((element: HTMLElement | null) => {
    containerRef.current = element
    setContainerEl(element)
  }, [])

  // Read after mount, not in the initial state: the server render has no
  // storage, and a first client render that disagreed with it would be a
  // hydration mismatch. Declared before the measuring effect so a stored
  // width is already in force when that one first runs.
  useIsomorphicLayoutEffect(() => {
    if (!storageKey) return
    const stored = readStoredSplit(storageKey, minWidth, maxWidth)
    if (stored === null) return
    userAdjustedRef.current = true
    setLeftWidth(stored)
  }, [storageKey, minWidth, maxWidth])

  const handleMouseDown = useCallback(() => {
    setIsDragging(true)
  }, [])

  // Measured, not guessed: the panels size against the container's CONTENT
  // box, so its padding has to come off this rect. Runs before paint so the
  // split never visibly jumps from 50%.
  //
  // Re-measured on every container resize, not just on mount. Browser zoom
  // changes the viewport in CSS pixels without remounting anything, so a
  // mount-only version silently left the split at a percentage computed for
  // the old size — at 110% zoom the panel fell back under the target and the
  // layout it was widened for never appeared. `userAdjustedRef` is what keeps
  // that from fighting the reader: once they have dragged the divider or used
  // its controls, this stops touching the split.
  const applyPreferredWidth = useCallback(() => {
    if (!preferLeftContentPx) return
    const container = containerRef.current
    if (!container) return
    const style = window.getComputedStyle(container)
    const usable = container.getBoundingClientRect().width
      - parseFloat(style.paddingLeft || '0')
      - parseFloat(style.paddingRight || '0')
    if (!(usable > 0)) return
    if (userAdjustedRef.current) return
    // Always from `initialWidth`, never from the current width: a window
    // narrowed past the point where the target fits goes back to the default
    // split rather than keeping a widening that no longer buys the layout.
    setLeftWidth(
      preferredSplitPercent(usable, preferLeftContentPx, initialWidth, maxWidth) ?? initialWidth,
    )
  }, [initialWidth, maxWidth, preferLeftContentPx])

  useIsomorphicLayoutEffect(() => {
    if (!preferLeftContentPx || !containerEl) return
    if (typeof ResizeObserver === 'undefined') return
    applyPreferredWidth()
    // Setting the split changes a CHILD's width, never this container's, so
    // this observer cannot feed itself.
    const observer = new ResizeObserver(() => applyPreferredWidth())
    observer.observe(containerEl)
    return () => observer.disconnect()
  }, [applyPreferredWidth, containerEl, preferLeftContentPx])

  useEffect(() => {
    const handleMouseMove = (e: MouseEvent) => {
      if (!isDragging || !containerRef.current) return
      
      const container = containerRef.current
      const rect = container.getBoundingClientRect()
      const newLeftWidth = ((e.clientX - rect.left) / rect.width) * 100
      
      // Limit between min and max
      if (newLeftWidth >= minWidth && newLeftWidth <= maxWidth) {
        userAdjustedRef.current = true
        draggedWidthRef.current = newLeftWidth
        setLeftWidth(newLeftWidth)
      }
    }
    
    const handleMouseUp = () => {
      setIsDragging(false)
      // Once, where the drag ends — not on every pixel of the way there.
      if (draggedWidthRef.current !== null) {
        writeStoredSplit(storageKey, draggedWidthRef.current)
        draggedWidthRef.current = null
      }
    }
    
    if (isDragging) {
      document.addEventListener('mousemove', handleMouseMove)
      document.addEventListener('mouseup', handleMouseUp)
      document.body.style.cursor = 'col-resize'
      document.body.style.userSelect = 'none'
    }
    
    return () => {
      document.removeEventListener('mousemove', handleMouseMove)
      document.removeEventListener('mouseup', handleMouseUp)
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
    }
  }, [isDragging, minWidth, maxWidth, storageKey])

  // `setLeftWidth` is exported so the divider's controls can move the split to
  // a named stop (see the shell's step-then-collapse handlers) rather than
  // only ever jumping to a collapsed panel.
  const setWidth = useCallback((percent: number) => {
    userAdjustedRef.current = true
    const next = Math.min(maxWidth, Math.max(minWidth, percent))
    setLeftWidth(next)
    writeStoredSplit(storageKey, next)
  }, [maxWidth, minWidth, storageKey])

  return {
    leftWidth,
    isDragging,
    containerRef: attachContainer,
    handleMouseDown,
    setLeftWidth: setWidth,
  }
}
