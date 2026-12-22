import fs from 'node:fs'
import path from 'node:path'
import type { Page } from '@playwright/test'
import { test, expect } from '../fixtures/test'
import { importBundle, openLeftTab } from '../fixtures/import'

const bundlePath = path.join(__dirname, '../fixtures/interaction-bundle.json')

// What the hospital service answered for these drugs on 2026-11-13 (trimmed).
// Since #553 a hospital order is sent by its product name and a cloud row by
// its NHI code plus ingredient; the service returns the product it resolved,
// with that product's English name and NHI codes. A drug it does not carry
// comes back as a RAW placeholder with no alert.
const KNOWN: Array<[RegExp, { udCode: string; genericName: string }]> = [
  [/^tamoxifen/i, { udCode: '04373', genericName: 'Tamoxifen citrate (tamoxifen)' }],
  [/^ciprofloxacin/i, { udCode: '04508', genericName: 'Ciprofloxacin lactate (ciprofloxacin)' }],
  [/^paroxetine hcl$/i, { udCode: '05230', genericName: 'Paroxetine HCl (paroxetine)' }],
  [/^warfarin sodium$/i, { udCode: '03951', genericName: 'Warfarin' }],
  [/^spironolactone$/i, { udCode: '00050', genericName: 'Spironolactone' }],
  [/^enalapril maleate$/i, { udCode: '01675', genericName: 'Enalapril maleate (enalapril)' }],
]
const alert = (a: string, b: string, severity: string, nursingAction: string, mechanism: string, type = 'DRUG_INTERACTION') => ({
  alertId: `db50::${a}::${b}`, type, severity, drugA: { udCode: a }, drugB: { udCode: b },
  nursingAction, mechanism, source: '北榮藥劑部交互作用資料庫 (.50 OLAP.DRGINACT)',
})
const ALERTS = [
  alert('04508', '03951', 'high', '併用或停用quinolones時，應密切監測PT、INR及臨床症狀以調整warfarin劑量；並指導病人若有異常出血應立即告知醫師。', '併用時可能增加warfarin抗凝血作用，引發凝血時間延長或出血。'),
  alert('03951', '04373', 'high', '併用時應持續監測PT、INR及臨床症狀以調整warfarin劑量；並指導病人若有異常出血應立即告知醫師。', '併用時可能增加warfarin抗凝血作用，引發凝血時間延長或出血。'),
  alert('04373', '05230', 'high', '儘量避免併用，若需併用建議改以較不抑制CYP2D6之SSRIs如citalopram、esciltalopram或venlafaxine取代。', '部份SSRIs抑制CYP2D6而減少tamoxifen活性代謝物endoxifen之生成，可能降低抗癌療效而增加乳癌復發風險。'),
  alert('00050', '01675', 'moderate', '定期追蹤血清鉀離子 (K+) 與腎功能 (eGFR/Cr)，注意高血鉀相關心電圖變化。', '保鉀利尿劑或鉀離子補充劑與 ACEI/ARB 併用會減少腎臟排鉀，易導致高血鉀症。'),
]

async function mockInteractionService(page: Page) {
  const bodies: Array<{ medications: Array<Record<string, unknown>> }> = []
  await page.route('https://ddi.e2e.test/api/ddi-check', async (route) => {
    const body = route.request().postDataJSON()
    bodies.push(body)
    await route.fulfill({
      json: {
        resolvedMedications: body.medications.map((medication: { drugName: string; nhiCode?: string }, inputIndex: number) => {
          const known = KNOWN.find(([pattern]) => pattern.test(medication.drugName))?.[1]
          return known
            ? { inputIndex, ...known, englishName: medication.drugName, allNhiCodes: medication.nhiCode ? [medication.nhiCode] : [] }
            : { inputIndex, udCode: `RAW-${inputIndex + 1}`, matchedBy: 'rawName', genericName: medication.drugName }
        }),
        alerts: ALERTS,
      },
    })
  })
  return bodies
}

