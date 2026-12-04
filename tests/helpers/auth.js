// @ts-check

const { ENVIRONMENT_URLS } = require('./environments');
const { gotoWithNetworkRetry } = require('./navigation');
const { expect } = require('@playwright/test');
const { getTimeoutMultiplier, scaleTimeout } = require('./retry-timeouts');
const { FlutterAppPage, VIEW } = require('../pages/flutter-app');

const DASHBOARD_URL = 'https://app.torusdigital.com/dashboard';
const PRODUCTION_LOGIN_URL = new URL('/login', ENVIRONMENT_URLS.PRODUCTION).href;

function isDashboardRoute(page) {
  return new URL(page.url()).pathname === '/dashboard';
}

async function closeExperiencePopup(page) {
  const popup = page
    .locator('[role="dialog"], [aria-modal="true"]')
    .filter({ hasText: /experienc/i })
    .first();
  const closePopupButtons = page.getByRole('button', { name: /^close popup$/i });
  const visibleClosePopupButton = closePopupButtons.filter({ visible: true }).first();
  const closeButtons = page.getByRole('button', { name: /close|dismiss|×|✕/i }).filter({ visible: true });

  // The welcome overlay can be re-created while Flutter restores an existing
  // session. Close every visible instance instead of trusting the first
  // semantic button, which may be a hidden duplicate.
  for (let attempt = 0; attempt < 3; attempt += 1) {
    const popupReady = await expect.poll(async () =>
      (await popup.isVisible().catch(() => false)) ||
      (await visibleClosePopupButton.isVisible().catch(() => false)), {
      message: 'Wait briefly for the optional experience popup controls to render.',
      timeout: scaleTimeout(1_500),
      intervals: [100, 250, 500],
    }).toBe(true).then(() => true).catch(() => false);
    if (!popupReady) return;

    const button = await visibleClosePopupButton.isVisible().catch(() => false)
      ? visibleClosePopupButton
      : closeButtons.first();
    if (!(await button.isVisible().catch(() => false))) {
      const closeIcon = popup.locator(
        'button[aria-label*="close" i], [role="button"][aria-label*="close" i], ' +
          'button[title*="close" i], button[class*="close" i], ' +
          'button:has-text("×"), button:has-text("✕")',
      ).filter({ visible: true }).first();
      if (!(await closeIcon.isVisible().catch(() => false))) {
        throw new Error('The experience popup is visible, but its close control was not found.');
      }
      await closeIcon.evaluate((element) => element.click());
    } else {
      // Flutter sometimes leaves a canvas overlay over its semantic button.
      await button.evaluate((element) => element.click());
    }

    await expect.poll(async () =>
      !(await popup.isVisible().catch(() => false)) &&
      !(await visibleClosePopupButton.isVisible().catch(() => false)), {
      message: 'Dismissed experience popups should leave no visible close control.',
      timeout: scaleTimeout(1_500),
      intervals: [100, 250, 500],
    }).toBe(true).catch(() => {});
  }

  if (await popup.isVisible().catch(() => false) ||
      await visibleClosePopupButton.isVisible().catch(() => false)) {
    throw new Error('The experience popup remained visible after three dismiss attempts.');
  }
}

async function dismissVisibleExperiencePopup(page) {
  const popup = page
    .locator('[role="dialog"], [aria-modal="true"]')
    .filter({ hasText: /experienc/i })
    .first();
  const closePopupButton = page.getByRole('button', { name: /^close popup$/i }).filter({ visible: true }).first();
  if (await popup.isVisible().catch(() => false) ||
      await closePopupButton.isVisible().catch(() => false)) {
    await closeExperiencePopup(page);
  }
}

