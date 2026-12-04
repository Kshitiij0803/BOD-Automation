// @ts-check

const { test, expect } = require('../../../fixtures');
const { STOCKS_URL, NSE_NIFTY_TRACKER_URL, VIEW, gotoWithNetworkRetry, openStocks, readStocksIndexMetrics, readNseTrackerNiftyMetrics, compareNiftyMetrics } = require('../stocks-helpers');

test.describe('Stocks section', () => {
  test.setTimeout(90_000);

  test('NIFTY index details match NSE India Open, High, Low, and 52-week range', async ({ dashboardPage: page }) => {
    test.setTimeout(90_000);
    await openStocks(page);

    const niftyIndex = page.getByRole('button', { name: /^NIFTY\s+[\d,]+(?:\.\d+)?/i }).first();
    await expect(niftyIndex, 'Stocks should show NIFTY in the top index navigation.').toBeVisible();
    await niftyIndex.click();
    await expect(page).toHaveURL(STOCKS_URL);
    await expect(page.locator(`${VIEW} canvas`)).toBeVisible();
    const stockMetrics = await readStocksIndexMetrics(page, 'NIFTY');
    await test.info().attach('Stocks NIFTY index details', {
      body: await page.screenshot({ animations: 'disabled' }),
      contentType: 'image/png',
    });

    const referencePage = await page.context().newPage();
    try {
      await gotoWithNetworkRetry(referencePage, NSE_NIFTY_TRACKER_URL);
      await expect(referencePage.locator('body')).toContainText(/NIFTY\s*50/i);
      const referenceMetrics = await readNseTrackerNiftyMetrics(referencePage);
      await test.info().attach('NSE India NIFTY reference data', {
        body: Buffer.from(JSON.stringify(referenceMetrics, null, 2)),
        contentType: 'application/json',
      });
      compareNiftyMetrics(stockMetrics, referenceMetrics, 'NSE India');
    } finally {
      await referencePage.close().catch(() => {});
    }
  });
});
