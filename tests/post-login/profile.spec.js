// @ts-check

const { test, expect } = require('../fixtures');
const { DASHBOARD_URL } = require('../helpers/auth');

const VIEW = 'flutter-view';
const PROFILE_BUTTON = 'Profile Button';
const MY_PROFILE_ACTION = /my profile/i;
const LOGOUT_ACTION = /^log\s*out$/i;
const MARGIN_CALCULATOR_URL = 'https://www.torusdigital.com/calculators/margin-calculator-app';

async function enableFlutterAccessibility(page) {
  const enableButton = page.getByRole('button', { name: /enable accessibility/i });
  if (await enableButton.count()) {
    await enableButton.evaluate((button) => button.click());
    await expect(enableButton).toBeHidden();
  }
}

async function openProfileMenu(page) {
  await expect(page).toHaveURL(DASHBOARD_URL);
  await expect(page.locator(VIEW)).toBeVisible();
  await enableFlutterAccessibility(page);

  const profileButton = page.getByRole('button', { name: PROFILE_BUTTON, exact: true });
  await expect(profileButton).toBeVisible();
  const textBeforeClick = await page.locator(VIEW).innerText();
  await profileButton.click();

  await expect.poll(() => page.locator(VIEW).innerText()).not.toBe(textBeforeClick);
  return expectMyProfileVisible(page);
}

async function expectMyProfileVisible(page) {
  const action = page.getByRole('button', { name: MY_PROFILE_ACTION }).last();
  await expect(action, 'The Profile menu should expose an accessible My Profile button.').toBeVisible();
  return action;
}

async function expectLogoutVisible(page) {
  const logout = page.getByRole('button', { name: LOGOUT_ACTION }).last();
  await expect(logout, 'Logout should be visible in the Profile menu and must not be clicked.').toBeVisible();
}

async function openMyProfileScreen(page) {
  await page.goto(DASHBOARD_URL, { waitUntil: 'commit' });
  const myProfile = await openProfileMenu(page);
  await myProfile.click({ force: true });
  await expect(page.locator(VIEW)).toBeVisible();
  await enableFlutterAccessibility(page);
  await expect(page.getByRole('button', { name: /^banking$/i }).last()).toBeVisible();
  await expect(page.getByRole('button', { name: /^trading\s*&\s*demat$/i }).last()).toBeVisible();
}

test.describe('Profile section', () => {
  test.afterEach(async ({ dashboardPage: page }) => {
    await page.keyboard.press('Escape').catch(() => {});
  });

  test('profile control opens the menu with My Profile and Logout options', async ({ dashboardPage: page }) => {
    const myProfile = await openProfileMenu(page);

    await expect(page).toHaveURL(DASHBOARD_URL);
    await expect(page.locator(VIEW)).toBeVisible();
    await expect(myProfile).toBeVisible();
    await expectLogoutVisible(page);
  });

  test('profile menu closes with Escape and can be reopened', async ({ dashboardPage: page }) => {
    await openProfileMenu(page);
    const myProfile = await expectMyProfileVisible(page);

    await page.keyboard.press('Escape');
    await expect(myProfile).toBeHidden();

    const profileButton = page.getByRole('button', { name: PROFILE_BUTTON, exact: true });
    await expect(profileButton).toBeVisible();
    await profileButton.click();
    await expectMyProfileVisible(page);
    await expectLogoutVisible(page);
    await expect(page).toHaveURL(DASHBOARD_URL);
  });

  test('My Profile opens the profile details screen', async ({ dashboardPage: page }) => {
    await openMyProfileScreen(page);
    await expect(page).toHaveURL(/^https:\/\/app\.torusdigital\.com\//);
  });

  test('Banking and Trading & Demat tabs switch between their profile views', async ({ dashboardPage: page }) => {
    await openMyProfileScreen(page);
    for (const tabName of [/^banking$/i, /^trading\s*&\s*demat$/i]) {
      const tab = page.getByRole('button', { name: tabName }).last();
      await expect(tab, `Profile tab ${tabName} should be visible.`).toBeVisible();
      const before = await page.locator(VIEW).screenshot();
      await tab.evaluate((element) => element.click());
      await expect.poll(async () => !(await page.locator(VIEW).screenshot()).equals(before)).toBe(true);
    }
  });

  test('Margin Calculator opens from the Profile menu', async ({ dashboardPage: page }) => {
    test.setTimeout(60_000);
    await page.goto(DASHBOARD_URL, { waitUntil: 'commit' });
    await openProfileMenu(page);

    const toolsAndCalculators = page.getByRole('button', {
      name: /tools\s*&\s*calculators.*calculate margin/i,
    }).last();
    await expect(toolsAndCalculators).toBeVisible();
    await toolsAndCalculators.click({ force: true });

    const marginCalculator = page.getByRole('link', { name: /^margin calculator$/i }).last();
    await expect(marginCalculator, 'Tools & Calculators should expose a Margin Calculator link.').toBeVisible();

    const popupPromise = page.context().waitForEvent('page', { timeout: 15_000 }).catch(() => null);
    const navigationPromise = page.waitForURL(MARGIN_CALCULATOR_URL, { timeout: 15_000 })
      .then(() => null)
      .catch(() => null);
    await marginCalculator.click({ force: true });

    const popup = await Promise.race([popupPromise, navigationPromise]);
    const destination = popup || page;
    await expect.poll(() => {
      const url = new URL(destination.url());
      return `${url.origin}${url.pathname}`;
    }, { timeout: 15_000 }).toBe(MARGIN_CALCULATOR_URL);
    await expect(destination.locator('body')).toBeVisible();

    if (popup) {
      await popup.close();
      await page.bringToFront();
    } else {
      await page.goBack({ waitUntil: 'commit' });
      await expect(page).toHaveURL(DASHBOARD_URL);
    }
  });

});
