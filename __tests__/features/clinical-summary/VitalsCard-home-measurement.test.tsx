import { createHash, webcrypto } from 'node:crypto'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { render as renderBare, screen, waitFor } from '@testing-library/react'
import type { ReactElement } from 'react'
import { VitalsCard } from '@/features/clinical-summary/vitals/VitalsCard'
import { homeLookupQuery, homeMeasurementLink } from '@/features/clinical-summary/vitals/utils/home-measurement-link'
import { fetchHomeReadings } from '@/features/clinical-summary/vitals/utils/home-measurement-readings'

// A fresh cache per test: each test asks the service again.
const render = (ui: ReactElement) => renderBare(ui, {
  wrapper: ({ children }) => <QueryClientProvider client={client}>{children}</QueryClientProvider>,
})
let client: QueryClient
beforeEach(() => { client = new QueryClient() })
afterEach(() => client.clear())

let mockPatient: any
let mockUser: any
let mockGridProps: any
// jsdom cannot sit on the production origin the launch check asks for; the card tests set the answer.
let mockHospitalLaunch: boolean | undefined

jest.mock('@/src/application/launch/medcloud-launch-context', () => {
  const actual = jest.requireActual('@/src/application/launch/medcloud-launch-context')
  return { ...actual, isVghtpeLaunchUrl: (url: string) => mockHospitalLaunch ?? actual.isVghtpeLaunchUrl(url) }
})

// The card tests stand in a synthetic pilot account; the real check is tested below with its own hash set.
jest.mock('@/features/clinical-summary/vitals/utils/home-measurement-access', () => ({
  isHomeMeasurementPilotUser: async (user: any) => user?.email === 'pilot@example.test',
}))
const { isHomeMeasurementPilotUser } = jest.requireActual('@/features/clinical-summary/vitals/utils/home-measurement-access')

jest.mock('@/features/clinical-summary/vitals/utils/home-measurement-readings', () => ({
  ...jest.requireActual('@/features/clinical-summary/vitals/utils/home-measurement-readings'),
  currentIdToken: async () => 'synthetic-token',
}))

jest.mock('@/src/application/providers/auth.provider', () => ({
  useAuth: () => ({ user: mockUser }),
}))

jest.mock('@/src/application/hooks/patient/use-patient-query.hook', () => ({
  usePatient: () => ({ patient: mockPatient, loading: false, error: null }),
}))

jest.mock('@/features/clinical-summary/vitals/hooks/useVitals', () => ({
  useVitals: () => ({ vitalSigns: [], isLoading: false, error: null }),
}))

jest.mock('@/features/clinical-summary/vitals/hooks/useVitalsView', () => ({
  useVitalsView: () => [],
}))

jest.mock('@/features/clinical-summary/vitals/components/VitalsGrid', () => ({
  VitalsGrid: (props: any) => { mockGridProps = props; return null },
}))

jest.mock('@/src/application/providers/language.provider', () => ({
  useLanguage: () => ({
    t: { vitals: { title: '生命徵象', homeMeasurement: '居家量測', homeMeasurementHint: '限院內網路', homeMeasurementNoReadings: '沒有血壓' } },
  }),
}))

const APP = 'https://mediprisma.tw/app/'
const HOSPITAL_LAUNCH = 'https://mediprisma.tw/app/?medcloud2=auto&site=vghtpe'
// Synthetic patients only.
const hospitalPatient = {
  id: '1000001', resourceType: 'Patient', name: [{ use: 'official', text: '示範甲' }], birthDate: '1950-01-01',
  identifier: [{ use: 'official', system: 'urn:oid:his.patient.mrn', value: '1000001' }],
}
const cloudPatient = {
  id: 'cloud-1', resourceType: 'Patient', name: [{ text: '示範乙' }], birthDate: '1960-02-02',
  identifier: [{ system: 'https://cloud-wildcatch.invalid/fhir/IdentifierSystem/masked-tw-national-id', value: 'A1234*****' }],
}
const HOSPITAL_LINK = `https://health-app.mediprisma.tw/open#${new URLSearchParams({ chart: '1000001', name: '示範甲' })}`
const hashOf = (link: string | null) => Object.fromEntries(new URLSearchParams(new URL(link!).hash.slice(1)))

