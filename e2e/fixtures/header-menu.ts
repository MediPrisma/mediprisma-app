import type { Page } from '@playwright/test'

/**
 * Picks an option from one of the header menu's submenus (使用身份, 語言).
 * The header's right side is a single menu since #644; the standalone
 * audience and language buttons no longer exist.
 */
export async function chooseFromHeaderMenu(page: Page, submenu: RegExp, option: string) {
  await page.locator('[data-tour="header-more"]').click()
  await page.getByRole('menuitem', { name: submenu }).click()
  await page.getByRole('menuitemradio', { name: option, exact: true }).click()
}
