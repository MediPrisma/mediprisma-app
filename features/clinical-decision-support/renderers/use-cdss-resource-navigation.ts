import { useCallback } from 'react'
import { toast } from 'sonner'
import {
  NAV_CLAIM_TIMEOUT_MS,
  type ResourceNavTarget,
  useResourceNavigationStore,
} from '@/src/application/stores/resource-navigation.store'

/**
 * Opens a record in the left panel, and says so when the panel could not find it: every CDSS page's sources, and the
 * clues 「全部」 lists (#706).
 */
export function useCdssResourceNavigation(isEnglish: boolean): (target: ResourceNavTarget) => void {
  return useCallback((target: ResourceNavTarget) => {
    const store = useResourceNavigationStore.getState()
    store.navigate(target)
    const requestSequence = useResourceNavigationStore.getState().seq
    window.setTimeout(() => {
      const latest = useResourceNavigationStore.getState()
      if (!latest.pending || latest.seq !== requestSequence) return
      latest.consume()
      toast.warning(
        isEnglish
          ? 'The data section opened, but the exact record could not be located.'
          : '已切換至左側資料，但目前無法定位到確切紀錄。',
        { duration: 5000 },
      )
    }, NAV_CLAIM_TIMEOUT_MS)
  }, [isEnglish])
}
