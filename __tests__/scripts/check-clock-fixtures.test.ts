import { mkdtempSync, mkdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

describe('clock-fixture guard', () => {
  it('flags a suite that uses fixed dates and a bounded window on the real clock', async () => {
    const { findClockFixtureViolations, assertNoClockFixtureViolations } = await import('../../scripts/check-clock-fixtures.mjs')
    const root = mkdtempSync(join(tmpdir(), 'clock-fixtures-'))
    mkdirSync(join(root, '__tests__'), { recursive: true })
    writeFileSync(join(root, '__tests__', 'unsafe.test.ts'), `
      const result = scopeClinicalDataForAi(input, selection, { labReportTimeRange: '3m' }, [])
      expect(result.observations[0].effectiveDateTime).toBe('2026-10-01')
    `)
    expect(findClockFixtureViolations(root).some((hit) => hit.includes('unsafe.test.ts'))).toBe(true)
    expect(() => assertNoClockFixtureViolations(root)).toThrow(/real clock/)
  })

  it('flags calculateAge birthday-tomorrow cases built from the real clock', async () => {
    const { findClockFixtureViolations } = await import('../../scripts/check-clock-fixtures.mjs')
    const root = mkdtempSync(join(tmpdir(), 'clock-age-'))
    mkdirSync(join(root, '__tests__'), { recursive: true })
    writeFileSync(join(root, '__tests__', 'age.test.ts'), `
      it('birthday tomorrow', () => {
        const today = new Date()
        const tomorrow = new Date(today)
        tomorrow.setDate(today.getDate() + 1)
        const birthYear = today.getFullYear() - 30
        expect(calculateAge(birthYear + '-01-01')).toBe('29')
      })
    `)
    expect(findClockFixtureViolations(root).some((hit) => hit.includes('age.test.ts'))).toBe(true)
  })

  it('accepts a pinned clock or an injected now', async () => {
    const { findClockFixtureViolations } = await import('../../scripts/check-clock-fixtures.mjs')
    const root = mkdtempSync(join(tmpdir(), 'clock-fixtures-ok-'))
    mkdirSync(join(root, '__tests__'), { recursive: true })
    writeFileSync(join(root, '__tests__', 'pinned.test.ts'), `
      beforeAll(() => { jest.useFakeTimers(); jest.setSystemTime(new Date('2026-10-02')) })
      scopeClinicalDataForAi(input, selection, { labReportTimeRange: '3m' }, [])
    `)
    writeFileSync(join(root, '__tests__', 'injected.test.ts'), `
      scopeClinicalDataForAi(input, selection, { labReportTimeRange: '3m' }, [], Date.parse('2026-10-02'))
      expect('2026-10-01').toBeTruthy()
    `)
    writeFileSync(join(root, '__tests__', 'age-injected.test.ts'), `
      expect(calculateAge('1997-01-01', new Date('2026-12-31T12:00:00'))).toBe('29')
    `)
    expect(findClockFixtureViolations(root)).toEqual([])
  })

  it('passes on the current unit suite', async () => {
    const { findClockFixtureViolations } = await import('../../scripts/check-clock-fixtures.mjs')
    expect(findClockFixtureViolations(process.cwd())).toEqual([])
  })
})
