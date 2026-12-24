import { FhirMapper } from '@/src/infrastructure/fhir/mappers/fhir.mapper'
import { documentsWithFewerVisits, listClinicalDocuments, resolveSelectedDocuments, formatDocumentsSection } from '@/src/core/utils/clinical-documents.utils'
import { scopeClinicalDataForAi } from '@/src/core/utils/ai-clinical-scope.utils'
import { DEFAULT_DATA_SELECTION, DEFAULT_DATA_FILTERS } from '@/src/shared/constants/data-selection.constants'
import { createHospitalAwareCdssPatientProfile } from '@/features/clinical-decision-support/utils/hospital-medication-profile'
import { documentNarrative } from '@voho0000/personalized-care-fhir'
import { LocalBundleService } from '@/src/infrastructure/fhir/services/local-bundle.service'
import { buildClinicalContextFitCandidate } from '@/src/core/utils/adaptive-clinical-context.utils'
import { estimateTokens } from '@/src/shared/utils/token-estimator'

// Entirely synthetic: two physicians, primary/secondary diagnoses and orders
// without results. Exercise the real import, AI selection and CDSS adapters.
const note = (id: string, date: string, body: string) => FhirMapper.toDocumentReference({
  resourceType: 'DocumentReference', id, status: 'current', date,
  meta: { tag: [{ system: 'urn:wildcatch:source', code: 'vghtpe-outpatient-supplement' }] },
  type: { text: '門診 SOAP 與醫囑' },
  content: [{ attachment: { contentType: 'text/html', data: Buffer.from(body).toString('base64') } }],
})
const documents = [
  note('vgh-one', '2026-01-27', '<p>S: Follow-up</p><p>O: Pulse: 72 bpm</p><p>A: Primary I10 hypertension; Secondary E11.9 diabetes</p><p>P: Order TSH and Free T4; results pending</p>'),
  note('vgh-two', '2025-11-04', '<p>S: Second physician follow-up</p><p>O: Stable</p><p>A: Dyslipidemia</p><p>P: Order lipid panel; results pending</p>'),
]

test('both physician notes, diagnoses and pending orders reach default AI document context', () => {
  const listed = listClinicalDocuments({ documentReferences: documents })
  const selected = resolveSelectedDocuments(listed, 'latestAdmission', [])
  expect(selected.map(d => d.id)).toEqual(['vgh-one', 'vgh-two'])
  const scoped = scopeClinicalDataForAi({ documentReferences: documents }, DEFAULT_DATA_SELECTION,
    DEFAULT_DATA_FILTERS, selected.map(d => d.id), Date.parse('2026-10-15'))
  const context = JSON.stringify(formatDocumentsSection(listClinicalDocuments(scoped)))
  for (const text of ['S: Follow-up', 'O: Pulse', 'Primary I10', 'Secondary E11.9', 'Order TSH and Free T4', 'Second physician', 'Order lipid panel', 'results pending']) {
    expect(context).toContain(text)
  }
  expect(resolveSelectedDocuments(listed, 'custom', ['vgh-two']).map(d => d.id)).toEqual(['vgh-two'])
  const excluded = scopeClinicalDataForAi({ documentReferences: documents }, { ...DEFAULT_DATA_SELECTION, documents: false },
    DEFAULT_DATA_FILTERS, selected.map(d => d.id), Date.parse('2026-10-15'))
  expect(excluded.documentReferences).toEqual([])
})

