import fs from 'node:fs/promises'
import http from 'node:http'
import { test, expect } from '../fixtures/test'
import { SYNTHETIC_BUNDLE } from '../fixtures/import'

// The 門診助理 frames MediPrisma and, in 精簡 mode, already draws its own
// sign-in, import and the rest of the header row around the frame — so the
// frame draws no header at all (#657). Synthetic data throughout.
//
// The dev CSP lets only http://localhost:5001 frame the app locally, so the
// test serves the parent page there itself — from a real server: a page
// answered by page.route does not count as local, and Chromium then refuses
// to load the localhost frame inside it.
const PARENT = 'http://localhost:5001/'
// Both tests serve their parent on that one port, so they take turns.
test.describe.configure({ mode: 'serial' })

test('精簡 mode drops the whole header and the plain mode keeps it', async ({ page, baseURL }) => {
  // A cold dev compile of the framed app plus the import can pass 30s.
  test.setTimeout(180_000)
  const bundle = await fs.readFile(SYNTHETIC_BUNDLE, 'utf8')
  const app = `${baseURL}/`
  const body = `<!doctype html><html><body style="margin:0">
<iframe id="f" src="${app}" style="width:1200px;height:900px;border:0"></iframe>
<script>
const f = document.getElementById('f'); const origin = new URL(${JSON.stringify(app)}).origin
window.log = []
window.navigate = (requestId, compact) => f.contentWindow.postMessage({ source: 'mediprisma-ai-assistant', type: 'mediprisma:embed-navigate', version: 1, requestId, view: 'meds', compact }, origin)
addEventListener('message', (e) => {
  if (e.source !== f.contentWindow) return
  window.log.push(e.data)
  if (e.data?.type === 'mediprisma:embed-ready') {
    f.contentWindow.postMessage({ source: 'mediprisma-ai-assistant', type: 'mediprisma:embed-import', version: 1, requestId: 'imp', bundle: ${JSON.stringify(bundle)}, filename: 'synthetic.json' }, origin)
  }
})
</script></body></html>`
  const server = http.createServer((_, res) => { res.setHeader('content-type', 'text/html; charset=utf-8'); res.end(body) })
  await new Promise<void>((resolve) => server.listen(5001, resolve))
  try {
  await page.addInitScript(() => {
    for (const [k, v] of [['medical-note-locale', 'zh-TW'], ['medical-note-audience', 'medical'], ['medical-note-audience-selected', '1'], ['medical-note-onboarding-v1', '1'], ['medical-note-left-browser-tour-v1', '1']]) localStorage.setItem(k, v)
    localStorage.setItem('mediprisma-guided-tour-v2', JSON.stringify({ completed: [], seenNews: [], offered: true }))
  })

  await page.goto(PARENT)
  await page.waitForFunction(() => (window as unknown as { log: { type: string, ok?: boolean }[] }).log.some((m) => m.type === 'mediprisma:embed-imported' && m.ok), null, { timeout: 120_000 })
  const frame = page.frameLocator('#f')
  const header = frame.locator('header')
  await expect(header).toBeVisible()

  const navigated = (requestId: string) => page.waitForFunction((id) => (window as unknown as { log: { type: string, requestId?: string }[] }).log.some((m) => m.type === 'mediprisma:embed-navigated' && m.requestId === id), requestId)

  await page.evaluate(() => (window as unknown as { navigate: (id: string, compact: boolean) => void }).navigate('on', true))
  await navigated('on')
  // Neither the row nor its collapse strip: nothing above the clinical tabs.
  await expect(header).toHaveCount(0)
  await expect(frame.getByRole('button', { name: /展開頁首列|Expand header/ })).toHaveCount(0)
  await expect(frame.getByRole('tab', { name: /用藥/ }).first()).toBeAttached()

  await page.evaluate(() => (window as unknown as { navigate: (id: string, compact: boolean) => void }).navigate('off', false))
  await navigated('off')
  await expect(header).toBeVisible()
  } finally {
    server.close()
  }
})

// A clinic PC opening the frame for the first time has none of this app's
// first-run state. The assistant hands the record first and asks for 精簡 after
// it (mediprisma-ai-assistant's MediPrisma.tsx), so no welcome, audience
// question, tour offer or what's-new hint may open in between, or after.
test('a fresh browser framed by the assistant opens no dialog of its own', async ({ page, baseURL }) => {
  test.setTimeout(180_000)
  const bundle = await fs.readFile(SYNTHETIC_BUNDLE, 'utf8')
  const app = `${baseURL}/`
  const body = `<!doctype html><html><body style="margin:0">
<iframe id="f" src="${app}" style="width:1200px;height:900px;border:0"></iframe>
<script>
const f = document.getElementById('f'); const origin = new URL(${JSON.stringify(app)}).origin
window.log = []
addEventListener('message', (e) => {
  if (e.source !== f.contentWindow) return
  window.log.push(e.data)
  if (e.data?.type === 'mediprisma:embed-ready') {
    f.contentWindow.postMessage({ source: 'mediprisma-ai-assistant', type: 'mediprisma:embed-import', version: 1, requestId: 'imp', bundle: ${JSON.stringify(bundle)}, filename: 'synthetic.json' }, origin)
  }
  if (e.data?.type === 'mediprisma:embed-imported') {
    f.contentWindow.postMessage({ source: 'mediprisma-ai-assistant', type: 'mediprisma:embed-navigate', version: 1, requestId: 'nav', view: 'overview', compact: true }, origin)
  }
})
</script></body></html>`
  const server = http.createServer((_, res) => { res.setHeader('content-type', 'text/html; charset=utf-8'); res.end(body) })
  await new Promise<void>((resolve) => server.listen(5001, resolve))
  try {
    // No seeded storage: a first visit, in this test's own fresh context.
    await page.goto(PARENT)
    const frame = page.frameLocator('#f')
    await page.waitForFunction(() => (window as unknown as { log: { type: string, ok?: boolean }[] }).log.some((m) => m.type === 'mediprisma:embed-imported' && m.ok), null, { timeout: 120_000 })
    // Watch the whole stretch from the record arriving past the tour offer's delay.
    for (let waited = 0; waited < 6_000; waited += 250) {
      await expect(frame.getByRole('dialog')).toHaveCount(0)
      await expect(frame.getByRole('alertdialog')).toHaveCount(0)
      await page.waitForTimeout(250)
    }
    await page.waitForFunction(() => (window as unknown as { log: { type: string, ok?: boolean }[] }).log.some((m) => m.type === 'mediprisma:embed-navigated' && m.ok))
    await expect(frame.getByText('請問您的使用身份是')).toHaveCount(0)
  } finally {
    server.close()
  }
})