async function closeDashboardModalIfOpen(page) {
  const closeDialog = page.getByRole('button', { name: /^close dialog$/i }).filter({ visible: true }).first();
  if (!(await closeDialog.isVisible().catch(() => false))) return;

  await closeDialog.click({ force: true, timeout: scaleTimeout(2_000) }).catch(() => {});
  await page.keyboard.press('Escape').catch(() => {});
  const closed = await expect.poll(
    () => closeDialog.isVisible().catch(() => false),
    { message: 'The open dashboard dialog should close before page navigation.', timeout: scaleTimeout(1_500) },
  ).toBe(false).then(() => true).catch(() => false);

  if (!closed) {
    // Some Flutter profile screens keep the dialog semantics mounted after the
    // close action. Reload only in this modal state to restore the dashboard.
    await page.goto(DASHBOARD_URL, { waitUntil: 'commit', timeout: scaleTimeout(15_000) });
    await expect(page).toHaveURL(DASHBOARD_URL, { timeout: scaleTimeout(15_000) });
    await new FlutterAppPage(page).waitUntilReady({ canvas: false, timeout: scaleTimeout(15_000) });
  }
}

async function enterSingleMpin(page, singleInput, mpin) {
  await dismissVisibleExperiencePopup(page);

  for (let attempt = 0; attempt < 3; attempt += 1) {
    let currentValue = '';
    try {
      await dismissVisibleExperiencePopup(page);
      await expect(singleInput).toBeVisible({ timeout: scaleTimeout(5_000) });
      await expect(singleInput).toBeEnabled({ timeout: scaleTimeout(15_000) });

      // Prefer direct entry, then use keyboard events for Flutter's controlled
      // field. Recheck the welcome overlay between actions because it can
      // appear after the MPIN form first renders.
      await singleInput.fill(mpin, { timeout: scaleTimeout(2_000) }).catch(() => {});
      if (isDashboardRoute(page)) return;
      await expect.poll(async () => {
        currentValue = await singleInput.inputValue().catch(() => '');
        return currentValue;
      }, {
        message: 'The MPIN field should retain digits entered directly.',
        timeout: scaleTimeout(750),
        intervals: [100, 250],
      }).toBe(mpin).catch(() => {});

      if (isDashboardRoute(page)) return;
      if (currentValue === mpin) return;

      await dismissVisibleExperiencePopup(page);
      if (!(await singleInput.isVisible().catch(() => false))) continue;
      await singleInput.click({ timeout: scaleTimeout(2_000) });
      await singleInput.press('ControlOrMeta+A', { timeout: scaleTimeout(2_000) });
      await singleInput.pressSequentially(mpin, { delay: 100, timeout: scaleTimeout(3_000) });
      if (isDashboardRoute(page)) return;
      await expect.poll(async () => {
        currentValue = await singleInput.inputValue().catch(() => '');
        return currentValue;
      }, {
        message: 'The MPIN field should retain all digits entered by keyboard.',
        timeout: scaleTimeout(1_500),
        intervals: [100, 250, 500],
      }).toBe(mpin).catch(() => {});

      if (isDashboardRoute(page)) return;
      if (currentValue === mpin) return;
    } catch (error) {
      await dismissVisibleExperiencePopup(page);
      if (attempt === 2) throw error;
    }
  }

  throw new Error('The MPIN field did not retain all digits after three keyboard entry attempts.');
}

