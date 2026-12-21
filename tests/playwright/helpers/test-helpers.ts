import fs from 'node:fs';
import path from 'node:path';

import { expect, type Locator, type Page } from '@playwright/test';

import { TEST_USER_EMAIL, TEST_USER_PASSWORD } from '../constants';
import { LoginPage } from './page-objects/LoginPage';

/**
 * Perform login as the default test user and wait for dashboard
 * 
 * @param page - Playwright page object
 * @param email - User email (defaults to TEST_USER_EMAIL)
 * @param password - User password (defaults to TEST_USER_PASSWORD)
 */
export async function loginAsTestUser(
  page: Page,
  email: string = TEST_USER_EMAIL,
  password: string = TEST_USER_PASSWORD,
) {
  const loginPage = new LoginPage(page);
  await loginPage.goto();
  await loginPage.loginAndWaitForDashboard(email, password);
}

/**
 * Perform logout
 * 
 * @param page - Playwright page object
 */
export async function logout(page: Page) {
  // Click user menu - finds the SidebarMenuButton with user info
  // Try multiple strategies as the button doesn't have explicit aria-label
  const userMenu = page.locator('[data-slot="sidebar-menu-button"]').filter({ hasText: /Test User|user/i }).first()
    .or(page.getByRole('button', { name: /User menu|Profile/i }));
  await userMenu.waitFor({ state: 'visible', timeout: 15000 });
  await userMenu.click();
  
  // Click logout
  const logoutButton = page.getByRole('menuitem', { name: /Logout|Sign out/i });
  await logoutButton.click();
  
  // Wait for redirect to login page
  await page.waitForURL('/login', { timeout: 10000 });
}

/**
 * Wait for an accordion to reach the specified expanded state
 * 
 * @param accordionButton - The accordion trigger button
 * @param expanded - Whether accordion should be expanded (true) or collapsed (false)
 */
export async function waitForAccordionState(
  accordionButton: Locator,
  expanded: boolean,
  options?: { timeout: number },
) {
  await expect(accordionButton).toHaveAttribute('aria-expanded', String(expanded), options);
  const triggerId = await accordionButton.getAttribute('id');
  if (!triggerId) return;

  const panel = accordionButton.page().locator(`[role="region"][aria-labelledby~=${JSON.stringify(triggerId)}]`);
  if (!expanded) {
    await expect(panel).toBeHidden(options);
    return;
  }

  await expect(panel).toBeVisible(options);
  // Radix updates aria-expanded before the panel finishes moving its controls.
  await panel.evaluate(async (element) => {
    await Promise.allSettled(element.getAnimations().map((animation) => animation.finished));
  });
}

/**
 * Wait until a closed menu, select or popover has returned focus to its trigger.
 *
 * Radix returns focus in a timer after the closing animation. A dropdown menu
 * focuses its trigger without `preventScroll`, so the page can scroll back to
 * the trigger between the mousedown and mouseup of the next click. A select
 * can take focus from the next text field between Playwright's focus and text
 * insertion steps. Playwright checks the hit target of the first pointer event
 * only and reports both actions as successful although their effect is lost.
 *
 * @param trigger - The button that opened the menu, select or popover
 */
export async function expectFocusReturnedTo(trigger: Locator) {
  await expect(trigger).toHaveAttribute('aria-expanded', 'false');
  await expect(trigger).toBeFocused();
}

/**
 * Wait until the editor sections that load after the editor appears have
 * their final height.
 *
 * The license choices and the controlled vocabularies arrive after the first
 * render. The license loading notice disappears, and the vocabulary section
 * grows by about 110 pixels when its tabs replace the loading notice. Every
 * section below them moves, and the page does not scroll to compensate. A
 * click that starts before the move ends on another element, so its handler
 * does not run. WebKit loads the editor slowest, so its first clicks in the
 * lower sections met the move.
 *
 * @param page - Playwright page showing the editor
 */
export async function expectEditorSectionsLoaded(page: Page) {
  await expect(page.getByRole('status').filter({ hasText: 'Loading license choices' })).toHaveCount(0);
  await expect(page.getByText('Loading vocabularies...', { exact: true })).toHaveCount(0);
}

/**
 * Resolve path to a dataset example file
 * 
 * @param fileName - Name of the dataset example file
 * @returns Absolute path to the file
 */
export function resolveDatasetExample(fileName: string): string {
  // Try to determine the correct path
  const possiblePaths = [
    path.resolve(__dirname, '..', '..', 'pest', 'dataset-examples', fileName),
    path.resolve(process.cwd(), 'tests', 'pest', 'dataset-examples', fileName),
  ];
  
  for (const candidatePath of possiblePaths) {
    if (fs.existsSync(candidatePath)) {
      return candidatePath;
    }
  }
  
  throw new Error(
    `Unable to locate dataset example "${fileName}" in any of the expected locations: ${possiblePaths.join(', ')}`,
  );
}

/**
 * Wait for navigation to complete
 * 
 * @param page - Playwright page object
 * @param urlPattern - URL pattern to wait for (regex or string)
 * @param timeout - Timeout in milliseconds (default: 10000)
 */
export async function waitForNavigation(
  page: Page,
  urlPattern: RegExp | string,
  timeout: number = 10000,
) {
  await page.waitForURL(urlPattern, { timeout });
  
  // Also wait for network idle to ensure page is fully loaded
  await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {
    // Ignore timeout - networkidle is optional
  });
}

/**
 * Wait for a debounced action to complete
 * Useful after typing in search fields, filters, etc.
 * 
 * @param page - Playwright page object
 * @param ms - Milliseconds to wait (default: 500)
 */
export async function waitForDebounce(page: Page, ms: number = 500) {
  await page.waitForTimeout(ms);
}

/**
 * Clear local storage
 * 
 * @param page - Playwright page object
 */
export async function clearLocalStorage(page: Page) {
  await page.evaluate(() => {
    localStorage.clear();
  });
}

/**
 * Clear session storage
 * 
 * @param page - Playwright page object
 */
export async function clearSessionStorage(page: Page) {
  await page.evaluate(() => {
    sessionStorage.clear();
  });
}

/**
 * Take a screenshot with a descriptive name
 * 
 * @param page - Playwright page object
 * @param name - Screenshot name
 */
export async function takeScreenshot(page: Page, name: string) {
  await page.screenshot({
    path: `test-results/${name}-${Date.now()}.png`,
    fullPage: true,
  });
}
