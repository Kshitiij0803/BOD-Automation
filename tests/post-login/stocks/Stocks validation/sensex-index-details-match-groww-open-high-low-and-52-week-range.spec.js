// @ts-check

const { test, expect } = require('../../../fixtures');
const {
  STOCKS_URL,
  GROWW_SENSEX_URL,
  VIEW,
  gotoWithNetworkRetry,
  openStocks,
  readStocksIndexMetrics,
  readGrowwSensexMetrics,
  compareSensexMetrics,
} = require('../stocks-helpers');

test.describe('Stocks section', () => {
  test.setTimeout(90_000);

  test('SENSEX index details match available Groww Open, High, Low, and 52-week values', async ({ dashboardPage: page }) => {
    await openStocks(page);

    const sensexIndex = page.getByRole('button', { name: /^SENSEX\s+[\d,]+(?:\.\d+)?/i }).first();
    await expect(sensexIndex, 'Stocks should show SENSEX in the top index navigation.').toBeVisible();
    await sensexIndex.click();
    await expect(page).toHaveURL(STOCKS_URL);
    await expect(page.locator(`${VIEW} canvas`)).toBeVisible();
    const stockMetrics = await readStocksIndexMetrics(page, 'SENSEX');
    await test.info().attach('Stocks SENSEX index details', {
      body: await page.screenshot({ animations: 'disabled' }),
      contentType: 'image/png',
    });

    const growwPage = await page.context().newPage();
    try {
      await gotoWithNetworkRetry(growwPage, GROWW_SENSEX_URL);
      await expect(growwPage.locator('body')).toContainText(/BSE SENSEX/i);
      const growwMetrics = await readGrowwSensexMetrics(growwPage);
      await test.info().attach('Groww SENSEX reference data', {
        body: Buffer.from(JSON.stringify(growwMetrics, null, 2)),
        contentType: 'application/json',
      });
      compareSensexMetrics(stockMetrics, growwMetrics, 'Groww');
    } finally {
      await growwPage.close().catch(() => {});
    }
  });
});
