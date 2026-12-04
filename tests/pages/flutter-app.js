// @ts-check

const { expect } = require('@playwright/test');
const { scaleTimeout } = require('../helpers/retry-timeouts');

const VIEW = 'flutter-view';

class FlutterAppPage {
  /** @param {import('@playwright/test').Page} page */
  constructor(page) {
    this.page = page;
    this.view = page.locator(VIEW);
  }

  async enableAccessibility() {
    const enableButton = this.page.getByRole('button', { name: /enable accessibility/i });
    if (await enableButton.isVisible().catch(() => false)) {
      await enableButton.evaluate((button) => button.click());
      await expect(enableButton).toBeHidden({ timeout: scaleTimeout(5_000) });
    }
  }

  async waitUntilReady({ canvas = true, timeout = 20_000 } = {}) {
    const timeoutForAttempt = scaleTimeout(timeout);
    await expect(this.view).toBeVisible({ timeout: timeoutForAttempt });
    if (canvas) await expect(this.view.locator('canvas')).toBeVisible({ timeout: timeoutForAttempt });
    await this.enableAccessibility();
  }

  async clickAt(xRatio, yRatio) {
    const bounds = await this.view.boundingBox();
    if (!bounds) throw new Error('Flutter view is not visible.');
    await this.view.click({ position: { x: bounds.width * xRatio, y: bounds.height * yRatio } });
  }
}

module.exports = {
  FlutterAppPage,
  VIEW,
  enableFlutterAccessibility: (page) => new FlutterAppPage(page).enableAccessibility(),
  clickFlutterAt: (page, xRatio, yRatio) => new FlutterAppPage(page).clickAt(xRatio, yRatio),
};
