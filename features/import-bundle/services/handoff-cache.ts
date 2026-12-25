import type { PreparedLocalImport } from './sdk-import-converter'

type Slot = { ticket: string; text: string; ready?: PreparedLocalImport }
const files = new WeakMap<File, (file: File) => Slot | undefined>()

/** Every foreground handoff still supplies the full file. Only the allowlisted
 * parent can associate it with a slot and only an exact text match can hit. */
export function preparedHandoff(file: File, convert: () => Promise<PreparedLocalImport>) {
  const slot = files.get(file)?.(file)
  if (!slot) return convert()
  files.delete(file)
  if (slot.ready) {
    try { return Promise.resolve(structuredClone(slot.ready)) } catch { return convert() }
  }
  return convert().then(prepared => {
    // The importer mutates the bundle (e.g. extracts images); never let those
    // mutations reach a later visit. Clone the map and its object keys together.
    try { slot.ready = structuredClone(prepared) } catch { /* caching is optional */ }
    return prepared
  })
}

export function handoffCache() {
  // A queued File must consult the live instance at consumption time.
  let pending = new WeakMap<File, Slot>()
  const take = (file: File) => {
    const slot = pending.get(file)
    pending.delete(file)
    return slot
  }
  let current: Slot | undefined
  let previous: Slot | undefined
  let next: Slot | undefined
  let warming: AbortController | undefined
  const cancel = () => {
    warming?.abort()
    warming = undefined
    next = undefined
  }
  const clear = () => {
    cancel()
    pending = new WeakMap()
    previous = current = undefined
  }
  const eligible = (ticket: unknown, text: string): ticket is string =>
    typeof structuredClone === 'function' && typeof ticket === 'string'
    && ticket.length > 0 && ticket.length <= 100 && text.length <= 8_000_000

  return {
    clear,
    warm(ticket: unknown, text: string, prepare: (file: File, signal: AbortSignal) => Promise<PreparedLocalImport>) {
      cancel()
      if (!current || !eligible(ticket, text)) return
      if ([current, previous].some(slot => slot?.ticket === ticket && slot.text === text)) return
      const slot: Slot = { ticket, text }
      next = slot
      warming = new AbortController()
      void prepare(new File([text], 'assistant-record.json'), warming.signal).then(prepared => {
        if (next === slot) slot.ready = prepared
      }).catch(() => {
        if (next === slot) cancel()
      })
    },
    select(ticket: unknown, text: string, filename?: string) {
      const file = new File([text], filename || 'assistant-record.json', { type: 'application/fhir+json' })
      if (!eligible(ticket, text)) { clear(); return file }
      const match = [next, previous, current].find(slot => slot?.ticket === ticket && slot.text === text)
      cancel()
      if (current?.ticket !== ticket) previous = current
      current = match?.ready ? match : { ticket, text }
      pending.set(file, current)
      files.set(file, take)
      return file
    },
  }
}

