import { doc, getDoc } from 'firebase/firestore'
import { getReportScreenshot } from '@/features/lab-data-report/admin/service'

jest.mock('firebase/firestore', () => ({ doc: jest.fn(), getDoc: jest.fn() }))
jest.mock('@/src/shared/config/firebase.config', () => ({ db: {} }))

const meta = { contentType: 'image/jpeg' as const, parts: 2, bytes: 4 }
const part = (index: number) => ({
  data: () => ({ ...meta, kind: 'screenshot', part: index, data: { toUint8Array: () => new Uint8Array([index, 1]) } }),
})

it('reads the two screenshot documents in order and refuses missing or truncated images', async () => {
  const get = getDoc as jest.Mock
  get.mockResolvedValueOnce(part(0)).mockResolvedValueOnce(part(1))
  const image = await getReportScreenshot('demo', meta)
  expect(doc).toHaveBeenNthCalledWith(2, {}, 'labDataReports', 'demo', 'labDataReportRows', 'screenshot-1')
  const reader = new FileReader()
  const read = new Promise(resolve => { reader.onload = () => resolve(reader.result) })
  reader.readAsDataURL(image)
  expect(await read).toBe('data:image/jpeg;base64,AAEBAQ==')
  get.mockResolvedValueOnce(part(0)).mockResolvedValueOnce({ data: () => undefined })
  await expect(getReportScreenshot('demo', meta)).rejects.toThrow('Incomplete')
  get.mockResolvedValueOnce(part(0)).mockResolvedValueOnce(part(1))
  await expect(getReportScreenshot('demo', { ...meta, bytes: 5 })).rejects.toThrow('Truncated')
})
