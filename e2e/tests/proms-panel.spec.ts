import { readFileSync, writeFileSync } from 'node:fs'
import { test, expect } from '../fixtures/test'
import { signInCdssAccount, stubCdssAccount } from '../fixtures/cdss-account'
import { importBundle, openPatientTab, SYNTHETIC_BUNDLE } from '../fixtures/import'

test.use({ initializeFirebaseFirestore: true })

// 病人自填問卷 (PROMs) panel, /app-hmc only (issue #751). Run against a dev
// server started with NEXT_PUBLIC_PROMS_PANEL=on. The /proms/v1 answers are
// intercepted locally: synthetic patient, questionnaire and scores only.
const MRN = '1000001'
const URL_DEMO = 'https://example.org/Questionnaire/syn-demo'
const frequency = ['從不', '很少', '有時', '經常', '總是']
const choice = (index: number) => ({ valueCoding: { system: 'https://example.org/CodeSystem/syn-demo-frequency', code: `f${index}`, display: frequency[index] } })
const questionnaire = {
  resourceType: 'Questionnaire', url: URL_DEMO, version: '1.0.0', title: '合成示範量表（僅供測試）', status: 'active', language: 'zh-TW',
  item: [
    { linkId: 'activity', type: 'group', text: '過去一週的日常活動', item: [
      { linkId: 'q1', type: 'choice', text: '我能輕鬆做完家事' },
      { linkId: 'q2', type: 'choice', text: '我能出門散步十分鐘' },
      { linkId: 'q3', type: 'choice', text: '我能爬一層樓梯' },
    ] },
    { linkId: 'mood', type: 'group', text: '過去一週的感受', item: [
      { linkId: 'q4', type: 'choice', text: '我對自己的作息感到滿意' },
      { linkId: 'q5', type: 'choice', text: '我覺得很疲倦' },
      { linkId: 'q6', type: 'choice', text: '我睡得安穩' },
    ] },
    { linkId: 'q7', type: 'integer', text: '過去一週有幾天出門活動（0–7）' },
    { linkId: 'comment', type: 'string', text: '其他想告訴醫師的事' },
  ],
}
// fhir-server#22 score: proms core's ScoreResult (schemaVersion 2). A scale's `total` is its number of questions.
const scored = (scaleId: string, score: number, answered: number, total: number) => ({ scaleId, status: 'scored', score, raw: score, answered, total })
const record = (n: number, authored: string, scales: object[], item: object[] = []) => ({
  submissionId: `00000000-0000-4000-8000-00000000000${n}`, responseId: `r${n}`, receivedAt: authored, authored,
  questionnaire: { url: URL_DEMO, version: '1.0.0' }, schemaVersion: 2,
  score: { ruleSet: { id: 'syn-demo-scoring', version: '1.0.0', digest: 'a'.repeat(64) }, questionnaire: `${URL_DEMO}|1.0.0`, scales },
  questionnaireResponse: { resourceType: 'QuestionnaireResponse', questionnaire: `${URL_DEMO}|1.0.0`, status: 'completed', authored,
    subject: { identifier: { system: 'https://mediprisma.tw/fhir/pilot/hospital-mrn/vghtpe', value: MRN } }, item },
})
const records = [
  record(3, '2026-12-10T09:12:00+08:00', [scored('activity', 75, 3, 3), scored('mood', 62.5, 2, 3), scored('total', 70, 5, 6)], [
    { linkId: 'activity', item: [
      { linkId: 'q1', text: '我能輕鬆做完家事', answer: [choice(3)] },
      { linkId: 'q2', text: '我能出門散步十分鐘', answer: [choice(3)] },
      { linkId: 'q3', text: '我能爬一層樓梯', answer: [choice(2)] },
    ] },
    { linkId: 'mood', item: [
      { linkId: 'q4', text: '我對自己的作息感到滿意', answer: [choice(2)] },
      { linkId: 'q5', text: '我覺得很疲倦', answer: [choice(1)] },
    ] },
    { linkId: 'q7', text: '過去一週有幾天出門活動（0–7）', answer: [{ valueInteger: 4 }] },
  ]),
  record(2, '2026-11-12T09:30:00+08:00', [scored('activity', 50, 2, 3), { scaleId: 'mood', status: 'notScored', reason: 'tooFewAnswers', answered: 1, total: 3, minAnswered: 2 },
    { scaleId: 'total', status: 'notScored', reason: 'tooFewAnswers', answered: 3, total: 6, minAnswered: 5 }]),
  record(1, '2026-10-08T10:05:00+08:00', [scored('activity', 41.7, 3, 3), scored('mood', 58.3, 3, 3), scored('total', 50, 6, 6)]),
]

