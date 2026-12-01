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
const record = (saveId: string, packId: string, savedAt: string) => ({ saveId, savedAt, save: { pack_id: packId, result: { packVersion: '1.0.0' } } })

describe('CdssAutoCarry', () => {
  // A record brought in once is not brought in again in this tab: each case has its own saves.
  it.each([
    ['the older record finishes reading first', 'a', { old: 0, new: 20 }],
    ['the newer record finishes reading first', 'b', { old: 20, new: 0 }],
  ])('brings records in newest first when %s', async (_case, tag: string, delays: { old: number; new: number }) => {
    mockList.mockResolvedValue({ records: [
      { saveId: `af-new-${tag}`, packId: 'af', receivedAt: '2026-11-30T09:00:00Z' },
      { saveId: `hf-old-${tag}`, packId: 'hf', receivedAt: '2026-10-01T09:00:00Z' },
    ] })
    mockRead.mockImplementation((_patient, saveId: string) => new Promise((resolve) => setTimeout(() => resolve(
      saveId.startsWith('af-new') ? record(saveId, 'af', '2026-11-30T09:00:00Z') : record(saveId, 'hf', '2026-10-01T09:00:00Z'),
    ), saveId.startsWith('af-new') ? delays.new : delays.old)))
    const order: string[] = []
    const onCarryForward = jest.fn((packId: string, carried: { saveId: string }, choices: { weight?: boolean }) => {
      order.push(carried.saveId)
      expect(choices.weight).toBe(false)
      return 1
    })
    render(<CdssAutoCarry inputs={[input('hf'), input('af')]} onCarryForward={onCarryForward} autoCarryReady />)
    await waitFor(() => expect(onCarryForward).toHaveBeenCalledTimes(2))
    expect(order).toEqual([`af-new-${tag}`, `hf-old-${tag}`])
  })
})
