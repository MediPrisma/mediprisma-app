import { test, expect } from '../fixtures/test'
import { importBundle } from '../fixtures/import'

// A 4:3 display used to fold the 功能 panel to a rail so 總覽 could have the
// whole width, which put the AI summary one click away for every patient.
test('a 4:3 display opens both panels, and the split the reader sets survives a reload', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 })
  await importBundle(page)

  const summaryTab = page.getByRole('tab', { name: '醫療摘要', exact: true }).first()
  const rail = page.locator('[data-slot="clinical-workspace-rail"]')
  const clinical = page.locator('[data-tour="left-panel"]')
  await expect(summaryTab).toBeVisible()
  await expect(rail).toHaveCount(0)
  const evenWidth = (await clinical.boundingBox())!.width
  expect(evenWidth).toBeGreaterThan(1024 * 0.4)
  expect(evenWidth).toBeLessThan(1024 * 0.55)

  // Drag the divider left; the next load starts from there.
  const divider = page.locator('[data-slot="clinical-workspace-divider"]')
  const box = (await divider.boundingBox())!
  await page.mouse.move(box.x + box.width / 2, box.y + 40)
  await page.mouse.down()
  await page.mouse.move(1024 * 0.36, box.y + 40, { steps: 8 })
  await page.mouse.up()
  const draggedWidth = (await clinical.boundingBox())!.width
  expect(draggedWidth).toBeLessThan(evenWidth - 80)

  await page.reload()
  await expect(summaryTab).toBeVisible()
  await expect.poll(async () => (await clinical.boundingBox())!.width).toBeCloseTo(draggedWidth, -1)
})

// Folding the 功能 panel away is the reader's choice, so the next page load
// starts folded as well.
test('a panel the reader folded stays folded on the next load', async ({ page }) => {
  await page.setViewportSize({ width: 1024, height: 768 })
  await importBundle(page)

  const rail = page.locator('[data-slot="clinical-workspace-rail"]')
  await page.getByRole('button', { name: '收合功能面板', exact: true }).click()
  await expect(rail).toHaveCount(1)

  await page.reload()
  await expect(rail).toHaveCount(1)
})
