import { expect, test } from '../fixtures/test'
import { importBundle } from '../fixtures/import'

// Below 768px the patient's name, age and sex live in the header row (#657).
// Collapsing the header is a wide-layout choice; a header collapsed on a wide
// window must come back once the window narrows, or the patient disappears.
// Synthetic patient throughout.
test('a header collapsed on a wide window shows the patient again once the window narrows', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 900 })
  await importBundle(page)
  await page.getByRole('button', { name: '收合頁首列' }).click()
  await expect(page.locator('header')).toHaveCount(0)

  await page.setViewportSize({ width: 400, height: 844 })
  await expect(page.locator('header')).toBeVisible()
  await expect(page.locator('header').getByText('王小明')).toBeVisible()
})
