import { useEffect } from 'react'
import { act, render, waitFor } from '@testing-library/react'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { PromsCard } from '@/features/clinical-summary/proms/PromsCard'
import { useImportBundle } from '@/features/import-bundle/hooks/useImportBundle'
import { usePatient } from '@/src/application/hooks/patient/use-patient-query.hook'
import { useOwnDoctorId } from '@/src/application/hooks/use-hospital-capture-reasons.hook'
import { LocalBundleService } from '@/src/infrastructure/fhir/services/local-bundle.service'

// Synthetic patients and staff codes only. The real import, patient query and PROMs card; storing takes a while,
// which is when the next record's doctor is already known and the last patient is still on screen.
jest.mock('@/src/application/providers/auth.provider', () => ({ useAuth: () => ({ user: { uid: 'physician-uid' }, isAnonymous: false }) }))
jest.mock('@/src/application/providers/language.provider', () => ({ useLanguage: () => ({ locale: 'zh-TW', t: {} }) }))
jest.mock('@/src/application/telemetry/collector', () => ({ isCollectorSite: () => true }))
jest.mock('@/src/shared/config/firebase.config', () => ({
  auth: { currentUser: { uid: 'physician-uid', isAnonymous: false, getIdToken: async () => 'synthetic-token' } },
}))
jest.mock('@/src/infrastructure/cache/encrypted-session-cache', () => {
  const actual = jest.requireActual('@/src/infrastructure/cache/encrypted-session-cache')
  return { ...actual, purgeAiResultCaches: jest.fn(), purgeExpiredAiResultCaches: jest.fn(),
    getSessionBundleKey: async () => { await new Promise(resolve => setTimeout(resolve, 40)); return null } }
})
// jsdom's File has no arrayBuffer(); its content is what this test wrote.
jest.mock('@/features/import-bundle/services/local-import-file.service', () => ({
  prepareLocalImportFile: async (picked: { bundle: unknown }) => ({ bundle: picked.bundle, originalFhir: new Blob(['{}']) }),
}))
process.env.NEXT_PUBLIC_CDSS_ADMISSION = 'firebase'

const file = (mrn: string) => ({ bundle: { resourceType: 'Bundle', type: 'collection', entry: [{ resource: {
  resourceType: 'Patient', id: `synthetic-${mrn}`, identifier: [{ system: 'urn:oid:his.patient.mrn', value: mrn }], name: [{ text: '合成病人' }],
} }] } }) as unknown as File

const importer: { current?: ReturnType<typeof useImportBundle>['importFile'] } = {}
const shown = new Set<string>()
function Screen() {
  const { importFile } = useImportBundle()
  useEffect(() => { importer.current = importFile }, [importFile])
  const { patient } = usePatient()
  shown.add(`${patient?.identifier?.[0]?.value ?? '-'}/${useOwnDoctorId() ?? '-'}`)
  return <PromsCard />
}

it('never pairs the patient on screen with the next record’s doctor', async () => {
  const asked: string[] = []
  const originalFetch = global.fetch
  global.fetch = jest.fn(async (_url: unknown, init: RequestInit) => {
    const body = JSON.parse(String(init.body))
    asked.push(`${body.mrn}/${body.physician_code ?? '-'}`)
    return { status: 200, text: async () => JSON.stringify({ records: [], nextBefore: null }) }
  }) as unknown as typeof fetch
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } })
  const view = render(<QueryClientProvider client={client}><Screen /></QueryClientProvider>)
  const open = async (mrn: string, clinicDoctorId?: string) => {
    await act(async () => { await importer.current!(file(mrn), clinicDoctorId ? { clinicDoctorId } : undefined) })
    await waitFor(() => expect(asked.at(-1)).toBe(`${mrn}/${clinicDoctorId ?? '-'}`))
  }
  try {
    await open('1000001')
    await open('1000002', 'DOC0001A')
    await open('1000003', 'DOC0002B')
    await open('1000004', 'DOC0002B')
    expect(asked).toEqual(['1000001/-', '1000002/DOC0001A', '1000003/DOC0002B', '1000004/DOC0002B'])
    const doctorOf: Record<string, string> = { 1000001: '-', 1000002: 'DOC0001A', 1000003: 'DOC0002B', 1000004: 'DOC0002B' }
    for (const pair of shown) {
      const [mrn, doctor] = pair.split('/')
      if (doctor !== '-') expect(doctor).toBe(doctorOf[mrn])
    }
  } finally {
    view.unmount()
    client.clear()
    await LocalBundleService.clear()
    global.fetch = originalFetch
  }
})
