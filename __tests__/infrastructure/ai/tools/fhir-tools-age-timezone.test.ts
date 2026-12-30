/**
 * @jest-environment node
 *
 * queryPatientInfo age uses the same FHIR date-only calendar as the chart.
 * Run under TZ=Asia/Taipei, UTC, America/Los_Angeles, and Pacific/Kiritimati.
 */
import { createFhirTools } from '@/src/infrastructure/ai/tools/fhir-tools'
import { sampleCollection, samplePatient } from './fixtures'

function pinLocalNoon(year: number, monthIndex: number, day: number) {
  jest.useFakeTimers()
  jest.setSystemTime(new Date(year, monthIndex, day, 12, 0, 0))
}

async function ageFor(birthDate: string): Promise<number | null> {
  const tools = createFhirTools(() => ({
    patient: { ...samplePatient, birthDate },
    collection: sampleCollection,
  }))
  const result = await (tools.queryPatientInfo as any).execute({})
  return result.data.age
}

describe('queryPatientInfo age from FHIR date-only birthDate', () => {
  afterEach(() => {
    jest.useRealTimers()
  })

  describe('pinned to 2026-01-01 local noon', () => {
    beforeEach(() => {
      pinLocalNoon(2026, 0, 1)
    })

    it('counts the birthday today', async () => {
      expect(await ageFor('1990-01-01')).toBe(36)
    })

    it('does not count a birthday tomorrow', async () => {
      expect(await ageFor('1990-01-02')).toBe(35)
    })

    it('counts a birthday yesterday', async () => {
      expect(await ageFor('1989-12-31')).toBe(36)
    })
  })

  describe('pinned to 2026-06-15 local noon', () => {
    beforeEach(() => {
      pinLocalNoon(2026, 5, 15)
    })

    it('counts the birthday today', async () => {
      expect(await ageFor('1996-06-15')).toBe(30)
    })

    it('does not count a birthday tomorrow', async () => {
      expect(await ageFor('1996-06-16')).toBe(29)
    })

    it('counts a birthday yesterday', async () => {
      expect(await ageFor('1996-06-14')).toBe(30)
    })
  })

  describe('pinned to 2026-12-31 local noon', () => {
    beforeEach(() => {
      pinLocalNoon(2026, 11, 31)
    })

    it('counts a birthday on a day Pacific/Kiritimati skipped in 1994', async () => {
      expect(await ageFor('1994-12-31')).toBe(32)
    })

    it('keeps a year-0099 birthday in year 0099', async () => {
      expect(await ageFor('0099-06-15')).toBe(1927)
    })
  })
})