describe('homeMeasurementLink', () => {
  it('opens a patient with hospital data by 病歷號, wherever the app was launched', () => {
    const link = homeMeasurementLink(hospitalPatient as any, APP)
    expect(link).toBe(HOSPITAL_LINK)
  })

  it('without a 病歷號, in the hospital launch, passes name and birth date for the service to offer as candidates', () => {
    const link = homeMeasurementLink(cloudPatient as any, HOSPITAL_LAUNCH)
    expect(link?.startsWith('https://health-app.mediprisma.tw/open#')).toBe(true)
    expect(hashOf(link)).toEqual({ name: '示範乙', birth: '1960-02-02' })
    expect(new URL(link!).search).toBe('')
  })

  it('without a 病歷號, a masked name or missing birth date opens the service home page instead', () => {
    expect(homeMeasurementLink({ ...cloudPatient, name: [{ text: '示○乙' }] } as any, HOSPITAL_LAUNCH)).toBe('https://health-app.mediprisma.tw/')
    expect(homeMeasurementLink({ ...cloudPatient, birthDate: undefined } as any, HOSPITAL_LAUNCH)).toBe('https://health-app.mediprisma.tw/')
  })

  it('gives no link outside the hospital launch when there is no 病歷號', () => {
    expect(homeMeasurementLink(cloudPatient as any, APP)).toBeNull()
    expect(homeMeasurementLink(cloudPatient as any, 'https://mediprisma.tw/app-hmc/')).toBeNull()
  })

  it('sends the name beside the 病歷號, wherever the app was launched, unless it is masked or not one name', () => {
    expect(homeLookupQuery(hospitalPatient as any, APP)).toEqual({ chart: '1000001', patientName: '示範甲' })
    for (const name of [undefined, [], [{ text: '示○甲' }], [{ text: '示範甲' }, { text: '示範乙' }],
      [{ use: 'official', family: '示', given: ['範甲'] }, { use: 'old', text: '示範乙' }]]) {
      expect(homeLookupQuery({ ...hospitalPatient, name } as any, APP)).toEqual({ chart: '1000001' })
    }
  })

  it('gives no link without a patient', () => {
    expect(homeMeasurementLink(null, HOSPITAL_LAUNCH)).toBeNull()
  })

  it('does not look at de-identification: the doctor sees the hospital records, so the 病歷號 is used as it is', () => {
    expect(homeMeasurementLink({ ...hospitalPatient, deidentified: true } as any, APP)).toBe(HOSPITAL_LINK)
    expect(homeMeasurementLink({ ...cloudPatient, name: [{ use: 'anonymous', text: '示範乙' }] } as any, HOSPITAL_LAUNCH))
      .toBe(`https://health-app.mediprisma.tw/open#${new URLSearchParams({ name: '示範乙', birth: '1960-02-02' })}`)
  })
})

const PILOT = { email: 'pilot@example.test', emailVerified: true }
const PILOT_HASHES = new Set([createHash('sha256').update('pilot@example.test').digest('hex')])

// jsdom's crypto has no subtle; the browser's does.
beforeAll(() => {
  if (!globalThis.crypto.subtle) {
    Object.defineProperty(globalThis.crypto, 'subtle', { value: webcrypto.subtle, configurable: true })
  }
})

