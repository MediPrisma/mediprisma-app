export const contentDigest = (value: unknown): string => {
  // Stream fields directly into the digest so large inline attachments never
  // need a second, canonical JSON string in memory. Equality checks handle collisions.
  let a = 0x811c9dc5
  let b = 0x9e3779b9
  const feed = (text: string) => {
    for (let i = 0; i < text.length; i++) {
      const code = text.charCodeAt(i)
      a = Math.imul(a ^ code, 0x01000193) >>> 0
      b = Math.imul(b ^ (code + i), 0x85ebca6b) >>> 0
    }
  }
  const visit = (item: unknown): void => {
    if (item === null) { feed('null;'); return }
    if (typeof item === 'string') { feed(`s${item.length}:`); feed(item); return }
    if (typeof item !== 'object') { feed(`${typeof item}:${String(item)};`); return }
    if (Array.isArray(item)) {
      feed('[')
      for (const child of item) visit(child)
      feed(']')
      return
    }
    const record = item as Record<string, unknown>
    feed('{')
    for (const key of Object.keys(record).sort()) { visit(key); visit(record[key]) }
    feed('}')
  }
  visit(value)
  return `${a.toString(16).padStart(8, '0')}${b.toString(16).padStart(8, '0')}`
}

// Map keys share identity with their entries when the worker posts the pair
// in one structured clone. No string/id lookup or cross-import cache.
export function prepareSourceDigests(bundle: Record<string, unknown>): Map<object, string> | undefined {
  if (!Array.isArray(bundle.entry) || bundle.entry.length < 100) return undefined
  const digests = new Map<object, string>()
  for (const entry of bundle.entry) {
    const resource = entry?.resource
    if (typeof resource?.resourceType === 'string') digests.set(resource, contentDigest(resource))
  }
  return digests
}
