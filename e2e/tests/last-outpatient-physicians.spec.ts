import fs from 'node:fs/promises'
import type { Page } from '@playwright/test'
import { test, expect } from '../fixtures/test'
import { EMBED_PARENT, serveEmbedParent } from '../fixtures/embed-parent'
import { importBundle, SYNTHETIC_BUNDLE } from '../fixtures/import'

// 上次門診 with two physicians' visits and the reports that followed them.
// Covers #451 (physician filter, all physicians by default), #474 (orders with
// no report yet) and #485 (every physician's reports since the clinician's own
// last visit), and #714 (the viewing doctor known by the staff code 北榮懷爾抓抓
// hands over, never by name). Fictional data throughout.
const HOSPITAL_META = { tag: [{ system: 'urn:wildcatch:source', code: 'vghtpe-outpatient-supplement' }] }
const PATIENT = { reference: 'Patient/test-patient-1' }
const OWN = '陳怡君'
const OTHER = '林志明'
// HIS writes each visit's physician with the staff code; the hand-off names the viewer's.
const OWN_CODE = 'DOC1234A'
const OWN_DOCTOR_TAG = { system: 'https://github.com/voho0000/EHR-FHIR-BRIDGE/CodeSystem/own-doctor-id', code: OWN_CODE }

const visit = (id: string, date: string, physician: string, department: string) => ({
  resourceType: 'Encounter', id, meta: HOSPITAL_META, status: 'finished',
  class: { system: 'http://terminology.hl7.org/CodeSystem/v3-ActCode', code: 'AMB' },
  subject: PATIENT, period: { start: `${date}T09:00:00+08:00` },
  serviceType: { text: department }, participant: [{ individual: { display: `${physician} (${physician === OWN ? OWN_CODE : 'DOC5678B'})` } }],
  serviceProvider: { display: '臺北榮總' },
})

const lab = (id: string, loinc: string, text: string, value: number, unit: string, date: string, encounter: string) => ({
  resourceType: 'Observation', id, meta: HOSPITAL_META, status: 'final', subject: PATIENT,
  category: [{ coding: [{ system: 'http://terminology.hl7.org/CodeSystem/observation-category', code: 'laboratory' }] }],
  code: { coding: [{ system: 'http://loinc.org', code: loinc, display: text }], text },
  valueQuantity: { value, unit }, effectiveDateTime: `${date}T09:40:00+08:00`,
  encounter: { reference: `Encounter/${encounter}` },
})

// What the hospital bridge delivers for an order HIS has no request or report for yet.
const awaitingOrder = (id: string, text: string, encounter: string, appointment: boolean) => ({
  resourceType: 'ServiceRequest', id, status: 'active', intent: 'order', subject: PATIENT,
  meta: { tag: [...HOSPITAL_META.tag, { system: 'https://github.com/voho0000/EHR-FHIR-BRIDGE/CodeSystem/order-report-state', code: 'awaiting-report' }] },
  code: { text }, encounter: { reference: `Encounter/${encounter}` },
  ...(appointment ? { orderDetail: [{ text: '頻次: APPOINT' }] } : {}),
})

// Newest first: another physician after the clinician's own last visit, the
// own last visit, another physician before it, an older own visit.
async function twoPhysicianBundle(outputPath: string, ownDoctor = false, extra: object[] = []) {
  const bundle = JSON.parse(await fs.readFile(SYNTHETIC_BUNDLE, 'utf8'))
  if (ownDoctor) bundle.meta = { ...bundle.meta, tag: [...(bundle.meta?.tag ?? []), OWN_DOCTOR_TAG] }
  const resources = [
    visit('v-own-old', '2026-07-10', OWN, '心臟內科'),
    visit('v-other-before', '2026-08-20', OTHER, '腎臟科'),
    visit('v-own-last', '2026-09-05', OWN, '心臟內科'),
    visit('v-other-after', '2026-10-09', OTHER, '腎臟科'),
    lab('cr-old', '2160-0', 'Creatinine', 1.1, 'mg/dL', '2026-07-10', 'v-own-old'),
    lab('ferritin', '2276-4', 'Ferritin', 45, 'ng/mL', '2026-08-20', 'v-other-before'),
    lab('cr', '2160-0', 'Creatinine', 1.26, 'mg/dL', '2026-09-05', 'v-own-last'),
    lab('bnp', '33762-6', 'NT-proBNP', 612, 'pg/mL', '2026-10-09', 'v-other-after'),
    awaitingOrder('so-echo', 'Echocardiography', 'v-other-after', true),
    ...extra,
  ]
  bundle.entry.push(...resources.map((resource) => ({ resource })))
  await fs.writeFile(outputPath, JSON.stringify(bundle))
  return outputPath
}

