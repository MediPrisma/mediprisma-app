import fs from 'node:fs'
import { test, expect } from '../fixtures/test'
import { importBundle, openFeaturePanel } from '../fixtures/import'

// Owner 2026-12-08: a hospital 慢箋 counts as in use through its last fill and
// 30 more days; any other order whose supply ran out stays a record to check.
// A fictional hypertension patient returning on 10/1 with amlodipine written on
// 6/15: fills of 30 days reach 9/12 on a three-fill slip, 7/14 without one.

const subject = { reference: 'Patient/fictional-chronic-slip' }
const NAME = 'Norvasc * tab 5 mg'

function bundle(chronic: boolean) {
  return {
    resourceType: 'Bundle', type: 'collection', timestamp: '2026-10-01T04:00:00Z',
    entry: [
      { resource: { resourceType: 'Patient', id: 'fictional-chronic-slip', name: [{ text: '慢箋 CDSS 測試' }], gender: 'female', birthDate: '1961-01-01' } },
      { resource: {
        resourceType: 'Condition', id: 'fictional-htn', subject, clinicalStatus: { coding: [{ code: 'active' }] },
        code: { coding: [{ system: 'http://hl7.org/fhir/sid/icd-10-cm', code: 'I10' }] },
      } },
      { resource: {
        resourceType: 'MedicationRequest', id: 'fictional-amlodipine', status: 'active', intent: 'order', subject,
        authoredOn: '2026-06-15',
        medicationCodeableConcept: { text: NAME, coding: [{ system: 'urn:oid:vgh.medication.product', code: NAME, display: NAME }] },
        dispenseRequest: {
          expectedSupplyDuration: { value: 30, unit: 'days', system: 'http://unitsofmeasure.org', code: 'd' },
          ...(chronic ? { numberOfRepeatsAllowed: 2 } : {}),
        },
        ...(chronic ? { courseOfTherapyType: {
          coding: [{ system: 'http://terminology.hl7.org/CodeSystem/medicationrequest-course-of-therapy', code: 'continuous' }],
        } } : {}),
        dosageInstruction: [{
          text: 'Synthetic prescription only',
          timing: { repeat: { frequency: 1, period: 1, periodUnit: 'd' } },
          doseAndRate: [{ doseQuantity: { value: 1, unit: 'TAB' } }],
        }],
      } },
    ],
  }
}

async function openHypertensionPage(page: import('@playwright/test').Page, chronic: boolean) {
  await page.clock.setFixedTime(new Date('2026-10-01T04:00:00Z'))
  await page.setViewportSize({ width: 1440, height: 900 })
  const file = test.info().outputPath('fictional-chronic-slip.json')
  fs.writeFileSync(file, JSON.stringify(bundle(chronic)))
  await importBundle(page, { bundlePath: file })
  await openFeaturePanel(page)
  await page.getByRole('tab', { name: '設定', exact: true }).click()
  await page.getByRole('tab', { name: '顯示與關於', exact: true }).click()
  const beta = page.getByRole('switch', { name: '開啟 Beta 功能', exact: true })
  if (!(await beta.isChecked())) await beta.click()
  await page.getByRole('tab', { name: /個人化照護指引/ }).click()
  await page.getByTestId('cdss-disease-switch-hypertension-cdss').click()
  const book = page.getByTestId('cdss-visit-book')
  await expect(book).toBeVisible()
  return book
}

test('a hospital 慢箋 within 30 days of its last fill keeps hypertension as treated', async ({ page }) => {
  const book = await openHypertensionPage(page, true)
  await expect(book).toContainText('高血壓追蹤')
  await expect(book).not.toContainText('確認高血壓？')
  await page.screenshot({ path: test.info().outputPath('chronic-slip.png') })
})

test('an order that is not a 慢箋 and ran out is still a record to check', async ({ page }) => {
  const book = await openHypertensionPage(page, false)
  await expect(book).toContainText('確認高血壓？')
  await page.screenshot({ path: test.info().outputPath('not-chronic.png') })
})
