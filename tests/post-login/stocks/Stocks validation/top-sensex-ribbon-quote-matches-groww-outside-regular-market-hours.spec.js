// @ts-check

const { test } = require('../../../fixtures');
const {
  GROWW_SENSEX_URL,
  gotoWithNetworkRetry,
  openStocks,
  readGrowwSensexQuote,
  readTopIndexPrice,
  recordQuoteComparison,
} = require('../stocks-helpers');

test.describe('Stocks section', () => {
  test.setTimeout(90_000);

  test('Top SENSEX ribbon quote matches Groww outside regular market hours', async ({ dashboardPage: page }) => {
    test.setTimeout(90_000);
    await openStocks(page);

    const stockQuote = await readTopIndexPrice(page, 'SENSEX');
    const growwPage = await page.context().newPage();
    try {
      await gotoWithNetworkRetry(growwPage, GROWW_SENSEX_URL);
      const growwQuote = await readGrowwSensexQuote(growwPage);
      recordQuoteComparison('SENSEX', stockQuote, growwQuote, 'Groww');
    } finally {
      await growwPage.close().catch(() => {});
    }
  });
});