async function openLastOutpatient(page: Page, bundlePath: string, viewerHandoff = false) {
  await page.setViewportSize({ width: 1440, height: 1000 })
  await importBundle(page, { bundlePath, viewerHandoff })
  const tab = page.getByRole('tab', { name: '上次門診' })
  await expect(tab).toBeVisible({ timeout: 20_000 })
  await tab.click()
  const card = page.getByTestId('last-outpatient')
  await expect(card).toBeVisible({ timeout: 20_000 })
  return card
}

const row = (card: ReturnType<Page['getByTestId']>, text: string | RegExp) =>
  card.getByRole('table').getByRole('row').filter({ hasText: text })

test('every physician is listed by default, and picking one narrows the visits and their results together', async ({ page }, testInfo) => {
  test.setTimeout(120_000)
  const card = await openLastOutpatient(page, await twoPhysicianBundle(testInfo.outputPath('bundle.json')))
  const visits = card.getByRole('group', { name: '院內門診' }).getByRole('button')
  const filter = card.getByRole('combobox', { name: '依醫師篩選門診' })

  // #451: all physicians, opened on the newest visit.
  await expect(filter).toContainText('全部醫師')
  await expect(visits).toHaveCount(4)
  await expect(visits.and(page.locator('[aria-pressed="true"]'))).toContainText('2026/10/09')
  await expect(row(card, 'NT-proBNP')).toContainText('612')
  // #714: no doctor code handed over, so no visit is called the viewer's.
  await expect(card.getByText('（您）')).toHaveCount(0)

  // #474: an order written at that visit with no report yet is listed.
  const awaiting = card.getByTestId('last-outpatient-awaiting')
  await expect(awaiting).toContainText('已開立，尚無報告')
  await expect(awaiting.getByRole('listitem').filter({ hasText: 'Echocardiography' })).toContainText('已預約')

  // #451: one physician narrows the list and opens that list's newest visit.
  await filter.click()
  await page.getByRole('option', { name: new RegExp(OWN) }).click()
  await expect(filter).toContainText(OWN)
  await expect(visits).toHaveCount(2)
  await expect(visits.filter({ hasText: '2026/10/09' })).toHaveCount(0)
  await expect(visits.and(page.locator('[aria-pressed="true"]'))).toContainText('2026/09/05')
  await expect(row(card, 'CREA')).toContainText('1.26')
  await expect(row(card, 'NT-proBNP')).toHaveCount(0)
  await expect(awaiting).toHaveCount(0)

  await card.getByRole('button', { name: '清除醫師篩選' }).click()
  await expect(filter).toContainText('全部醫師')
  await expect(visits).toHaveCount(4)
})

test('a file picked by hand names nobody as the viewer, even when it carries an earlier hand-off’s code', async ({ page }, testInfo) => {
  test.setTimeout(120_000)
  const card = await openLastOutpatient(page, await twoPhysicianBundle(testInfo.outputPath('bundle.json'), true))
  const visits = card.getByRole('group', { name: '院內門診' }).getByRole('button')
  await expect(visits.and(page.locator('[aria-pressed="true"]'))).toContainText('2026/10/09')
  await expect(card.getByText('（您）')).toHaveCount(0)
  await expect(card.getByRole('group', { name: '顯示範圍' })).toHaveCount(0)
})

