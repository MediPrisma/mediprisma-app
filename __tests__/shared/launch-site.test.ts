import { SITES, SITE_CODES, enabledSiteCodeOf, siteCodeOf } from '@/src/shared/constants/sites.constants'
import { launchSiteFromHref, launchSiteFromSearchParams } from '@/src/shared/utils/launch-site'

const at = (search: string) => launchSiteFromHref(`https://mediprisma.tw/app/${search}`)

describe('院區清單', () => {
  test('代碼不重複', () => {
    expect(new Set(SITE_CODES).size).toBe(SITES.length)
  })

  test('合約可收清單上全部代碼；app 只認已啟用的', () => {
    expect(SITE_CODES).toEqual(['vghtpe', 'savh', 'ysvh'])
    expect(siteCodeOf('savh')).toBe('savh')
    expect(enabledSiteCodeOf('vghtpe')).toBe('vghtpe')
    expect(enabledSiteCodeOf('savh')).toBeNull()
    expect(siteCodeOf('tvgh')).toBeNull()
  })
})

describe('?site= 解析', () => {
  test('本院', () => {
    expect(at('?site=vghtpe')).toBe('vghtpe')
    expect(at('?medcloud2=auto&site=vghtpe&ws=R101')).toBe('vghtpe')
  })

  test('分院尚未啟用，等同沒帶', () => {
    expect(at('?site=savh')).toBeNull()
    expect(at('?site=ysvh')).toBeNull()
  })

  test('沒帶、重複、未知、大小寫不同都不算院區', () => {
    expect(at('')).toBeNull()
    expect(at('?site=vghtpe&site=vghtpe')).toBeNull()
    expect(at('?site=VGHTPE')).toBeNull()
    expect(at('?site=')).toBeNull()
    expect(launchSiteFromSearchParams(null)).toBeNull()
    expect(launchSiteFromHref('not a url')).toBeNull()
  })
})
