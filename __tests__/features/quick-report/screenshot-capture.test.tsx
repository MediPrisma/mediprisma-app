import html2canvas from 'html2canvas-pro'
import { captureReportScreenshot, maskRects } from '@/features/quick-report/screenshot'

jest.mock('html2canvas-pro', () => ({ __esModule: true, default: jest.fn() }))

const NAME = '王小華' // synthetic
const rect = (left: number, top: number) => new DOMRect(left, top, 40, 12)
const originals = {
  range: Range.prototype.getClientRects,
  element: Element.prototype.getBoundingClientRect,
  visible: (Element.prototype as any).checkVisibility,
}
let textTop = 10

beforeEach(() => {
  textTop = 10
  Range.prototype.getClientRects = function (this: Range) {
    const id = (this.startContainer as Node).parentElement?.id
    return (id === 'name' ? [rect(5, textTop)] : []) as unknown as DOMRectList
  }
  Element.prototype.getBoundingClientRect = function (this: Element) {
    const tops: Record<string, number> = { marked: 100, 'doc-img': 200, icon: 220, chart: 240, plain: 260, 'report-img': 280 }
    return this.id in tops ? rect(5, tops[this.id]) : new DOMRect(0, 0, 0, 0)
  }
  ;(Element.prototype as any).checkVisibility = () => true
  document.body.innerHTML = `
    <span data-report-mask id="marked">x</span>
    <p id="name">備註：${NAME} 回診</p>
    <div data-report-mask-media><img id="doc-img" alt=""></div>
    <img id="report-img" data-report-mask-media alt="">
    <img id="icon" alt="">
    <input id="chart" value="病歷號 0012345">
    <input id="plain" value="LDL">`
  global.URL.createObjectURL = jest.fn(() => 'blob:shot')
})
afterEach(() => {
  Range.prototype.getClientRects = originals.range
  Element.prototype.getBoundingClientRect = originals.element
  ;(Element.prototype as any).checkVisibility = originals.visible
  ;(html2canvas as jest.Mock).mockReset()
})

describe('maskRects', () => {
  it('covers marked fields, clinical images whole, form values that identify, and text naming the patient — not app icons or plain values', () => {
    expect(maskRects([NAME]).map((r) => r.top).sort((a, b) => a - b)).toEqual([10, 100, 200, 240, 280])
  })

  it('still masks visible text when the browser has no checkVisibility', () => {
    delete (Element.prototype as any).checkVisibility
    expect(maskRects([NAME]).map((r) => r.top)).toContain(10)
  })

  it('skips text only when the browser says it is hidden', () => {
    ;(Element.prototype as any).checkVisibility = function (this: Element) { return this.id !== 'name' }
    expect(maskRects([NAME]).map((r) => r.top)).not.toContain(10)
  })
})

describe('captureReportScreenshot', () => {
  const context = { setTransform: jest.fn(), fillRect: jest.fn(), fillStyle: '' }
  const canvas = {
    width: 10, height: 10,
    getContext: () => context,
    toBlob: (done: (blob: Blob) => void) => done(new Blob(['jpeg'], { type: 'image/jpeg' })),
  }
  const renders = (callOnClone: boolean) => (html2canvas as jest.Mock).mockImplementation(async (_el, options) => {
    if (callOnClone) await options.onclone(document, document.body)
    return canvas
  })
  beforeEach(() => context.fillRect.mockClear())

  it('renders stacked lab panels at their actual height before masking the screenshot', async () => {
    const panel = document.createElement('section')
    panel.dataset.cumulativeSection = 'glucose'
    panel.style.contentVisibility = 'auto'
    document.body.append(panel)
    renders(true)
    expect(await captureReportScreenshot([NAME])).toMatchObject({ status: 'ready', masked: true })
    expect(panel.style.contentVisibility).toBe('visible')
    expect(context.fillRect).toHaveBeenCalled()
  })

  // Guard: an image that did not go through the masking step must come out
  // marked `masked: false` (it then goes to the hospital's own Gateway only).
  // If this fails, masking was moved out of html2canvas' `onclone`, or the
  // result no longer reports whether `masked.rects` was set — keep both.
  it('marks the image as not masked when the masking step did not run', async () => {
    renders(false)
    const result = await captureReportScreenshot([NAME])
    expect(result).toEqual(expect.objectContaining({ status: 'ready', masked: false }))
    expect(context.fillRect).not.toHaveBeenCalled()
  })

  it('marks the image as not masked when masking throws', async () => {
    renders(true)
    jest.spyOn(document, 'createTreeWalker').mockImplementationOnce(() => { throw new Error('mask-broke') })
    const result = await captureReportScreenshot([NAME])
    expect(result).toEqual(expect.objectContaining({ status: 'ready', masked: false }))
  })

  it('returns no image when the page cannot be drawn', async () => {
    ;(html2canvas as jest.Mock).mockRejectedValueOnce(new Error('draw-broke'))
    expect(await captureReportScreenshot([NAME])).toEqual({ status: 'failed', reason: 'draw-broke' })
  })

  it('masks where the text is in the copy, even if the page scrolled while the renderer loaded', async () => {
    renders(true)
    const pending = captureReportScreenshot([NAME])
    textTop = 300 // scrolled before the copy was taken
    const result = await pending
    expect(result).toEqual(expect.objectContaining({ status: 'ready', masked: true }))
    const tops = context.fillRect.mock.calls.map(([, top]) => top)
    expect(tops).toContain(298) // 300 − 2 px padding
    expect(tops).not.toContain(8)
  })

  // The shot is taken while the 回報 panel is open: the panel and its
  // backdrop must not be copied into it.
  it('leaves the open 回報 panel and its backdrop out of the copy', async () => {
    renders(true)
    await captureReportScreenshot([NAME])
    const { ignoreElements } = (html2canvas as jest.Mock).mock.calls.at(-1)[1]
    const element = (html: string) => { const host = document.createElement('div'); host.innerHTML = html; return host.firstElementChild! }
    expect(ignoreElements(element('<div role="dialog" data-report-exclude="">回報</div>'))).toBe(true)
    expect(ignoreElements(element('<div data-slot="dialog-overlay"></div>'))).toBe(true)
    expect(ignoreElements(element('<p>LDL 98</p>'))).toBe(false)
  })

  // html2canvas draws what a closed <details> folds away, and the browser
  // calls it hidden, so masking alone would leave an ID there readable.
  it('leaves folded content out of the copy, and keeps the summary and open sections', async () => {
    document.body.innerHTML = `
      <details id="closed"><summary>查看 3 筆紀錄</summary>A123456789<ul><li>${NAME} 臺北榮總</li></ul></details>
      <details id="open" open><summary>查看 2 筆紀錄</summary><p>LDL 98</p></details>`
    renders(true)
    expect(await captureReportScreenshot([NAME])).toEqual(expect.objectContaining({ status: 'ready', masked: true }))
    expect(document.getElementById('closed')!.textContent).toBe('查看 3 筆紀錄')
    expect(document.getElementById('open')!.textContent).toBe('查看 2 筆紀錄LDL 98')
  })
})