describe('isHomeMeasurementPilotUser', () => {
  it('lets in only the pilot account, by verified email in any case', async () => {
    await expect(isHomeMeasurementPilotUser({ email: ' Pilot@Example.TEST ', emailVerified: true }, PILOT_HASHES)).resolves.toBe(true)
    await expect(isHomeMeasurementPilotUser({ ...PILOT, emailVerified: false }, PILOT_HASHES)).resolves.toBe(false)
    await expect(isHomeMeasurementPilotUser({ email: 'other@example.test', emailVerified: true }, PILOT_HASHES)).resolves.toBe(false)
    await expect(isHomeMeasurementPilotUser(null, PILOT_HASHES)).resolves.toBe(false)
    await expect(isHomeMeasurementPilotUser(PILOT)).resolves.toBe(false)
  })
})

// What the service answers for a chart lookup.
const answer = (body: unknown, status = 200) => jest.fn(async () => ({ ok: status < 400, status, json: async () => body })) as unknown as typeof fetch
const token = async () => 'synthetic-token'

describe('fetchHomeReadings', () => {
  it('asks the service by 病歷號 with the doctor’s sign-in', async () => {
    const fetchImpl = answer({ matches: [{ readingDays: 3 }] })
    await expect(fetchHomeReadings({ chart: '1000001' }, token, fetchImpl)).resolves.toMatchObject({ readings: 'some' })
    const [url, init] = (fetchImpl as unknown as jest.Mock).mock.calls[0]
    expect(url).toBe('https://health-app.mediprisma.tw/api/patient-lookup')
    expect(init.method).toBe('POST')
    expect(init.headers.authorization).toBe('Bearer synthetic-token')
    expect(JSON.parse(init.body)).toEqual({ chart: '1000001' })
  })

  it('says "none" when the patient has no readings there, or is on no list it keeps', async () => {
    await expect(fetchHomeReadings({ chart: '1000001' }, token, answer({ matches: [{ readingDays: 0 }] }))).resolves.toMatchObject({ readings: 'none' })
    await expect(fetchHomeReadings({ chart: '1000001' }, token, answer({ matches: [] }))).resolves.toMatchObject({ readings: 'none' })
  })

  it('says "unknown" when it cannot get an answer: off the hospital network, signed out, refused, or an older service', async () => {
    const offline = jest.fn(async () => { throw new TypeError('Failed to fetch') }) as unknown as typeof fetch
    await expect(fetchHomeReadings({ chart: '1000001' }, token, offline)).resolves.toMatchObject({ readings: 'unknown' })
    await expect(fetchHomeReadings({ chart: '1000001' }, async () => null, answer({ matches: [{ readingDays: 3 }] }))).resolves.toMatchObject({ readings: 'unknown' })
    await expect(fetchHomeReadings({ chart: '1000001' }, token, answer({ error: 'forbidden' }, 403))).resolves.toMatchObject({ readings: 'unknown' })
    await expect(fetchHomeReadings({ chart: '1000001' }, token, answer({ matches: [{ listId: 'x' }] }))).resolves.toMatchObject({ readings: 'unknown' })
    // The service could not tell whose readings they are (identity still to be confirmed).
    await expect(fetchHomeReadings({ chart: '1000001' }, token, answer({ matches: [{ readingDays: null }] }))).resolves.toMatchObject({ readings: 'unknown' })
  })
})

describe('fetchHomeReadings by name', () => {
  const byName = { name: '示範乙', birthDate: '1960-02-02' }
  it('asks by name and birth date, and takes the one patient they lead to', async () => {
    const fetchImpl = answer({ matches: [{ chart: '1000002', readingDays: 4 }] })
    await expect(fetchHomeReadings(byName, token, fetchImpl)).resolves.toMatchObject({ readings: 'some' })
    expect(JSON.parse((fetchImpl as unknown as jest.Mock).mock.calls[0][1].body)).toEqual(byName)
    await expect(fetchHomeReadings(byName, token, answer({ matches: [] }))).resolves.toMatchObject({ readings: 'none' })
  })

  it('says "unknown" when the name leads to several people, or to one the service gives no readings for', async () => {
    await expect(fetchHomeReadings(byName, token, answer({ matches: [{ chart: '1000002', readingDays: 4 }, { chart: '1000003', readingDays: 2 }] }))).resolves.toEqual({ readings: 'unknown', bp: null })
    await expect(fetchHomeReadings(byName, token, answer({ matches: [{ chart: '1000002' }, { chart: '1000003' }] }))).resolves.toEqual({ readings: 'unknown', bp: null })
    await expect(fetchHomeReadings(byName, token, answer({ matches: [{ chart: '' }] }))).resolves.toEqual({ readings: 'unknown', bp: null })
  })
})

