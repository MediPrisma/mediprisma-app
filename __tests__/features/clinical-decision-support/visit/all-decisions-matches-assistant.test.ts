/**
 * 「全部」 lists the questions the clinic assistant lists for the same record (owner 2026-12-02, #705: 「能不能
 * mediprisma上面的全部頁面，對齊門診助理會出現的CDSS提醒內容」). The assistant's choice, as
 * mediprisma-ai-assistant `apps/server/src/prep/cdss.ts` and `prepare-patient.ts` `suggestionsFrom` make it:
 *   1. only the pages whose disease the record holds (stage other than 'none');
 *   2. only each page's queue, and of it only safety, act and confirm points;
 *   3. a question two pages share once.
 * Each synthetic demo record's pages are built once, as the app builds them, and both choices are read off the same
 * models; what differs in how the two build a model (previous visit, hospital adjustment, pilot gate) is not this
 * test's. If this fails: make `buildAllDecisions` (renderers/visit/all-decisions.ts) choose as above, not the other way.
 */
import fs from 'node:fs'
import path from 'node:path'
import { CARE_PACKS } from '@voho0000/personalized-care'
import { LocalBundleService } from '@/src/infrastructure/fhir/services/local-bundle.service'
import { createHospitalAwareCdssPatientProfile } from '@/features/clinical-decision-support/utils/hospital-medication-profile'
import { buildHospitalAwareCdssResult } from '@/features/clinical-decision-support/utils/hospital-medication-review'
import { buildVisitModel, hasVisitMap, visitMapOf } from '@/features/clinical-decision-support/renderers/visit/visit-model.source'
import { buildAllDecisions, type AllDecisionsPack } from '@/features/clinical-decision-support/renderers/visit/all-decisions'
import { visitDecisionKey } from '@/features/clinical-decision-support/renderers/visit/visit-decisions'
import type { CdssResult } from '@/features/clinical-decision-support/types'

const NOW = new Date('2026-12-02T09:00:00+08:00')
const DIR = path.join(process.cwd(), 'app/dev/cdss-scenarios/bundles')
const SCENARIOS = fs.readdirSync(DIR).filter((file) => /^p\d+-.*\.json$/.test(file))

function packsOf(file: string): AllDecisionsPack[] {
  const bundle = JSON.parse(fs.readFileSync(path.join(DIR, file), 'utf8'))
  const data = LocalBundleService.parse(bundle)!.collection
  const patient = bundle.entry.find((entry: { resource: { resourceType: string } }) => entry.resource.resourceType === 'Patient').resource
  const profile = createHospitalAwareCdssPatientProfile({ ...data, patient: { id: patient.id, age: NOW.getFullYear() - Number(patient.birthDate.slice(0, 4)), gender: patient.gender }, now: NOW })
  const results = new Map<string, CdssResult>()
  for (const pack of CARE_PACKS) if (pack.applies(profile)) results.set(pack.id, buildHospitalAwareCdssResult(pack, profile, 'zh-TW'))
  return [...results].flatMap(([packId, result]) => {
    if (!hasVisitMap(packId)) return []
    const companions = Object.fromEntries((visitMapOf(packId)?.companions ?? []).flatMap((id) => (results.has(id) ? [[id, results.get(id)!]] : [])))
    const model = buildVisitModel({ packId, result, profile, companions, locale: 'zh-TW' })
    return model ? [{ packId, packVersion: result.packVersion, model }] : []
  })
}

/** The assistant's choice, rules 1–3 above. */
function assistantKeys(packs: readonly AllDecisionsPack[]): string[] {
  const seen = new Set<string>()
  const keys: string[] = []
  for (const { model } of packs) {
    if (model.stage === 'none') continue
    for (const dp of model.queue) {
      const point = model.points.find((candidate) => candidate.dp === dp)
      if (!point || (point.state !== 'safety' && point.state !== 'act' && point.state !== 'confirm')) continue
      const shared = point.decisionId ?? `${point.source}:${point.semanticId}`
      if (seen.has(shared)) continue
      seen.add(shared)
      keys.push(visitDecisionKey(point))
    }
  }
  return keys
}

it('has synthetic demo records to compare', () => {
  expect(SCENARIOS.length).toBeGreaterThanOrEqual(10)
})

describe.each(SCENARIOS)('「全部」 on %s', (file) => {
  it('lists the questions the clinic assistant lists, before any is decided', () => {
    const packs = packsOf(file)
    const all = buildAllDecisions(packs, {}, NOW)
    expect(all.items.filter((item) => item.row.current).map((item) => item.key).sort()).toEqual(assistantKeys(packs).sort())
  })
})
