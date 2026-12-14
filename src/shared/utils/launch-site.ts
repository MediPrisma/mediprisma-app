// 網址 `?site=` 的單一解析器（#773）。哪一院開啟 MediPrisma 只看這裡。
//
// 規則：剛好一個 `site` 參數，且值是已啟用的院區代碼；其他（沒帶、重複、
// 未知或未啟用的代碼）一律當成沒有院區。每次呼叫都重讀網址，不記住先前
// 路徑上的院區。
import { enabledSiteCodeOf, type SiteCode } from '@/src/shared/constants/sites.constants'

interface SearchParamsLike {
  getAll(name: string): string[]
}

export function launchSiteFromSearchParams(params: SearchParamsLike | null | undefined): SiteCode | null {
  const values = params?.getAll('site') ?? []
  return values.length === 1 ? enabledSiteCodeOf(values[0]) : null
}

export function launchSiteFromHref(href: string | URL): SiteCode | null {
  try {
    return launchSiteFromSearchParams(new URL(href).searchParams)
  } catch {
    return null
  }
}

/** 目前頁面的院區；伺服器端或網址無效時為 null。 */
export function currentLaunchSite(): SiteCode | null {
  if (typeof window === 'undefined') return null
  return launchSiteFromHref(window.location.href)
}
