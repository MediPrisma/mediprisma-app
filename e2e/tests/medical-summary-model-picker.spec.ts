import { test, expect } from '../fixtures/test'
import { importBundle, openFeaturePanel } from '../fixtures/import'
import { chooseFromHeaderMenu } from '../fixtures/header-menu'

test.describe('Medical summary model picker', () => {
  test('remains available in patient mode', async ({ page }) => {
    await importBundle(page)
    await openFeaturePanel(page)

    await chooseFromHeaderMenu(page, /^使用身份/, '民眾')

    const summaryPanel = page.getByRole('tabpanel', { name: '醫療摘要' })
    await expect(summaryPanel.getByRole('heading', { name: '我的健康摘要' })).toBeVisible()
    await expect(summaryPanel.getByTestId('model-picker-trigger')).toBeVisible()
  })
})