// In 精簡 mode the assistant's own tabs pick the page, so the right panel
// draws no tab row of its own on any page it is sent to — 醫療摘要, 安全 or
// 計算機 (owner, 2026-11-29: 一律拿掉好了). Without 精簡 the row stays.
test('精簡 mode drops the right panel tab row on every right-panel page', async ({ page, baseURL }) => {
  test.setTimeout(180_000)
  const bundle = await fs.readFile(SYNTHETIC_BUNDLE, 'utf8')
  // 安全 exists only at the hospital; the assistant runs there, so frame the
  // app as the 北榮 launcher opens it.
  const app = `${baseURL}/?site=vghtpe`
  const body = `<!doctype html><html><body style="margin:0">
<iframe id="f" src="${app}" style="width:1200px;height:900px;border:0"></iframe>
<script>
const f = document.getElementById('f'); const origin = new URL(${JSON.stringify(app)}).origin
window.log = []
window.navigate = (requestId, view, compact) => f.contentWindow.postMessage({ source: 'mediprisma-ai-assistant', type: 'mediprisma:embed-navigate', version: 1, requestId, view, compact }, origin)
addEventListener('message', (e) => {
  if (e.source !== f.contentWindow) return
  window.log.push(e.data)
  if (e.data?.type === 'mediprisma:embed-ready') {
    f.contentWindow.postMessage({ source: 'mediprisma-ai-assistant', type: 'mediprisma:embed-import', version: 1, requestId: 'imp', bundle: ${JSON.stringify(bundle)}, filename: 'synthetic.json' }, origin)
  }
})
</script></body></html>`
  const server = http.createServer((_, res) => { res.setHeader('content-type', 'text/html; charset=utf-8'); res.end(body) })
  await new Promise<void>((resolve) => server.listen(5001, resolve))
  try {
    await page.addInitScript(() => {
      for (const [k, v] of [['medical-note-locale', 'zh-TW'], ['medical-note-audience', 'medical'], ['medical-note-audience-selected', '1'], ['medical-note-onboarding-v1', '1'], ['medical-note-left-browser-tour-v1', '1']]) localStorage.setItem(k, v)
      localStorage.setItem('mediprisma-guided-tour-v2', JSON.stringify({ completed: [], seenNews: [], offered: true }))
    })
    await page.goto(PARENT)
    await page.waitForFunction(() => (window as unknown as { log: { type: string, ok?: boolean }[] }).log.some((m) => m.type === 'mediprisma:embed-imported' && m.ok), null, { timeout: 120_000 })
    const frame = page.frameLocator('#f')
    const rightTabs = frame.locator('[data-tour="right-tabs"]')
    const go = async (requestId: string, view: string, compact: boolean) => {
      await page.evaluate(([id, v, c]) => (window as unknown as { navigate: (id: string, view: string, compact: boolean) => void }).navigate(id as string, v as string, c as boolean), [requestId, view, compact] as const)
      const reply = await page.waitForFunction((id) => (window as unknown as { log: { type: string, requestId?: string }[] }).log.find((m) => m.type === 'mediprisma:embed-navigated' && m.requestId === id), requestId)
      expect(await reply.jsonValue()).toMatchObject({ ok: true, view })
    }

    await go('plain', 'standard-summary', false)
    await expect(rightTabs.filter({ visible: true })).toHaveCount(1)
    await expect(frame.getByRole('tab', { name: /臨床對話/ })).toBeVisible()

    for (const [view, content] of [['standard-summary', 'medical-summary'], ['safety', 'medication-safety'], ['calculator', 'medical-calculator']] as const) {
      await go(`compact-${view}`, view, true)
      await expect(frame.locator(`[data-tour="right-content-${content}"]`)).toBeVisible()
      await expect(rightTabs).toHaveCount(0)
      await expect(frame.getByRole('tab', { name: /臨床對話|設定/ })).toHaveCount(0)
    }

    await go('restore', 'calculator', false)
    await expect(rightTabs.filter({ visible: true })).toHaveCount(1)
  } finally {
    server.close()
  }
})
