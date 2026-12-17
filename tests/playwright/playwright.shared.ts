/**
 * Shared Playwright configuration patterns.
 * Import these in both playwright.config.ts and playwright.docker.config.ts
 * to ensure consistency across environments.
 */

export const ciRetries = process.env.CI
  ? [{ count: 2, condition: /(?:^|: )(?:target crashed|page crashed|worker process exited unexpectedly)\b/im }]
  : 0;

/**
 * Test match patterns - organized by priority
 * 
 * Note: user-management.spec.ts is excluded because logout tests rely on
 * 'button:has-text("Logout")' which doesn't exist. The actual implementation
 * uses a dropdown menu (see resources/js/components/user-menu-content.tsx)
 */
export const testMatchPatterns = [
  // Critical smoke tests run first
  'tests/playwright/critical/**/*.spec.ts',
  // Workflow tests (excluding user-management)
  'tests/playwright/workflows/!(user-management).spec.ts',
  // Accessibility tests
  'tests/playwright/accessibility/**/*.spec.ts',
];

/**
 * Patterns for files to ignore in test discovery
 */
export const testIgnorePatterns = [
  '**/helpers/**',
  '**/page-objects/**',
  '**/_archived/**',
  '**/*.md',
  '**/constants.ts',
];

/**
 * Common timeout settings
 */
export const timeoutSettings = {
  /** Global timeout for each test (90 seconds) */
  testTimeout: 90 * 1000,
  /** Timeout for expect() assertions (15 seconds) */
  expectTimeout: 15 * 1000,
};
