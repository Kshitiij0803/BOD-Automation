// @ts-check

const { test: base, expect } = require('@playwright/test');
const { DASHBOARD_URL, closeExperiencePopup, loginToDashboard, verifyMpinIfPrompted } = require('./helpers/auth');

const test = base.extend({
  authenticatedDashboardPage: [
    async ({ browser }, use) => {
      // The IPO tests mock API responses with page.route; block the site's
      // service worker so those requests remain visible to Playwright routing.
      const context = await browser.newContext({ serviceWorkers: 'block' });
      const page = await context.newPage();

      try {
        await loginToDashboard(page);
        await use(page);
      } finally {
        await context.close();
      }
    },
    { scope: 'worker', timeout: 90_000 },
  ],
  dashboardPage: async ({ authenticatedDashboardPage: page }, use) => {
    await page.goto(DASHBOARD_URL, { waitUntil: 'commit' });
    await expect(page).toHaveURL(/\/(?:dashboard|mpin)(?:[/?#]|$)/, { timeout: 30_000 });
    await expect(page.locator('flutter-view')).toBeVisible({ timeout: 20_000 });
    await verifyMpinIfPrompted(page, '8888');
    await expect(page).toHaveURL(DASHBOARD_URL, { timeout: 30_000 });
    await closeExperiencePopup(page);
    await use(page);
  },
});

module.exports = { test, expect };
