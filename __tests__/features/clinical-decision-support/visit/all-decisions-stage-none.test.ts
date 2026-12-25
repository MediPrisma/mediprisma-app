/**
 * Guard (owner 2026-12-02, #705: 「又沒診斷碼也沒有EKG證據，為什麼會出現詢問AF or AFL?」):
 * a disease page whose disease the record holds nothing of (`stage` 'none')
 * puts nothing in 「全部」 — no row, no 「等資料」 or 「目前不需處理」 line, no
 * count — whichever page it is. Built from the real packs on synthetic
 * records, so a new page, or a page's entry question, is held to it too.
 * If this fails: filter the page out by `model.stage` in `buildAllDecisions`
 * (renderers/visit/all-decisions.ts), not by its packId or its DP number.
 */
import { CARE_PACKS } from '@voho0000/personalized-care'
import { LocalBundleService } from '@/src/infrastructure/fhir/services/local-bundle.service'
import { createHospitalAwareCdssPatientProfile } from '@/features/clinical-decision-support/utils/hospital-medication-profile'
import { buildHospitalAwareCdssResult } from '@/features/clinical-decision-support/utils/hospital-medication-review'
import { buildVisitModel, hasVisitMap } from '@/features/clinical-decision-support/renderers/visit/visit-model.source'
import { buildAllDecisions, type AllDecisionsPack } from '@/features/clinical-decision-support/renderers/visit/all-decisions'

const NOW = new Date('2026-12-02T09:00:00+08:00')

function mapPacks(codes: string[]): AllDecisionsPack[] {
  const resources = [
    { resourceType: 'Patient', id: 'patient' },
    ...codes.map((code) => ({ resourceType: 'Condition', id: code, code: { coding: [{ system: 'http://hl7.org/fhir/sid/icd-10-cm', code }] } })),
  ]
  const data = LocalBundleService.parse({ resourceType: 'Bundle', entry: resources.map((resource) => ({ resource })) } as never)!.collection
  const profile = createHospitalAwareCdssPatientProfile({ ...data, patient: { id: 'patient', age: 70, gender: 'male' }, now: NOW })
  return CARE_PACKS.filter((pack) => hasVisitMap(pack.id) && pack.applies(profile)).flatMap((pack) => {
    const result = buildHospitalAwareCdssResult(pack, profile, 'zh-TW')
    const model = buildVisitModel({ packId: pack.id, result, profile, locale: 'zh-TW' })
    return model ? [{ packId: pack.id, packVersion: result.packVersion, model }] : []
  })
}

function packsIn(packs: readonly AllDecisionsPack[]): Set<string> {
  const all = buildAllDecisions(packs, {}, NOW)
  return new Set([
    ...all.items.flatMap((item) => [item.pack.packId, ...item.sources.map((source) => source.packId)]),
    ...[...all.waiting, ...all.done].flatMap((line) => line.sources.map((source) => source.packId)),
    ...Object.entries(all.open).filter(([, count]) => count > 0).map(([packId]) => packId),
  ])
}

describe.each([
  ['heart failure only', ['I50.2']],
  ['hypertension only', ['I10']],
  ['coronary disease only', ['I25.10']],
  ['dyslipidemia only', ['E78.5']],
  ['atrial fibrillation only', ['I48.91']],
  ['nothing coded', []],
])('「全部」 on a record with %s', (_name, codes) => {
  it('lists nothing of a page whose disease the record does not hold', () => {
    const packs = mapPacks(codes)
    const none = packs.filter((pack) => pack.model.stage === 'none').map((pack) => pack.packId)
    const shown = packsIn(packs)
    for (const packId of none) expect(shown.has(packId)).toBe(false)
    expect(buildAllDecisions(packs, {}, NOW).open).toEqual(expect.objectContaining(Object.fromEntries(none.map((packId) => [packId, 0]))))
  })
})

it('has pages at stage none to hold to it: AF and coronary disease on a heart-failure record', () => {
  const none = mapPacks(['I50.2']).filter((pack) => pack.model.stage === 'none').map((pack) => pack.packId)
  expect(none).toEqual(expect.arrayContaining(['atrial-fibrillation-cdss', 'chronic-coronary-disease-cdss']))
})

it('still lists the page of a disease the record holds', () => {
  const packs = mapPacks(['I48.91'])
  expect(packs.find((pack) => pack.packId === 'atrial-fibrillation-cdss')?.model.stage).not.toBe('none')
  expect(packsIn(packs).has('atrial-fibrillation-cdss')).toBe(true)
})