async function verifyMpinIfPrompted(page, mpin) {
  const flutterApp = new FlutterAppPage(page);
  const mpinRoute = /\/mpin(?:[/?#]|$)/.test(page.url());
  if (mpinRoute) {
    // Enable Flutter semantics before looking for the welcome dialog; its
    // close control is not exposed until accessibility is enabled.
    console.log('[auth] MPIN route: waiting for Flutter');
    await flutterApp.waitUntilReady({ canvas: false, timeout: scaleTimeout(30_000) });
    console.log('[auth] MPIN route: dismissing any welcome dialog');
    await closeExperiencePopup(page);
    console.log('[auth] MPIN route: Flutter ready; enabling accessibility');
    await flutterApp.enableAccessibility();
    const mpinHeading = page.getByRole('heading', { name: 'Enter MPIN', exact: true });
    await mpinHeading.waitFor({ state: 'visible', timeout: scaleTimeout(10_000) }).catch(() => {});
    console.log(`[auth] MPIN route: heading visible=${await mpinHeading.isVisible().catch(() => false)}`);
    if (await mpinHeading.isVisible().catch(() => false)) {
      const digits = page.getByRole('textbox', { name: 'Enter MPIN digit' });
      console.log(`[auth] MPIN route: digit fields=${await digits.count()}`);
      if (await digits.count() === 4) {
        await expect(digits.first()).toBeEnabled({ timeout: scaleTimeout(15_000) });
        // Flutter's four semantic textboxes auto-advance. Enter the PIN as one
        // keyboard sequence so each key reaches the controlled input handler.
        await digits.first().click();
        await digits.first().pressSequentially(mpin, { delay: 100 });
        if (isDashboardRoute(page)) return;
      } else {
        const singleInput = page.getByRole('textbox').last();
        await enterSingleMpin(page, singleInput, mpin);
        if (isDashboardRoute(page)) return;
      }
      console.log('[auth] MPIN route: digits entered; checking verify button');
      const verifyButton = page.getByRole('button', { name: /verify mpin/i });
      await expect(verifyButton).toBeEnabled({ timeout: scaleTimeout(5_000) });
      await verifyButton.click();
      await expect(mpinHeading).toBeHidden({ timeout: scaleTimeout(15_000) });
      const dashboardReached = await page.waitForURL(
        (url) => url.pathname === '/dashboard',
        { timeout: scaleTimeout(30_000) },
      ).then(() => true).catch(() => false);
      if (!dashboardReached) {
        const alerts = await page.locator('[role="alert"], [aria-live]').allInnerTexts().catch(() => []);
        throw new Error(`MPIN verification did not reach the dashboard (current URL: ${page.url()}). ${alerts.join(' ')}`);
      }
      return;
    }

    const flutterView = page.locator(VIEW);
    await expect(flutterView).toBeVisible({ timeout: scaleTimeout(20_000) });
    const viewBounds = await flutterView.boundingBox();
    const editingInputBounds = await page.locator('input.flt-text-editing').boundingBox();
    if (!viewBounds || !editingInputBounds) {
      throw new Error('Could not locate the Flutter MPIN view.');
    }
    await flutterView.click({
      position: {
        x: editingInputBounds.x - viewBounds.x + editingInputBounds.width / 8,
        y: editingInputBounds.y - viewBounds.y + editingInputBounds.width / 9,
      },
    });
    await page.keyboard.type(mpin);
    await flutterView.click({
      position: { x: viewBounds.width * 0.75, y: viewBounds.height * 0.907 },
    });
    await expect(page).toHaveURL(DASHBOARD_URL, { timeout: scaleTimeout(30_000) });
    return;
  }

  await flutterApp.enableAccessibility();
  await closeExperiencePopup(page);
  // The welcome overlay can expose stale MPIN semantics. Only act on the
  // prompt after the overlay is closed and the actual form remains visible.
  if (/\/mpin(?:[/?#]|$)/.test(page.url())) {
    return verifyMpinIfPrompted(page, mpin);
  }
  const heading = page.getByRole('heading', { name: 'Enter MPIN', exact: true });
  await heading.waitFor({ state: 'visible', timeout: scaleTimeout(1_000) }).catch(() => {});
  if (await heading.isVisible().catch(() => false)) {
    const singleInput = page.getByRole('textbox').last();
    await enterSingleMpin(page, singleInput, mpin);
    if (isDashboardRoute(page)) return;
    const verifyButton = page.getByRole('button', { name: /verify mpin/i });
    await expect(verifyButton).toBeEnabled({ timeout: scaleTimeout(5_000) });
    await verifyButton.click({ timeout: scaleTimeout(3_000) });
    await expect(heading).toBeHidden({ timeout: scaleTimeout(15_000) });
  }
}

async function finishLoginNavigation(page) {
  await expect(page).toHaveURL(/\/(?:mpin|dashboard)(?:[/?#]|$)/, { timeout: scaleTimeout(20_000) });
  await expect(page.locator(VIEW)).toBeVisible({ timeout: scaleTimeout(30_000) });
  console.log(`[auth] authenticated route reached: ${new URL(page.url()).pathname}`);
  // Expose the welcome dialog controls now; MPIN is handled by the
  // test-scoped dashboard fixture so retries can receive a larger timeout.
  await new FlutterAppPage(page).enableAccessibility();
  await closeExperiencePopup(page);
  await expect(page).toHaveURL(/\/(?:dashboard|mpin)(?:[/?#]|$)/, { timeout: scaleTimeout(5_000) });
  console.log('[auth] authenticated app route ready');
}

async function openDashboard(page, { timeoutMultiplier = getTimeoutMultiplier() } = {}) {
  const currentPath = new URL(page.url()).pathname;
  if (!['/dashboard', '/mpin'].includes(currentPath)) {
    await page.goto(DASHBOARD_URL, { waitUntil: 'commit', timeout: scaleTimeout(15_000, timeoutMultiplier) });
  }
  await expect(page).toHaveURL(/\/(?:dashboard|mpin)(?:[/?#]|$)/, { timeout: scaleTimeout(15_000, timeoutMultiplier) });
  await new FlutterAppPage(page).waitUntilReady({ canvas: false, timeout: scaleTimeout(15_000, timeoutMultiplier) });
  await closeDashboardModalIfOpen(page);
  await verifyMpinIfPrompted(page, '8888');
  await expect(page).toHaveURL(DASHBOARD_URL, { timeout: scaleTimeout(15_000, timeoutMultiplier) });
  await closeExperiencePopup(page);
}

async function loginToDashboard(page) {
  const phoneNumber = '7387826568';
  const otp = '072601';

  console.log('[auth] opening login page');
  const phoneField = page.getByRole('textbox', { name: 'Your Phone Number / Email ID' });
  let entryPoint = null;
  for (let attempt = 1; attempt <= 3 && !entryPoint; attempt += 1) {
    if (attempt === 1) {
      await gotoWithNetworkRetry(page, PRODUCTION_LOGIN_URL);
    } else {
      console.warn(`[auth] login page did not become ready; reloading (${attempt}/3)`);
      await page.reload({ waitUntil: 'commit', timeout: scaleTimeout(20_000) }).catch(async () => {
        await gotoWithNetworkRetry(page, PRODUCTION_LOGIN_URL);
      });
    }

    try {
      await expect.poll(async () => {
        if (await phoneField.isVisible().catch(() => false)) return 'login';
        if (/\/(?:mpin|dashboard)(?:[/?#]|$)/.test(new URL(page.url()).pathname)) return 'authenticated';
        return null;
      }, {
        message: 'Login should render its phone field or redirect an existing session to MPIN/dashboard.',
        timeout: scaleTimeout(10_000),
        intervals: [100, 250, 500, 1_000],
      }).toBeTruthy();
      entryPoint = await phoneField.isVisible().catch(() => false) ? 'login' : 'authenticated';
    } catch {
      // Retry the initial navigation when the site responds without rendering
      // either the login form or an authenticated route.
    }
  }

  if (!entryPoint) {
    throw new Error(`Login page did not become ready after three loads (current URL: ${page.url()}).`);
  }

  if (entryPoint === 'authenticated') {
    console.log('[auth] existing session detected; skipping OTP entry');
    await finishLoginNavigation(page);
    return;
  }

  await phoneField.fill(phoneNumber, { timeout: scaleTimeout(10_000) });
  await page.getByRole('button', { name: 'Get OTP' }).click({ timeout: scaleTimeout(10_000) });

  const otpInputs = page.locator('input[aria-label^="Please enter OTP character"]');
  await expect(otpInputs).toHaveCount(otp.length, { timeout: scaleTimeout(15_000) });
  for (const [index, digit] of [...otp].entries()) {
    await otpInputs.nth(index).pressSequentially(digit);
  }
  console.log('[auth] OTP entered; waiting for authentication route');

  // Depending on the current session, OTP verification can either request an
  // MPIN or finish authentication and navigate directly to the dashboard.
  await finishLoginNavigation(page);
}

module.exports = { DASHBOARD_URL, closeExperiencePopup, loginToDashboard, openDashboard, verifyMpinIfPrompted };