test('DDI counts cross-visit interactions, opens from the 用藥 line, and sends drug names and drug codes only', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-11-13T04:00:00Z'))
  const bodies = await mockInteractionService(page)
  await importBundle(page, { bundlePath })
  const panel = await openLeftTab(page, /^用藥$/)

  const line = panel.getByRole('button', { name: /交互作用：需注意 4 項（避免併用 1）/ })
  await expect(line).toBeVisible()
  // An unmatched ingredient is ours to fix: only the 安全 tab names it.
  await expect(line).not.toContainText('未檢核')
  await line.click()
  // The tab carries the count; the unchecked drug behind the dot is in its name.
  await expect(page.getByRole('tab', { name: '安全 · DDI：需注意 4 項，另有 1 項未檢核' }).first()).toBeVisible()

  const section = page.locator('[data-tour="right-content-medication-safety"]').getByRole('region', { name: '藥物交互作用' })
  await expect(section.getByText('需注意 4 項（避免併用 1） · 已檢核 6／7 項')).toBeVisible()
  // The drug the service could not place is named in the open, not folded.
  await expect(section.getByText('未檢核 1 項（成分未對到）：')).toBeVisible()
  const avoid = section.getByRole('button', { name: /TAMOXIFEN.* × PAROXETINE/ })
  await expect(avoid).toContainText('儘量避免併用')
  await expect(section.getByRole('button', { name: /CIPROFLOXACIN.* × WARFARIN/ })).toBeVisible()
  // The same-visit pair is listed and counted like the others, with no 同次開立 mark (#678).
  await expect(section.getByRole('button', { name: /SPIRONOLACTONE.* × ENALAPRIL/ })).toBeVisible()
  await expect(section.getByText(/同次開立/)).toHaveCount(0)
  // The six checked drugs are named under the pairs, one per line, so 用藥 need not be opened (#671).
  const checked = section.getByRole('list', { name: '已檢核的藥' }).getByRole('listitem')
  await expect(checked).toHaveText([/TAMOXIFEN/i, /CIPROFLOXACIN/i, /PAROXETINE/i, /WARFARIN/i, /SPIRONOLACTONE/i, /ENALAPRIL/i])

  await avoid.click()
  await expect(section.getByText(/減少tamoxifen活性代謝物/)).toBeVisible()
  await expect(section.getByText(/院內/).first()).toBeVisible()
  await expect(section.getByText(/合成範例診所/).first()).toBeVisible()


  // One request for the list, however many places show it. Each drug goes as
  // a name and, where recorded, its NHI drug code (#553); nothing about the
  // patient — name, birth date, record id — leaves the browser.
  expect(bodies).toHaveLength(1)
  for (const medication of bodies[0]!.medications) {
    expect(Object.keys(medication).every(key => key === 'drugName' || key === 'nhiCode')).toBe(true)
  }
  expect(JSON.stringify(bodies[0])).not.toMatch(/合成資料|1958|synthetic-interaction/)

  for (const width of [320, 390, 768, 1440]) {
    await page.setViewportSize({ width, height: 900 })
    const feature = page.getByRole('button', { name: '功能', exact: true })
    if (width < 768 && await feature.isVisible()) await feature.click()
    await expect(avoid).toBeVisible()
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true)
  }
})

test('DDI stays, greyed, and says why when the hospital service cannot be reached', async ({ page }) => {
  await page.clock.setFixedTime(new Date('2026-11-13T04:00:00Z'))
  await page.route('https://ddi.e2e.test/**', route => route.abort('connectionrefused'))
  await importBundle(page, { bundlePath })
  const panel = await openLeftTab(page, /^用藥$/)
  await expect(panel.getByText(/TAMOXIFEN/).first()).toBeVisible()
  const line = panel.getByRole('button', { name: /交互作用未檢核：連不上院內藥劑資料庫/ })
  await expect(line).toBeVisible()
  await line.click()
  const content = page.locator('[data-tour="right-content-medication-safety"]')
  await expect(content.getByText('連不上院內藥劑資料庫，交互作用未檢核')).toBeVisible()
  await expect(content.getByRole('button', { name: '重試' })).toBeVisible()
  await expect(page.getByRole('tab', { name: '安全 · DDI：未檢核，連不上院內服務' }).first()).toBeAttached()
})

test('安全 counts AI reminders and DDI apart and keeps its own name beside both numbers', async ({ page }, testInfo) => {
  await page.clock.setFixedTime(new Date('2026-11-13T04:00:00Z'))
  await mockInteractionService(page)
  const bundle = JSON.parse(fs.readFileSync(bundlePath, 'utf8'))
  bundle.entry.push({ resource: {
    resourceType: 'DetectedIssue', id: 'ai-reminder-1', status: 'preliminary', severity: 'high',
    meta: { tag: [{ system: 'https://mediprisma.tw/fhir/CodeSystem/resource-origin', code: 'ai-reminder' }] },
    extension: [{ url: 'https://mediprisma.tw/fhir/StructureDefinition/ai-reminder-visit-date', valueDate: '2026-11-13' }],
    code: { text: 'K 5.7 偏高，仍在用 spironolactone' }, patient: { reference: 'Patient/synthetic-interaction' },
    identifiedDateTime: '2026-11-12T22:00:00+08:00',
  } })
  const file = testInfo.outputPath('with-reminder.json')
  fs.writeFileSync(file, JSON.stringify(bundle))
  await importBundle(page, { bundlePath: file })
  const tab = page.getByRole('tab', { name: '安全 · AI 提醒：高 1 項；DDI：需注意 4 項，另有 1 項未檢核' }).locator('visible=true').first()
  await expect(tab).toBeVisible()
  // In a narrow strip the counts must not squeeze the name out.
  expect(await tab.locator('span.truncate').evaluate((el) => el.clientWidth > 0 && el.scrollWidth <= el.clientWidth)).toBe(true)
  await tab.click()
  const content = page.locator('[data-tour="right-content-medication-safety"]')
  await expect(content.getByText('K 5.7 偏高，仍在用 spironolactone')).toBeVisible()
  await expect(content.getByRole('region', { name: '藥物交互作用' })).toBeVisible()
  // A split too narrow for every tab scrolls: neither end of the strip is cut off for good.
  await page.setViewportSize({ width: 800, height: 900 })
  const strip = page.locator('[data-tour="right-tabs"]').locator('visible=true')
  const ends = await strip.evaluate((el) => {
    const box = el.getBoundingClientRect()
    const tabs = el.querySelectorAll('[role="tab"]')
    el.scrollLeft = 0
    const first = tabs[0]!.getBoundingClientRect().left - box.left
    el.scrollLeft = el.scrollWidth
    return { first, last: box.right - tabs[tabs.length - 1]!.getBoundingClientRect().right }
  })
  expect(ends.first).toBeGreaterThanOrEqual(-1)
  expect(ends.last).toBeGreaterThanOrEqual(-1)
  await page.screenshot({ path: testInfo.outputPath('narrow.png') })
})