test('with the doctor code handed over, every physician’s results since their own last visit are gathered, none from before', async ({ page }, testInfo) => {
  test.setTimeout(120_000)
  const card = await openLastOutpatient(page, await twoPhysicianBundle(testInfo.outputPath('bundle.json'), true), true)
  const visits = card.getByRole('group', { name: '院內門診' }).getByRole('button')
  const scope = card.getByRole('group', { name: '顯示範圍' })

  // #485: opens on the own last visit, gathering it and every later visit.
  await expect(visits.and(page.locator('[aria-pressed="true"]'))).toContainText('2026/09/05')
  await expect(visits.filter({ hasText: '2026/09/05' })).toContainText(`${OWN}（您）`)
  await expect(visits.filter({ hasText: '2026/10/09' })).not.toContainText('（您）')
  await expect(scope.getByRole('button', { name: '這次之後・全部' })).toHaveAttribute('aria-pressed', 'true')
  await expect(card.getByText('合併 2 次門診')).toBeVisible()
  await expect(row(card, 'CREA')).toContainText('1.26')
  await expect(row(card, 'NT-proBNP')).toContainText('612')
  // Another physician's result from before the own visit is not gathered.
  await expect(row(card, /ferritin/i)).toHaveCount(0)
  // The later visit's order with no report yet comes along, named by its visit.
  await expect(card.getByTestId('last-outpatient-awaiting').getByRole('listitem').filter({ hasText: 'Echocardiography' })).toContainText('10/09')

  // Only the clinician's own orders from that visit on.
  await scope.getByRole('button', { name: '這次之後・自己' }).click()
  await expect(row(card, 'CREA')).toContainText('1.26')
  await expect(row(card, 'NT-proBNP')).toHaveCount(0)

  // The other physician's earlier visit still opens on its own.
  await visits.filter({ hasText: '2026/08/20' }).click()
  await expect(row(card, /ferritin/i)).toContainText('45')
  await expect(row(card, 'CREA')).toHaveCount(0)
})

test('results an earlier visit ordered but done after an unplanned own visit are gathered, under the day they were done', async ({ page }, testInfo) => {
  test.setTimeout(120_000)
  // The draw 09/05 booked is done on 11/02; the clinician saw the patient unplanned on 10/15 and ordered nothing.
  const bundle = await twoPhysicianBundle(testInfo.outputPath('bundle.json'), true, [
    visit('v-own-interim', '2026-10-15', OWN, '心臟內科'),
    lab('ldl-late', '13457-7', 'LDL-C', 88, 'mg/dL', '2026-11-02', 'v-own-last'),
    lab('cr-late', '2160-0', 'Creatinine', 1.31, 'mg/dL', '2026-11-02', 'v-own-last'),
  ])
  const card = await openLastOutpatient(page, bundle, true)
  const visits = card.getByRole('group', { name: '院內門診' }).getByRole('button')
  await expect(visits.and(page.locator('[aria-pressed="true"]'))).toContainText('2026/10/15')
  await expect(row(card, 'LDL')).toContainText('88')
  await expect(row(card, 'CREA')).toContainText('1.31')
  await expect(card.getByRole('columnheader', { name: /本次.*11\/02/ })).toBeVisible()
  // The other physician's result was known before 10/15.
  await expect(row(card, 'NT-proBNP')).toHaveCount(0)

  await card.getByRole('button', { name: '只看這次' }).click()
  await expect(row(card, 'LDL')).toHaveCount(0)
})

// The hospital's results it could not tie to a visit: outside a stay they are in the list, a stay's are one line.
const untied = (id: string, loinc: string, text: string, value: number, unit: string, date: string, flag?: 'H' | 'L') => {
  const { encounter: _encounter, ...result } = lab(id, loinc, text, value, unit, date, 'none')
  return { ...result, ...(flag ? { interpretation: [{ coding: [{ system: 'http://terminology.hl7.org/CodeSystem/v3-ObservationInterpretation', code: flag }] }] } : {}) }
}
const UNTIED_RESULTS = [
  { resourceType: 'Encounter', id: 'v-stay', meta: HOSPITAL_META, status: 'finished', subject: PATIENT,
    class: { system: 'http://terminology.hl7.org/CodeSystem/v3-ActCode', code: 'IMP' },
    period: { start: '2026-10-20T14:00:00+08:00', end: '2026-10-26T11:00:00+08:00' }, serviceProvider: { display: '臺北榮總' } },
  untied('a1c-out', '4548-4', 'HbA1c', 7.4, '%', '2026-10-30', 'H'),
  untied('k-out', '2823-3', 'Potassium', 4.4, 'mmol/L', '2026-10-30'),
  untied('k-in', '2823-3', 'Potassium', 5.8, 'mmol/L', '2026-10-21', 'H'),
  untied('na-in', '2951-2', 'Sodium', 131, 'mmol/L', '2026-10-21', 'L'),
  untied('hb-in', '718-7', 'Hemoglobin', 11.2, 'g/dL', '2026-10-24', 'L'),
  untied('wbc-in', '6690-2', 'WBC', 7.1, '10^3/uL', '2026-10-24'),
]