test('the patient tab shows the stored questionnaire results by 病歷號', async ({ page, context }, info) => {
  test.skip(process.env.NEXT_PUBLIC_PROMS_PANEL !== 'on', 'Requires a server started with NEXT_PUBLIC_PROMS_PANEL=on')
  test.setTimeout(120_000)
  await page.setViewportSize({ width: 1440, height: 900 })
  await stubCdssAccount(context)
  const fixture = JSON.parse(readFileSync(SYNTHETIC_BUNDLE, 'utf8'))
  const patient = fixture.entry.find((entry: { resource: { resourceType: string } }) => entry.resource.resourceType === 'Patient').resource
  patient.identifier = [{ system: 'urn:oid:his.patient.mrn', value: MRN }]
  const bundlePath = info.outputPath('synthetic-bundle.json')
  writeFileSync(bundlePath, JSON.stringify(fixture))
  await page.addInitScript(() => localStorage.setItem('medical-note-locale', 'zh-TW'))

  const asked: unknown[] = []
  await page.route('**/proms/v1/responses/list', async route => {
    asked.push(route.request().postDataJSON())
    await route.fulfill({ contentType: 'application/json', body: JSON.stringify({ records, nextBefore: null }) })
  })
  await page.route('**/proms/v1/questionnaires/read', route => route.fulfill({ contentType: 'application/json', body: JSON.stringify(questionnaire) }))

  await page.goto('/')
  await signInCdssAccount(page)
  await importBundle(page, { bundlePath })
  await page.goto('/?site=vghtpe')
  await openPatientTab(page)
  const panel = page.locator('[data-proms-instrument]')
  await expect(panel).toBeVisible()
  expect(asked[0]).toEqual({ site: 'vghtpe', mrn: MRN, page_size: 50 })
  await expect(panel).toContainText('total 70')
  // Owner's placement (2026-12-10): the card sits right below 問題清單.
  const titles = await page.locator('[data-testid="clinical-tab-content-patient"] [data-slot="clinical-section-marker"]')
    .evaluateAll(markers => markers.map(marker => marker.parentElement?.textContent?.trim() ?? ''))
  expect(titles[titles.findIndex(title => title.startsWith('問題清單')) + 1]).toBe('病人自填問卷')
  // One line: name, scores and date; the trend and answers open from it (#786).
  await expect(panel.locator('summary')).toHaveText(/^合成示範量表（僅供測試）activity 75mood 62\.5total 70(12\/10|2026-12-10)$/)
  await expect(panel.locator('[data-proms-trend]')).toBeHidden()
  await panel.locator('summary').click()
  await expect(panel.locator('[data-proms-trend-scale="total"]')).toHaveText('total：10/08 50 → 11/12 不計分（作答 3／6 題，少於 5 題） → 12/10 70')
  await expect(panel.locator('[data-proms-trend-scale="activity"]')).toHaveText('activity：10/08 41.7 → 11/12 50 → 12/10 75')
  await expect(panel.getByText('未答')).toHaveCount(2)
  await panel.scrollIntoViewIfNeeded()
  await page.screenshot({ path: info.outputPath('proms-panel.png') })
  await page.setViewportSize({ width: 390, height: 844 })
  await panel.scrollIntoViewIfNeeded()
  await page.screenshot({ path: info.outputPath('proms-panel-mobile.png') })
})