test('CDSS reads the same SOAP narrative and preserves both diagnosis references/ranks', () => {
  const conditions = ['I10', 'E11.9'].map((code, index) => FhirMapper.toCondition({
    resourceType: 'Condition', id: `dx-${index}`, code: { coding: [{ system: 'http://hl7.org/fhir/sid/icd-10-cm', code }] },
    subject: { reference: 'Patient/synthetic' }, category: [{ coding: [{ code: 'encounter-diagnosis' }] }],
  } as any))
  const encounter = FhirMapper.toEncounter({ id: 'visit', diagnosis: conditions.map((c, i) => ({ condition: { reference: `Condition/${c.id}` }, rank: i + 1 })) })
  expect(encounter.diagnosis?.map(d => d.rank)).toEqual([1, 2])
  const profile = createHospitalAwareCdssPatientProfile({
    patient: { id: 'synthetic', age: 60 }, conditions, encounters: [encounter],
    observations: [], medications: [], allergies: [], carePlans: [], documentReferences: documents,
    now: new Date('2026-10-15'),
  })
  expect(profile.facts.noteVitalHeartRate).toMatchObject({ numericValue: 72 })
  expect(profile.facts.type2DiabetesDiagnosis.sources?.some(source => source.resourceId === 'dx-1')).toBe(true)
  expect(JSON.stringify(profile.facts)).toContain('vgh-one')
  expect(documentNarrative(documents[0])).toContain('Order TSH and Free T4; results pending')
  expect(documentNarrative(documents[1])).toContain('Order lipid panel; results pending')
})

test('local bundle ingestion retains supplement metadata and both documents', () => {
  const parsed = LocalBundleService.parse({ resourceType: 'Bundle', type: 'collection', entry: [
    { resource: { resourceType: 'Patient', id: 'synthetic', name: [{ text: 'Synthetic Patient' }] } },
    ...documents.map(document => ({ resource: { resourceType: 'DocumentReference', ...document } })),
  ] })
  expect(parsed).not.toBeNull()
  const selected = resolveSelectedDocuments(listClinicalDocuments(parsed!.collection), 'latestAdmission', [])
  expect(selected.map(d => d.id)).toEqual(['vgh-one', 'vgh-two'])
})

test.each(['latestAdmission', 'recentAdmissions'] as const)('%s keeps discharge plus SOAP, without forcing other tagged reports', (mode) => {
  const discharge = { ...documents[0], id: 'discharge', date: '2026-09-01', type: { coding: [{ code: '18842-5' }] } }
  const report = { ...documents[0], id: 'other-report', type: { text: 'Radiology report' } }
  const docs = listClinicalDocuments({ documentReferences: [discharge, ...documents, report] })
  const selected = resolveSelectedDocuments(docs, mode, [])
  expect(selected.map(d => d.id)).toEqual(['discharge', 'vgh-one', 'vgh-two'])
  expect(resolveSelectedDocuments(docs, 'custom', ['vgh-two']).map(d => d.id)).toEqual(['vgh-two'])
})

test('short SOAP notes donate unused token shares to a longer discharge summary', () => {
  const longText = 'Discharge diagnosis and course. '.repeat(100)
  const docs = [{ id: 'discharge', title: 'Discharge', isDischargeSummary: true, text: longText },
    ...listClinicalDocuments({ documentReferences: documents })]
  const exactBudget = docs.reduce((sum, doc) => sum + estimateTokens(doc.text), 0)
  const section = formatDocumentsSection(docs, exactBudget)!
  expect(section.items[0]).toContain(longText)
  expect(JSON.stringify(section)).not.toContain('middle of document omitted')
  const constrained = formatDocumentsSection(docs, Math.floor(exactBudget / 2))!
  expect(constrained.items[0]).toContain('middle of document omitted')
  expect(constrained.items[1]).toContain(docs[1].text)
  expect(constrained.items[2]).toContain(docs[2].text)
})

// The outpatient assistant's record holds every visit and no importer tag. Synthetic.
const visit = (id: string, date: string, physician?: string, department?: string) => ({
  ...note(id, date, `<p>A: ${id}</p>`), meta: undefined, description: department, ...(physician ? { author: [{ display: physician }] } : {}),
})
const discharge = (id: string, date: string) => ({ ...note(id, date, '<p>Course</p>'), meta: undefined, type: { coding: [{ code: '18842-5' }] } })

test.each(['latestAdmission', 'recentAdmissions'] as const)('%s adds the latest note of each physician when the record holds every visit', (mode) => {
  const docs = listClinicalDocuments({ documentReferences: [
    visit('onc-old', '2026-03-01', '甲醫師', '血液科'), visit('onc-new', '2026-06-01', '甲醫師', '血液科'), visit('onc-mid', '2026-04-01', '甲醫師', '腫瘤科'),
    visit('thyroid', '2025-12-01', '乙醫師', '新陳代謝科'), discharge('stay', '2026-05-01'),
  ] })
  expect(resolveSelectedDocuments(docs, mode, []).map((d) => d.id)).toEqual(['onc-new', 'stay', 'thyroid'])
  expect(resolveSelectedDocuments(docs, 'custom', ['onc-old']).map((d) => d.id)).toEqual(['onc-old'])
})

