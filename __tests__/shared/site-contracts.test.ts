import { collectorSiteSchema, hospitalCaptureEventSchema, summaryRatingEventSchema } from '@/src/shared/contracts/collector-event'
import { cdssGatewaySaveSchema } from '@/src/shared/contracts/cdss-gateway-event'

// #773：合約先收清單上全部院區（含尚未啟用的分院），未知代碼一律拒絕。
describe.each([
  ['Collector', collectorSiteSchema],
  ['hospital capture', hospitalCaptureEventSchema.shape.site],
  ['summary rating', summaryRatingEventSchema.shape.site],
  ['CDSS save', cdssGatewaySaveSchema.shape.site],
])('%s 合約的 site', (_name, schema) => {
  test.each(['vghtpe', 'savh', 'ysvh'])('收 %s', (site) => {
    expect(schema.safeParse(site).success).toBe(true)
  })
  test.each(['tvgh', 'VGHTPE', '', null, undefined])('拒絕 %p', (site) => {
    expect(schema.safeParse(site).success).toBe(false)
  })
})
