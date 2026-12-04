// @ts-check

const { test, expect } = require('../fixtures');
const { DASHBOARD_URL, openDashboard } = require('../helpers/auth');

test('user can log in and reach the dashboard', async ({ dashboardPage: page }) => {
  await openDashboard(page);
  await expect(page).toHaveURL(DASHBOARD_URL);
});
