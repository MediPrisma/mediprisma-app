// 院區清單（#773）：程式裡唯一列出院區代碼的地方。
//
// 加一個分院 = 在 SITES 加一筆。型別（SiteCode）、網址 `?site=` 的解析
// （launch-site.ts）與合約的驗證都從這份清單導出；其他檔案不寫院區代碼的
// 字面比對（守衛測試 __tests__/shared/site-registry.guard.test.ts 會擋）。
//
// 不跟著院區泛化的 `vghtpe`：模型與服務端點網址、資料來源標籤
// （`vghtpe-outpatient-supplement` 等）、HIS adapter、病人鍵裡的固定字串。
// 那些是北榮本院的系統名稱，不是「開啟 MediPrisma 的是哪一院」。

export interface SiteDefinition {
  /** 網址 `?site=` 與各服務合約裡的院區代碼。 */
  readonly code: string
  /** 院區全名。 */
  readonly name: string
  /**
   * false：清單上有，但 app 還不認（`?site=` 帶它等同沒帶）。
   * 後端都能收、owner 確認實測連得到之後才改成 true。
   */
  readonly enabled: boolean
  /** 文案裡院內模型的稱呼。分院醫師的「院內」是自己的分院，所以寫「北榮院內 AI」。 */
  readonly intranetAiLabel: string
  /** 連不到院內模型時的說明（只說可能原因，不下結論）。 */
  readonly intranetUnreachableNotice: string
  /** 改用 Gemini 後模型選單上的原因。 */
  readonly intranetOfflineReason: string
}

export const SITES = [
  {
    code: 'vghtpe',
    name: '臺北榮民總醫院',
    enabled: true,
    intranetAiLabel: '院內 AI',
    intranetUnreachableNotice: '無法連線至院內 AI。',
    intranetOfflineReason: '院內 AI 未連線',
  },
  {
    code: 'savh',
    name: '臺北榮民總醫院蘇澳分院',
    enabled: false,
    intranetAiLabel: '北榮院內 AI',
    intranetUnreachableNotice: '無法連線至北榮院內 AI，可能是北榮 VPN 未連線。',
    intranetOfflineReason: '北榮 VPN 未連線',
  },
  {
    code: 'ysvh',
    name: '臺北榮民總醫院員山分院',
    enabled: false,
    intranetAiLabel: '北榮院內 AI',
    intranetUnreachableNotice: '無法連線至北榮院內 AI，可能是北榮 VPN 未連線。',
    intranetOfflineReason: '北榮 VPN 未連線',
  },
] as const satisfies readonly SiteDefinition[]

export type SiteCode = (typeof SITES)[number]['code']

/** 合約與後端可收的全部代碼（含尚未啟用的）：後端先能收，前端最後才送。 */
export const SITE_CODES = SITES.map((site) => site.code) as [SiteCode, ...SiteCode[]]

/** 清單上的代碼（不論是否啟用），其他字串一律 null。 */
export function siteCodeOf(value: unknown): SiteCode | null {
  return SITES.find((site) => site.code === value)?.code ?? null
}

/** app 目前認的院區代碼，未啟用或不在清單一律 null。 */
export function enabledSiteCodeOf(value: unknown): SiteCode | null {
  return SITES.find((site) => site.enabled && site.code === value)?.code ?? null
}

export function siteDefinition(code: SiteCode): SiteDefinition {
  return SITES.find((site) => site.code === code) as SiteDefinition
}
