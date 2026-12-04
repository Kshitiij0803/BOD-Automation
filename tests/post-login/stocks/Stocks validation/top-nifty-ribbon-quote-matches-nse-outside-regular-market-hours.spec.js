// @ts-check

const { test, expect } = require('../../../fixtures');
const { MONEYCONTROL_MARKETS_URL, gotoWithNetworkRetry, openStocks, readMoneycontrolIndexQuote, readTopIndexPrice, recordQuoteComparison } = require('../stocks-helpers');

test.describe('Stocks section', () => {
  test.setTimeout(90_000);

  test('Top NIFTY ribbon quote matches Moneycontrol outside regular market hours', async ({ dashboardPage: page }) => {
    test.setTimeout(90_000);
    await openStocks(page);

    const stockQuote = await readTopIndexPrice(page, 'NIFTY');

    const moneycontrolPage = await page.context().newPage();
    try {
      await gotoWithNetworkRetry(moneycontrolPage, MONEYCONTROL_MARKETS_URL);
      const moneycontrolQuote = await readMoneycontrolIndexQuote(moneycontrolPage, 'NIFTY');
      recordQuoteComparison('NIFTY', stockQuote, moneycontrolQuote, 'Moneycontrol');
    } finally {
      await moneycontrolPage.close().catch(() => {});
    }
  });
});
