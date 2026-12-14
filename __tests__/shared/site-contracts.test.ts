import { collectorSiteSchema, hospitalCaptureEventSchema, summaryRatingEventSchema } from '@/src/shared/contracts/collector-event'
import { cdssGatewaySaveSchema } from '@/src/shared/contracts/cdss-gateway-event'
import { launchSiteFromHref } from '@/src/shared/utils/launch-site'

// #773：合約只檢查院區代碼的格式，院區清單只在 app；未知但格式正確的代碼由 app 送出前擋（launch-site 測試）。
describe.each([
  ['Collector', collectorSiteSchema],
  ['hospital capture', hospitalCaptureEventSchema.shape.site],
  ['summary rating', summaryRatingEventSchema.shape.site],
  ['CDSS save', cdssGatewaySaveSchema.shape.site],
])('%s 合約的 site', (_name, schema) => {
  test.each(['vghtpe', 'savh', 'ysvh', 'kmvh', 'site-2'])('收 %s', (site) => {
    expect(schema.safeParse(site).success).toBe(true)
  })
  test.each(['VGHTPE', '', 'a', '2vgh', 'vgh_tpe', 'vgh tpe', 'a'.repeat(33), null, undefined, 1])('拒絕 %p', (site) => {
    expect(schema.safeParse(site).success).toBe(false)
  })
})

test('格式正確但不在院區清單的代碼，app 不會當成院區送出', () => {
  // 合約收 kmvh，但 app 的院區來自 launch-site，只認清單上已啟用的院區。
  expect(collectorSiteSchema.safeParse('kmvh').success).toBe(true)
  expect(launchSiteFromHref('https://mediprisma.tw/app/?site=kmvh')).toBeNull()
})
