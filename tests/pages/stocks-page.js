// @ts-check

const { expect } = require('@playwright/test');
const { gotoWithNetworkRetry } = require('../helpers/navigation');
const { scaleTimeout } = require('../helpers/retry-timeouts');
const { FlutterAppPage, VIEW, enableFlutterAccessibility } = require('./flutter-app');

const STOCKS_URL = 'https://app.torusdigital.com/stocks';

class StocksPage extends FlutterAppPage {
  /** @param {import('@playwright/test').Page} page */
  constructor(page) {
    super(page);
  }

  async open() {
    if (new URL(this.page.url()).pathname !== new URL(STOCKS_URL).pathname) {
      const currentPath = new URL(this.page.url()).pathname;
      if (currentPath === '/dashboard') {
        // Stocks is part of the dashboard's Flutter navigation. Selecting it
        // there preserves the app session and avoids a direct route request
        // leaving the SPA on its dashboard screen.
        await this.waitUntilReady({ timeout: scaleTimeout(15_000) });
        const dashboardBounds = await this.view.boundingBox();
        if (!dashboardBounds) throw new Error('Dashboard Flutter view is not visible.');
        await this.view.click({
          position: { x: dashboardBounds.width * 0.30, y: dashboardBounds.height * 0.11 },
          timeout: scaleTimeout(5_000),
        }).catch(() => {});
        const navigatedFromDashboard = await expect(this.page)
          .toHaveURL(STOCKS_URL, { timeout: scaleTimeout(15_000) })
          .then(() => true)
          .catch(() => false);

        if (!navigatedFromDashboard) {
          await gotoWithNetworkRetry(this.page, STOCKS_URL, { timeout: 15_000, attempts: 1 });
        }
      } else {
        await gotoWithNetworkRetry(this.page, STOCKS_URL, { timeout: 15_000, attempts: 2 });
      }
    }
    await expect(this.page).toHaveURL(STOCKS_URL, { timeout: scaleTimeout(15_000) });
    // The route can keep the generic app title while the Flutter screen starts.
    await expect(this.page).toHaveTitle(/stocks?|torus/i, { timeout: scaleTimeout(15_000) });
    await this.waitUntilReady();
  }

  async closeSearchOverlayIfOpen() {
    const searchHeading = this.page.getByRole('heading', { name: 'Search Stocks', exact: true });
    if (await searchHeading.isVisible().catch(() => false)) {
      await this.page.getByRole('button').first().click();
      await expect(searchHeading).toBeHidden();
    }
  }
}

async function openStocks(page) {
  return new StocksPage(page).open();
}

async function closeStockSearchOverlayIfOpen(page) {
  return new StocksPage(page).closeSearchOverlayIfOpen();
}

module.exports = {
  StocksPage,
  STOCKS_URL,
  VIEW,
  enableFlutterAccessibility,
  gotoWithNetworkRetry,
  openStocks,
  closeStockSearchOverlayIfOpen,
};