const HOME_BP = { ruleVersion: 'hbpm-722-v0', start: '2026-10-24', end: '2026-10-30', systolic: 128, diastolic: 78, heartRate: 70, days: 5, sessions: 9, sufficient: true, complete: false, dataComplete: true }

describe('fetchHomeReadings: the 722 summary', () => {
  it('passes on the service’s 722 week with the answer', async () => {
    await expect(fetchHomeReadings({ chart: '1000001' }, token, answer({ matches: [{ readingDays: 5, homeBp: HOME_BP }] }))).resolves.toEqual({
      readings: 'some',
      bp: { start: '2026-10-24', end: '2026-10-30', systolic: 128, diastolic: 78, heartRate: 70, days: 5, sessions: 9, sufficient: true, dataComplete: true },
    })
  })

  it('has no numbers without readings, or when the summary is missing or malformed', async () => {
    await expect(fetchHomeReadings({ chart: '1000001' }, token, answer({ matches: [{ readingDays: 0, homeBp: HOME_BP }] }))).resolves.toEqual({ readings: 'none', bp: null })
    await expect(fetchHomeReadings({ chart: '1000001' }, token, answer({ matches: [{ readingDays: 5, homeBp: null }] }))).resolves.toEqual({ readings: 'some', bp: null })
    await expect(fetchHomeReadings({ chart: '1000001' }, token, answer({ matches: [{ readingDays: 5, homeBp: { ...HOME_BP, systolic: '128' } }] }))).resolves.toEqual({ readings: 'some', bp: null })
    await expect(fetchHomeReadings({ chart: '1000001' }, token, answer({ matches: [{ readingDays: null, homeBp: HOME_BP }] }))).resolves.toEqual({ readings: 'unknown', bp: null })
  })
})

