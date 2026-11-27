// @ts-check

const { test, expect } = require('../fixtures');
const { DASHBOARD_URL } = require('../helpers/auth');

test('user can log in and reach the dashboard', async ({ dashboardPage: page }) => {
  await page.goto(DASHBOARD_URL, { waitUntil: 'commit' });
  await expect(page).toHaveURL(DASHBOARD_URL);
  await expect(page.locator('flutter-view')).toBeVisible();
});
