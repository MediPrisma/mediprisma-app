import { expect, test } from '../fixtures/test'
import { importBundle } from '../fixtures/import'

/**
 * Android's hardware back and iOS' edge swipe both arrive as a session-history
 * pop, which is exactly what `page.goBack()` produces. Before the workspace
 * claimed those entries, either gesture left the app — and since the bundle,
 * the AI output and the chat all live in memory, leaving discarded the whole
 * session. These tests hold that door shut.
 *
 * The hook's own mechanics are unit-tested; what matters here is the wiring:
 * that the phone layers actually register, and that a pop lands the reader
 * back in the clinical browser rather than on the welcome screen.
 */
test.describe('phone back gesture', () => {
  test.use({ viewport: { width: 390, height: 800 } })

  // At this width the 臨床摘要／功能 switch sits right under the top-center
  // toast. The synthetic bundle is small enough to raise the 「資料量少，已自動
  // 帶入全部資料」 notice, which appears a moment after import settles; a pointer
  // resting on it pauses sonner's timer, so a click that lands while it is up
  // waits on it until the test times out. Close it the way a user would,
  // whenever it is in the way — it may not have rendered yet when a test
  // starts clicking, so a one-off dismissal up front would race it.
  test.beforeEach(async ({ page }) => {
    const toast = page.locator('[data-sonner-toast]')
    await page.addLocatorHandler(toast.first(), async () => {
      await toast.locator('[data-close-button]')
        .evaluateAll(buttons => buttons.forEach(button => (button as HTMLButtonElement).click()))
    })
  })

  test('closes an open detail instead of leaving the app', async ({ page }) => {
    await importBundle(page)
    await page.getByRole('tab').filter({ hasText: '報告' }).first().click()
    // 直式 is now the default cumulative layout. Categories are sections in
    // one report rather than sub-tabs, so jump to and scope the action to 生化.
    await page.locator('[data-cumulative-jump-chip="chem"]').click()

    await page
      .locator('[data-cumulative-section="chem"]')
      .getByRole('button', { name: /^查看 .+ 趨勢$/ })
      .first()
      .click()
    await expect(page.getByRole('button', { name: '功能', exact: true })).toHaveAttribute('aria-pressed', 'true')
    const detailPanel = page.getByRole('region', { name: '功能', exact: true })
    await expect(detailPanel.getByTestId('cumulative-trend-detail')).toBeVisible()

    await page.goBack()

    // Back into the clinical browser, on the cumulative report section the
    // trend was opened from.
    await expect(page.getByRole('button', { name: '臨床摘要' }))
      .toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByRole('tab').filter({ hasText: '報告' }).first())
      .toHaveAttribute('data-state', 'active')
    await expect(page.getByRole('tab', { name: '累積報告', exact: true }))
      .toHaveAttribute('data-state', 'active')
    await expect(detailPanel.getByTestId('cumulative-trend-detail')).toBeHidden()
    // Still the same session: the imported patient was not thrown away.
    await expect(page.getByText('王小明').first()).toBeAttached()
  })

  test('returns from the 功能 panel to 臨床摘要', async ({ page }) => {
    await importBundle(page)
    await page.getByRole('button', { name: '功能', exact: true }).click()
    await expect(page.getByRole('button', { name: '功能', exact: true })).toHaveAttribute('aria-pressed', 'true')

    await page.goBack()

    await expect(page.getByRole('button', { name: '臨床摘要' }))
      .toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByText('王小明').first()).toBeAttached()
  })

  test('does not pile up dead entries across repeated open/close cycles', async ({ page }) => {
    await importBundle(page)
    const features = page.getByRole('button', { name: '功能', exact: true })
    const clinical = page.getByRole('button', { name: '臨床摘要' })

    // Three round trips driven by the in-app switcher, which must rewind the
    // entry it pushed. If it did not, the back below would walk through stale
    // entries instead of reaching the pre-switch state in one step.
    for (let cycle = 0; cycle < 3; cycle += 1) {
      await features.click()
      await expect(features).toHaveAttribute('aria-pressed', 'true')
      await clinical.click()
      await expect(clinical).toHaveAttribute('aria-pressed', 'true')
    }

    await features.click()
    await expect(features).toHaveAttribute('aria-pressed', 'true')
    await page.goBack()
    await expect(clinical).toHaveAttribute('aria-pressed', 'true')
    await expect(page.getByText('王小明').first()).toBeAttached()
  })
})
