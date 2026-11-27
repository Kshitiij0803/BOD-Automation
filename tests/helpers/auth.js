// @ts-check

const { expect } = require('@playwright/test');
const { ENVIRONMENT_URLS } = require('./environments');

const DASHBOARD_URL = 'https://app.torusdigital.com/dashboard';
const PRODUCTION_LOGIN_URL = new URL('/login', ENVIRONMENT_URLS.PRODUCTION).href;

async function gotoWithNetworkRetry(page, url) {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      await page.goto(url, { waitUntil: 'commit' });
      return;
    } catch (error) {
      const transientNavigationError =
        /ERR_NETWORK_CHANGED|ERR_QUIC_PROTOCOL_ERROR|ERR_HTTP2_PROTOCOL_ERROR|ERR_CONNECTION_RESET/.test(String(error));
      if (!transientNavigationError || attempt === 3) {
        throw error;
      }
      await page.waitForTimeout(attempt * 1_000);
    }
  }
}

async function closeExperiencePopup(page) {
  const popup = page
    .locator('[role="dialog"], [aria-modal="true"]')
    .filter({ hasText: /experienc/i })
    .first();
  const popupVisible = await popup.isVisible().catch(() => false);
  if (!popupVisible) return;

  const closeButton = popup.getByRole('button', {
    name: /close|dismiss|×|✕/i,
  }).first();
  const closeIcon = popup.locator(
    'button[aria-label*="close" i], [role="button"][aria-label*="close" i], ' +
      'button[title*="close" i], button[class*="close" i], ' +
      'button:has-text("×"), button:has-text("✕")',
  ).first();

  if (await closeButton.isVisible().catch(() => false)) {
    await closeButton.click();
  } else if (await closeIcon.isVisible().catch(() => false)) {
    await closeIcon.click();
  } else {
    throw new Error('The experience popup is visible, but its cross button was not found.');
  }

  await expect(popup).toBeHidden();
}

async function verifyMpinIfPrompted(page, mpin) {
  const mpinRoute = /\/mpin(?:[/?#]|$)/.test(page.url());
  if (mpinRoute) {
    const enableButton = page.getByRole('button', { name: /enable accessibility/i });
    if (await enableButton.isVisible().catch(() => false)) {
      await enableButton.evaluate((button) => button.click());
      await expect(enableButton).toBeHidden();
    }
    const mpinHeading = page.getByRole('heading', { name: 'Enter MPIN', exact: true });
    await mpinHeading.waitFor({ state: 'visible', timeout: 5_000 }).catch(() => {});
    if (await mpinHeading.isVisible().catch(() => false)) {
      const digits = page.getByRole('textbox', { name: 'Enter MPIN digit' });
      if (await digits.count() === 4) {
        await expect(digits.first()).toBeEnabled({ timeout: 15_000 });
        for (const [index, digit] of [...mpin].entries()) {
          const digitField = digits.nth(index);
          await digitField.fill(digit);
          await expect(digitField).toHaveValue(digit);
        }
      } else {
        const singleInput = page.getByRole('textbox').last();
        await expect(singleInput).toBeVisible({ timeout: 10_000 });
        await expect(singleInput).toBeEnabled();
        await singleInput.fill(mpin);
        await expect(singleInput).toHaveValue(mpin);
      }
      const verifyButton = page.getByRole('button', { name: /verify mpin/i });
      await expect(verifyButton).toBeEnabled();
      await verifyButton.click();
      await expect(mpinHeading).toBeHidden({ timeout: 15_000 });
      const dashboardReached = await page.waitForURL(
        (url) => url.pathname === '/dashboard',
        { timeout: 30_000 },
      ).then(() => true).catch(() => false);
      if (!dashboardReached) {
        const alerts = await page.locator('[role="alert"], [aria-live]').allInnerTexts().catch(() => []);
        throw new Error(`MPIN verification did not reach the dashboard (current URL: ${page.url()}). ${alerts.join(' ')}`);
      }
      return;
    }

    const flutterView = page.locator('flutter-view');
    await expect(flutterView).toBeVisible({ timeout: 20_000 });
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
    await expect(page).toHaveURL(DASHBOARD_URL, { timeout: 30_000 });
    return;
  }

  const enableButton = page.getByRole('button', { name: /enable accessibility/i });
  if (await enableButton.isVisible().catch(() => false)) {
    await enableButton.evaluate((button) => button.click());
    await expect(enableButton).toBeHidden();
  }
  const heading = page.getByRole('heading', { name: 'Enter MPIN', exact: true });
  await heading.waitFor({ state: 'visible', timeout: 3_000 }).catch(() => {});
  if (await heading.isVisible().catch(() => false)) {
    const digits = page.getByRole('textbox', { name: 'Enter MPIN digit' });
    if (await digits.count() === 4) {
      await expect(digits.first()).toBeEnabled({ timeout: 15_000 });
      for (const [index, digit] of [...mpin].entries()) {
        const digitField = digits.nth(index);
        await digitField.fill(digit);
        await expect(digitField).toHaveValue(digit);
      }
    } else {
      const singleInput = page.getByRole('textbox').last();
      await expect(singleInput).toBeVisible({ timeout: 10_000 });
      await expect(singleInput).toBeEnabled();
      await singleInput.fill(mpin);
      await expect(singleInput).toHaveValue(mpin);
    }
    const verifyButton = page.getByRole('button', { name: /verify mpin/i });
    await expect(verifyButton).toBeEnabled();
    await verifyButton.click();
    await expect(heading).toBeHidden({ timeout: 15_000 });
    return;
  }
}

async function loginToDashboard(page) {
  const phoneNumber = '7387826568';
  const otp = '072601';
  const mpin = '8888';

  await gotoWithNetworkRetry(page, PRODUCTION_LOGIN_URL);
  await page.getByRole('textbox', { name: 'Your Phone Number / Email ID' }).fill(phoneNumber);
  await page.getByRole('button', { name: 'Get OTP' }).click();

  const otpInputs = page.locator('input[aria-label^="Please enter OTP character"]');
  await expect(otpInputs).toHaveCount(otp.length);
  for (const [index, digit] of [...otp].entries()) {
    await otpInputs.nth(index).pressSequentially(digit);
  }

  // Depending on the current session, OTP verification can either request an
  // MPIN or finish authentication and navigate directly to the dashboard.
  await expect(page).toHaveURL(/\/(?:mpin|dashboard)(?:[/?#]|$)/, { timeout: 30_000 });
  const flutterView = page.locator('flutter-view');
  await expect(flutterView).toBeVisible({ timeout: 20_000 });
  await verifyMpinIfPrompted(page, mpin);
  await expect(page).toHaveURL(DASHBOARD_URL, { timeout: 30_000 });
  await closeExperiencePopup(page);
}

module.exports = { DASHBOARD_URL, closeExperiencePopup, loginToDashboard, verifyMpinIfPrompted };
