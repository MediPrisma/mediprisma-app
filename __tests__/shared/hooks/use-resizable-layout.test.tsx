import { renderHook, act } from '@testing-library/react'
import { useResizableLayout } from '@/src/shared/hooks/layout/use-resizable-layout.hook'
import { OVERVIEW_WIDE_PANEL_PX } from '@/features/clinical-summary/overview/overview.types'

describe('useResizableLayout', () => {
  it('should initialize with default width', () => {
    const { result } = renderHook(() => useResizableLayout())
    
    expect(result.current.leftWidth).toBe(50)
    expect(result.current.isDragging).toBe(false)
  })

  it('should initialize with custom width', () => {
    const { result } = renderHook(() => 
      useResizableLayout({ initialWidth: 60 })
    )
    
    expect(result.current.leftWidth).toBe(60)
  })

  it('should set dragging state on mouse down', () => {
    const { result } = renderHook(() => useResizableLayout())
    
    act(() => {
      result.current.handleMouseDown()
    })
    
    expect(result.current.isDragging).toBe(true)
  })

  // A callback ref, not a ref object: the workspace it attaches to does not
  // exist until a patient is loaded, and a ref object would still read null
  // when the hook's effects first run — with nothing to tell them later that
  // the element had arrived.
  it('attaches its container through a callback ref', () => {
    const { result } = renderHook(() => useResizableLayout())

    expect(typeof result.current.containerRef).toBe('function')
    act(() => { expect(() => result.current.containerRef(null)).not.toThrow() })
    act(() => {
      expect(() => result.current.containerRef(document.createElement('div'))).not.toThrow()
    })
  })

  it('should respect min and max width constraints', () => {
    const { result } = renderHook(() => 
      useResizableLayout({ 
        initialWidth: 50,
        minWidth: 30,
        maxWidth: 70
      })
    )
    
    expect(result.current.leftWidth).toBe(50)
  })

  it('should have stable handleMouseDown reference', () => {
    const { result, rerender } = renderHook(() => useResizableLayout())
    
    const handler1 = result.current.handleMouseDown
    rerender()
    const handler2 = result.current.handleMouseDown
    
    expect(handler1).toBe(handler2)
  })
})

// The split is the reader's once they have set it: across a re-measure, the
// next patient (a workspace that re-attaches), and the next page load.
describe('useResizableLayout — preferred width and the reader\'s own', () => {
  // The real threshold, imported — a copied number here would have gone on
  // asserting 64.14% after the 2×2 breakpoint moved, which is how a test ends
  // up describing behaviour the app no longer has.
  const TARGET = OVERVIEW_WIDE_PANEL_PX
  const KEY = 'test:split-width'
  let observed: Element | null = null
  let remeasure: () => void = () => {}

  const display = (width: number) => {
    jest.spyOn(Element.prototype, 'getBoundingClientRect').mockReturnValue({
      width, height: 900, top: 0, left: 0, right: width, bottom: 900, x: 0, y: 0,
      toJSON: () => ({}),
    } as DOMRect)
  }

  beforeEach(() => {
    observed = null
    window.localStorage.clear()
    ;(globalThis as any).ResizeObserver = class {
      constructor(callback: () => void) { remeasure = callback }
      observe(element: Element) { observed = element }
      disconnect() {}
    }
    // 1584px of usable width: the split can reach the target at ~59%.
    display(1584)
    jest.spyOn(globalThis, 'getComputedStyle').mockReturnValue({
      paddingLeft: '0px', paddingRight: '0px',
    } as CSSStyleDeclaration)
  })

  afterEach(() => {
    jest.restoreAllMocks()
    delete (globalThis as any).ResizeObserver
  })

  const mount = () => renderHook(() => useResizableLayout({
    initialWidth: 50, minWidth: 30, maxWidth: 70, preferLeftContentPx: TARGET,
    storageKey: KEY,
  }))

  it('widens to the preferred split once the container attaches', () => {
    const { result } = mount()
    act(() => { result.current.containerRef(document.createElement('div')) })
    expect(result.current.leftWidth).toBeCloseTo(59.09, 1)
    expect(observed).not.toBeNull()
  })

  // A 4:3 display cannot reach the target inside the 70% cap. It keeps both
  // panels at the even split; nothing is folded away to make room.
  it('keeps the even split on a display too narrow for the preferred width', () => {
    display(1024)
    const { result } = mount()
    act(() => { result.current.containerRef(document.createElement('div')) })
    expect(result.current.leftWidth).toBe(50)
  })

  // The window narrowed (or zoomed) after the split had been widened for it.
  it('returns to the even split when the window narrows, and widens again when it grows', () => {
    const { result } = mount()
    act(() => { result.current.containerRef(document.createElement('div')) })
    expect(result.current.leftWidth).toBeCloseTo(59.09, 1)

    display(1024)
    act(() => { remeasure() })
    expect(result.current.leftWidth).toBe(50)

    display(1584)
    act(() => { remeasure() })
    expect(result.current.leftWidth).toBeCloseTo(59.09, 1)
  })

  it('leaves a width the reader chose alone when the display is measured again', () => {
    const { result } = mount()
    act(() => { result.current.containerRef(document.createElement('div')) })
    act(() => { result.current.setLeftWidth(40) })
    act(() => { remeasure() })
    expect(result.current.leftWidth).toBe(40)
  })

  // Importing another chart can mount a fresh workspace element. That used to
  // throw the reader's width away and start from the landing split again.
  it('keeps the chosen width when the next patient attaches a new workspace', () => {
    const { result } = mount()
    act(() => { result.current.containerRef(document.createElement('div')) })
    act(() => { result.current.setLeftWidth(40) })
    act(() => { result.current.containerRef(null) })
    act(() => { result.current.containerRef(document.createElement('div')) })
    expect(result.current.leftWidth).toBe(40)
  })

  it('starts the next page load from the width the reader chose', () => {
    const first = mount()
    act(() => { first.result.current.containerRef(document.createElement('div')) })
    act(() => { first.result.current.setLeftWidth(40) })
    first.unmount()

    const { result } = mount()
    act(() => { result.current.containerRef(document.createElement('div')) })
    expect(result.current.leftWidth).toBe(40)
  })

  it('remembers where a drag ended', () => {
    const first = mount()
    const container = document.createElement('div')
    act(() => { first.result.current.containerRef(container) })
    act(() => { first.result.current.handleMouseDown() })
    act(() => { document.dispatchEvent(new MouseEvent('mousemove', { clientX: 1584 * 0.35 })) })
    act(() => { document.dispatchEvent(new MouseEvent('mouseup')) })
    expect(first.result.current.leftWidth).toBeCloseTo(35, 5)
    first.unmount()

    const { result } = mount()
    expect(result.current.leftWidth).toBeCloseTo(35, 5)
  })

  it('ignores a stored width outside the limits', () => {
    window.localStorage.setItem(KEY, '95')
    const { result } = mount()
    act(() => { result.current.containerRef(document.createElement('div')) })
    expect(result.current.leftWidth).toBeCloseTo(59.09, 1)
  })
})