test('a note without its physician counts by department', () => {
  const docs = listClinicalDocuments({ documentReferences: [
    visit('a1', '2026-01-01', undefined, '胸腔科'), visit('a2', '2026-02-01', undefined, '胸腔科'), visit('b', '2026-01-15', undefined, '眼科'), discharge('stay', '2026-05-01'),
  ] })
  expect(resolveSelectedDocuments(docs, 'recentAdmissions', []).map((d) => d.id)).toEqual(['stay', 'a2', 'b'])
})

test('the notes the importer picked are not picked again', () => {
  const docs = listClinicalDocuments({ documentReferences: [...documents, visit('other', '2026-03-01', '丙醫師'), discharge('stay', '2026-05-01')] })
  expect(resolveSelectedDocuments(docs, 'recentAdmissions', []).map((d) => d.id)).toEqual(['stay', 'vgh-one', 'vgh-two'])
})

test('a chart over its budget leaves out the oldest visit notes and nothing else', () => {
  const docs = listClinicalDocuments({ documentReferences: [
    visit('new', '2026-06-01', '甲醫師'), visit('mid', '2026-03-01', '乙醫師'), visit('old', '2026-01-01', '丙醫師'), discharge('stay', '2025-05-01'),
  ] })
  // The title and the boundary lines leave with the note.
  const note = estimateTokens(formatDocumentsSection([docs.find((d) => d.id === 'old')!])!.items[0])
  expect(documentsWithFewerVisits(docs, 'recentAdmissions', 1)).toEqual(['new', 'mid', 'stay'])
  expect(documentsWithFewerVisits(docs, 'recentAdmissions', note)).toEqual(['new', 'mid', 'stay'])
  expect(documentsWithFewerVisits(docs, 'recentAdmissions', note + 1)).toEqual(['new', 'stay'])
  // All of them would not be enough: the later tiers narrow the chart as they did before these notes were sent.
  expect(documentsWithFewerVisits(docs, 'recentAdmissions', 10_000)).toBeUndefined()
  expect(documentsWithFewerVisits(docs, 'custom', 1)).toBeUndefined()
  expect(documentsWithFewerVisits(docs, 'latestAdmission', 1)).toEqual(['new', 'mid', 'stay'])
  // The importer picked these: they stay in every tier, as before.
  const picked = listClinicalDocuments({ documentReferences: [...documents, discharge('stay', '2025-05-01')] })
  expect(documentsWithFewerVisits(picked, 'recentAdmissions', 1)).toBeUndefined()
})

test.each(['full', 'trimmed', 'compact', 'tight', 'prioritized'] as const)('the %s fit tier sends no document the user left unticked', (tier) => {
  const docs = listClinicalDocuments({ documentReferences: [visit('soap-a', '2026-06-01', '甲醫師'), visit('soap-b', '2026-05-20', '乙醫師'), discharge('stay', '2026-05-01')] })
  for (const ticked of [['stay'], ['soap-b'], []]) {
    const { profile } = buildClinicalContextFitCandidate({ selection: DEFAULT_DATA_SELECTION, filters: DEFAULT_DATA_FILTERS, documentMode: 'custom', documentIds: ticked }, tier, 16000)
    expect(resolveSelectedDocuments(docs, profile.documentMode, profile.documentIds, profile.narrowed).map((d) => d.id)).toEqual(ticked)
  }
  const { profile } = buildClinicalContextFitCandidate({ selection: DEFAULT_DATA_SELECTION, filters: DEFAULT_DATA_FILTERS, documentMode: 'recentAdmissions', documentIds: [] }, tier, 16000)
  expect(resolveSelectedDocuments(docs, profile.documentMode, profile.documentIds, profile.narrowed).map((d) => d.id))
    .toEqual(tier === 'full' || tier === 'prioritized' ? ['soap-a', 'soap-b', 'stay'] : ['stay'])
})