describe('VitalsCard home readings button', () => {
  const realFetch = global.fetch
  beforeEach(() => { mockUser = PILOT; global.fetch = answer({ matches: [{ readingDays: 3 }] }) })
  afterEach(() => { global.fetch = realFetch })

  it('is dimmed, still clickable, when the service has no readings for the patient', async () => {
    mockPatient = hospitalPatient
    global.fetch = answer({ matches: [{ readingDays: 0 }] })
    render(<VitalsCard />)
    const link = await screen.findByRole('link', { name: /居家量測/ })
    await waitFor(() => expect(link).toHaveClass('opacity-50'))
    expect(link).toHaveAttribute('title', '沒有血壓')
    expect(link).toHaveAttribute('href', HOSPITAL_LINK)
  })

  it('stays lit when there are readings, or when the service cannot be reached', async () => {
    mockPatient = hospitalPatient
    const { unmount } = render(<VitalsCard />)
    let link = await screen.findByRole('link', { name: /居家量測/ })
    await waitFor(() => expect(global.fetch).toHaveBeenCalled())
    expect(link).not.toHaveClass('opacity-50')
    unmount()
    client = new QueryClient() // the first answer is kept for minutes
    global.fetch = jest.fn(async () => { throw new TypeError('Failed to fetch') }) as unknown as typeof fetch
    render(<VitalsCard />)
    link = await screen.findByRole('link', { name: /居家量測/ })
    await waitFor(() => expect(global.fetch).toHaveBeenCalled())
    expect(link).not.toHaveClass('opacity-50')
    expect(link).toHaveAttribute('title', '限院內網路')
  })

  it('hands the 722 week to the grid, and nothing when the service cannot answer', async () => {
    mockPatient = hospitalPatient
    global.fetch = answer({ matches: [{ readingDays: 5, homeBp: HOME_BP }] })
    const { unmount } = render(<VitalsCard />)
    await waitFor(() => expect(mockGridProps.homeBp).toMatchObject({ systolic: 128, diastolic: 78, end: '2026-10-30' }))
    unmount()
    client = new QueryClient() // the first answer is kept for minutes
    global.fetch = jest.fn(async () => { throw new TypeError('Failed to fetch') }) as unknown as typeof fetch
    render(<VitalsCard />)
    await waitFor(() => expect(global.fetch).toHaveBeenCalled())
    await new Promise((resolve) => setTimeout(resolve, 20))
    expect(mockGridProps.homeBp).toBeNull()
  })

  it('without a 病歷號 yet, in the hospital launch, asks by name and birth date and shows that 722 week', async () => {
    mockHospitalLaunch = true
    try {
      mockPatient = cloudPatient
      global.fetch = answer({ matches: [{ chart: '1000002', readingDays: 5, homeBp: HOME_BP }] })
      render(<VitalsCard />)
      await waitFor(() => expect(mockGridProps.homeBp).toMatchObject({ systolic: 128, end: '2026-10-30' }))
      expect(JSON.parse((global.fetch as unknown as jest.Mock).mock.calls[0][1].body)).toEqual({ name: '示範乙', birthDate: '1960-02-02' })
    } finally {
      mockHospitalLaunch = undefined
    }
  })

  it('without a birth date either, asks by the name alone', async () => {
    mockHospitalLaunch = true
    try {
      mockPatient = { ...cloudPatient, birthDate: undefined }
      global.fetch = answer({ matches: [{ chart: '1000002', readingDays: 5, homeBp: HOME_BP }] })
      render(<VitalsCard />)
      await waitFor(() => expect(mockGridProps.homeBp).toMatchObject({ systolic: 128 }))
      expect(JSON.parse((global.fetch as unknown as jest.Mock).mock.calls[0][1].body)).toEqual({ name: '示範乙' })
    } finally {
      mockHospitalLaunch = undefined
    }
  })

  it('asks nothing for a masked name', async () => {
    mockHospitalLaunch = true
    try {
      mockPatient = { ...cloudPatient, name: [{ text: '示○乙' }] }
      render(<VitalsCard />)
      await new Promise((resolve) => setTimeout(resolve, 50))
      expect(global.fetch).not.toHaveBeenCalled()
    } finally {
      mockHospitalLaunch = undefined
    }
  })

  it('asks nothing without a 病歷號 outside the hospital launch, or for any other account', async () => {
    mockPatient = { ...cloudPatient }
    render(<VitalsCard />)
    mockPatient = hospitalPatient
    mockUser = { email: 'someone@example.com', emailVerified: true }
    render(<VitalsCard />)
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(global.fetch).not.toHaveBeenCalled()
  })

  it('opens the service in a new tab without sending this page as referrer', async () => {
    mockPatient = hospitalPatient
    render(<VitalsCard />)
    const link = await screen.findByRole('link', { name: /居家量測/ })
    expect(link).toHaveAttribute('href', HOSPITAL_LINK)
    expect(link).toHaveAttribute('target', '_blank')
    expect(link).toHaveAttribute('rel', 'noopener noreferrer')
  })

  it('is absent when there is nothing to open', async () => {
    mockPatient = cloudPatient
    render(<VitalsCard />)
    await waitFor(() => expect(screen.queryByRole('link', { name: /居家量測/ })).not.toBeInTheDocument())
  })

  it('is absent for any other account, even with a patient to open', async () => {
    mockPatient = hospitalPatient
    mockUser = { email: 'someone@example.com', emailVerified: true }
    render(<VitalsCard />)
    await new Promise((resolve) => setTimeout(resolve, 50))
    expect(screen.queryByRole('link', { name: /居家量測/ })).not.toBeInTheDocument()
  })
})
