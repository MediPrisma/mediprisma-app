import type { Query, QueryClient } from '@tanstack/react-query'
import { localImportScopeSegment } from '@/src/infrastructure/fhir/services/local-bundle-scope'
import { BUNDLE_CHANGED_EVENT, BUNDLE_CHANGE_SETTLED_EVENT } from '@/src/shared/utils/reset-on-bundle-change'

export const CLINICAL_DATA_QUERY_ROOT = 'clinical-data'

/**
 * Patient and clinical queries represent one immutable Bundle snapshot for the
 * lifetime of this browser tab. Local imports and the bundled demo do not
 * change behind our back; import, clear, and explicit retry already invalidate
 * or refetch these queries deliberately.
 *
 * Keeping both values infinite prevents an idle tab from treating the same
 * Bundle as stale after five minutes or discarding it after ten minutes. If a
 * live SMART source is reintroduced later, its refresh policy should be added
 * as a separate source-specific branch instead of weakening the local snapshot.
 */
export const CLINICAL_SESSION_STALE_TIME = Infinity
export const CLINICAL_SESSION_GC_TIME = Infinity

// Active imports have no time-based expiry. Once replaced, their unique
// import keys can never serve the new chart, even for the same patient ID.
export function releaseRetiredImports(client: QueryClient) {
  const cache = client.getQueryCache()
  const retired = new WeakSet<Query>()
  function release(query: Query) {
    if (query.getObserversCount() === 0 && query.state.fetchStatus === 'idle'
      && query.queryKey[3] !== localImportScopeSegment()) {
      cache.remove(query)
    }
  }
  function sweep() {
    const current = localImportScopeSegment()
    for (const query of cache.findAll({ queryKey: [CLINICAL_DATA_QUERY_ROOT] })) {
      const scope = query.queryKey[3]
      if (typeof scope !== 'string' || !scope.startsWith('import-') || scope === current) continue
      retired.add(query)
      release(query)
    }
  }
  const unsubscribe = cache.subscribe(({ type, query }) => {
    if ((type === 'observerRemoved' || type === 'updated') && retired.has(query)) {
      queueMicrotask(() => release(query))
    }
  })
  window.addEventListener(BUNDLE_CHANGED_EVENT, sweep)
  window.addEventListener(BUNDLE_CHANGE_SETTLED_EVENT, sweep)
  return () => {
    unsubscribe()
    window.removeEventListener(BUNDLE_CHANGED_EVENT, sweep)
    window.removeEventListener(BUNDLE_CHANGE_SETTLED_EVENT, sweep)
  }
}
