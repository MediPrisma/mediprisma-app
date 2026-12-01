/**
 * 「全部」 brings in every page's newest saved record (#695). The carry only fills what is empty,
 * so the records are read first and brought in newest first: the newest NYHA grade (or any field
 * the pages share) wins, whichever record finishes reading first (#696 review).
 */
import { render, waitFor } from '@testing-library/react'
import { CdssAutoCarry } from '@/features/clinical-decision-support/renderers/CdssStorageActions'

const mockList = jest.fn()
const mockRead = jest.fn()
jest.mock('@/features/clinical-decision-support/telemetry/cdss-history', () => ({
  ...jest.requireActual('@/features/clinical-decision-support/telemetry/cdss-history'),
  listCdssHistory: (...args: unknown[]) => mockList(...args),
  readCdssHistory: (...args: unknown[]) => mockRead(...args),
}))
jest.mock('@/features/clinical-decision-support/telemetry/cdss-gateway', () => ({
  ...jest.requireActual('@/features/clinical-decision-support/telemetry/cdss-gateway'),
  cdssGatewayStatus: () => ({ enabled: true, pending_events: 0, saving: false }),
}))
jest.mock('@/src/application/providers/auth.provider', () => ({ useAuth: () => ({ user: { uid: 'doctor' } }) }))

const patient = { id: 'p1', name: [{ text: '合成 甲' }], birthDate: '1950-01-01' }
const input = (packId: string) => ({ patient, packId, result: { packId, packVersion: '1.0.0' } }) as never
const record = (saveId: string, packId: string, savedAt: string, packVersion = '1.0.0') => ({ saveId, savedAt, save: { pack_id: packId, result: { packVersion } } })

// A record brought in once is not brought in again in this tab: each case has its own saves.
function carry(tag: string, pages: string[], versions: Record<string, string> = {}) {
  const read: string[] = []
  mockRead.mockImplementation(async (_patient: unknown, saveId: string) => {
    read.push(saveId)
    const [packId, age] = saveId.split('-')
    return record(saveId, packId, age === 'new' ? '2026-11-30T09:00:00Z' : '2026-10-01T09:00:00Z', versions[saveId])
  })
  const order: string[] = []
  const onCarryForward = jest.fn((packId: string, carried: { saveId: string }, choices: { weight?: boolean }) => {
    order.push(carried.saveId)
    expect(choices.weight).toBe(false)
    return 1
  })
  render(<CdssAutoCarry inputs={pages.map(input)} onCarryForward={onCarryForward} autoCarryReady />)
  return { read, order, onCarryForward, tag }
}

describe('CdssAutoCarry', () => {
  it.each([
    ['the older record is read first', 'a', ['hf', 'af']],
    ['the newer record is read first', 'b', ['af', 'hf']],
  ])('brings records in newest first when %s', async (_case, tag: string, pages: string[]) => {
    mockList.mockResolvedValue({ records: [
      { saveId: `af-new-${tag}`, packId: 'af', receivedAt: '2026-11-30T09:00:00Z' },
      { saveId: `hf-old-${tag}`, packId: 'hf', receivedAt: '2026-10-01T09:00:00Z' },
    ] })
    const { read, order, onCarryForward } = carry(tag, pages)
    await waitFor(() => expect(onCarryForward).toHaveBeenCalledTimes(2))
    expect(read).toEqual(pages.map((page) => (page === 'af' ? `af-new-${tag}` : `hf-old-${tag}`)))
    expect(order).toEqual([`af-new-${tag}`, `hf-old-${tag}`])
  })

  it('passes over a newer record of another rules version for the page’s newest compatible one', async () => {
    mockList.mockResolvedValue({ records: [
      { saveId: 'hf-new-c', packId: 'hf', receivedAt: '2026-11-30T09:00:00Z' },
      { saveId: 'hf-old-c', packId: 'hf', receivedAt: '2026-10-01T09:00:00Z' },
    ] })
    const { order, onCarryForward } = carry('c', ['hf'], { 'hf-new-c': '0.9.0' })
    await waitFor(() => expect(onCarryForward).toHaveBeenCalledTimes(1))
    expect(order).toEqual(['hf-old-c'])
  })
})