test('results tied to no visit are listed since the own visit, those of a stay on one line that opens', async ({ page }, testInfo) => {
  test.setTimeout(120_000)
  const card = await openLastOutpatient(page, await twoPhysicianBundle(testInfo.outputPath('bundle.json'), true, UNTIED_RESULTS), true)
  await expect(row(card, 'HbA1c')).toContainText('7.4')
  const line = card.getByRole('button', { name: /住院期間的檢查驗/ })
  await expect(line).toContainText('10/20–10/26 · 4 項 · 異常 3')
  await expect(card.getByRole('table')).toHaveCount(1)
  await line.click()
  await expect(card.getByRole('table')).toHaveCount(2)
  await expect(card.getByTestId('last-outpatient-stay').getByRole('row').filter({ hasText: '5.8' })).toHaveCount(1)
  await card.getByRole('button', { name: '這次之後・自己' }).click()
  await expect(line).toHaveCount(0)
  await expect(row(card, 'HbA1c')).toHaveCount(0)
})

// The 門診 AI 助理 frames the app beside a clinic. Another doctor captured this record, so the code it
// carries is theirs; the assistant says whose clinic it is. (Parent page: see embed-compact.spec.ts.)
for (const named of [true, false]) {
  test(`framed by the assistant, ${named ? 'the clinic’s doctor is the viewer, not whoever captured the record' : 'a record handed over without the clinic’s doctor names nobody'}`, async ({ page, baseURL }, testInfo) => {
    test.setTimeout(120_000)
    const file = await twoPhysicianBundle(testInfo.outputPath('bundle.json'), false, [
      visit('v-own-interim', '2026-10-15', OWN, '心臟內科'),
      lab('ldl-late', '13457-7', 'LDL-C', 88, 'mg/dL', '2026-11-02', 'v-own-last'),
    ])
    const bundle = JSON.parse(await fs.readFile(file, 'utf8'))
    bundle.meta = { ...bundle.meta, tag: [...(bundle.meta?.tag ?? []), { ...OWN_DOCTOR_TAG, code: 'DOC5678B' }] }
    const base = { source: 'mediprisma-ai-assistant', version: 1 }
    const record = { ...base, type: 'mediprisma:embed-import', requestId: 'imp', bundle: JSON.stringify(bundle), ...(named ? { clinicDoctorId: OWN_CODE } : {}) }
    const body = `<!doctype html><body style="margin:0"><iframe id="f" src="${baseURL}/" style="width:1400px;height:900px;border:0"></iframe><script>
const f = document.getElementById('f'); const send = (m) => f.contentWindow.postMessage(m, ${JSON.stringify(baseURL)})
addEventListener('message', (e) => {
  if (e.source !== f.contentWindow) return
  if (e.data?.type === 'mediprisma:embed-ready') send(${JSON.stringify(record).replace(/</g, '\\u003c')})
  if (e.data?.type === 'mediprisma:embed-imported' && e.data.ok) send(${JSON.stringify({ ...base, type: 'mediprisma:embed-navigate', requestId: 'nav', view: 'last-outpatient', compact: true })})
})
</script></body>`
    const server = await serveEmbedParent(body)
    try {
      await page.setViewportSize({ width: 1440, height: 1000 })
      await page.addInitScript(() => localStorage.setItem('medical-note-locale', 'zh-TW'))
      await page.goto(EMBED_PARENT)
      const card = page.frameLocator('#f').getByTestId('last-outpatient')
      await expect(card).toBeVisible({ timeout: 60_000 })
      const shown = card.getByRole('group', { name: '院內門診' }).getByRole('button').and(page.frameLocator('#f').locator('[aria-pressed="true"]'))
      await expect(shown).toContainText('2026/10/15')
      if (named) {
        await expect(shown).toContainText(`${OWN}（您）`)
        await expect(row(card, 'LDL')).toContainText('88')
      } else {
        await expect(card.getByText('（您）')).toHaveCount(0)
        await expect(row(card, 'LDL')).toHaveCount(0)
      }
    } finally {
      server.close()
    }
  })
}
