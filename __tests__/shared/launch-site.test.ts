import { SITES, SITE_CODES, enabledSiteCodeOf, siteCodeOf } from '@/src/shared/constants/sites.constants'
import { launchSiteFromHref, launchSiteFromSearchParams } from '@/src/shared/utils/launch-site'

const at = (search: string) => launchSiteFromHref(`https://mediprisma.tw/app/${search}`)

describe('院區清單', () => {
  test('代碼不重複', () => {
    expect(new Set(SITE_CODES).size).toBe(SITES.length)
  })

  test('本院與兩個分院都已啟用；未知代碼不算', () => {
    expect(SITE_CODES).toEqual(['vghtpe', 'savh', 'ysvh'])
    expect(siteCodeOf('savh')).toBe('savh')
    expect(enabledSiteCodeOf('vghtpe')).toBe('vghtpe')
    expect(enabledSiteCodeOf('savh')).toBe('savh')
    expect(enabledSiteCodeOf('ysvh')).toBe('ysvh')
    expect(siteCodeOf('tvgh')).toBeNull()
    expect(enabledSiteCodeOf('tvgh')).toBeNull()
  })
})

describe('?site= 解析', () => {
  test('本院', () => {
    expect(at('?site=vghtpe')).toBe('vghtpe')
    expect(at('?medcloud2=auto&site=vghtpe&ws=R101')).toBe('vghtpe')
  })

  test('分院', () => {
    expect(at('?site=savh')).toBe('savh')
    expect(at('?medcloud2=auto&site=ysvh')).toBe('ysvh')
  })

  test('未知院區代碼不算院區', () => {
    expect(at('?site=tvgh')).toBeNull()
    expect(at('?site=savh&site=ysvh')).toBeNull()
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
