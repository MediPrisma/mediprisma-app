import { handoffCache, preparedHandoff } from '@/features/import-bundle/services/handoff-cache'
import { serialize, deserialize } from 'node:v8'

const convert = async (n = 1) => ({ bundle: { n }, originalFhir: {} as Blob })
const original = globalThis.structuredClone
beforeAll(() => { globalThis.structuredClone = value => deserialize(serialize(value)) })
afterAll(() => { globalThis.structuredClone = original })

it('never reuses modified or stale versions and clears the cache', async () => {
  const cache = handoffCache()
  const read = jest.fn(() => convert())
  const load = (ticket: string, text: string) => preparedHandoff(cache.select(ticket, text), read)
  const first = await load('a', 'first')
  first.bundle.n = 99
  cache.warm('b', 'second', () => convert(2))
  await Promise.resolve()
  expect((await load('b', 'second')).bundle.n).toBe(2)
  expect((await load('a', 'first')).bundle.n).toBe(1)
  expect(read).toHaveBeenCalledTimes(1)
  await load('a', 'changed')
  await load('a2', 'changed')
  cache.clear()
  await load('a2', 'changed')
  expect(read).toHaveBeenCalledTimes(4)
})

it('foreground work cancels a stale prediction and does not wait for it', async () => {
  const cache = handoffCache()
  cache.select('a', 'first')
  let signal!: AbortSignal
  cache.warm('b', 'second', (_, abort) => {
    signal = abort
    return new Promise(() => {})
  })
  const v = await preparedHandoff(cache.select('c', 'third'), () => convert(3))
  expect(signal.aborted).toBe(true)
  expect(v.bundle.n).toBe(3)
})

