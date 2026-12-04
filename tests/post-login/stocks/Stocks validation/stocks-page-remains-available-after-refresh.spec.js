// @ts-check

const { test, expect } = require('../../../fixtures');
const { STOCKS_URL, NSE_INDICES_URL, NSE_NIFTY_TRACKER_URL, MONEYCONTROL_SENSEX_URL, GROWW_ADANIENT_URL, MONEYCONTROL_MARKETS_URL, VIEW, enableFlutterAccessibility, gotoWithNetworkRetry, openStocks, closeStockSearchOverlayIfOpen, parseIndexPrice, isRegularNseMarketHours, readNiftyPrice, readMoneycontrolIndexQuote, INDEX_METRICS, STOCK_OHLC_METRICS, parseIndexMetricsFromText, readGrowwAdaniMetrics, readAdanientFlutterMetrics, compareAdaniMetrics, EQUITY_OVERVIEW_METRICS, STOCKS_CARD_COMPARISON_METRICS, parseEquityMetricNumber, parseEquityOverviewMetrics, readDashboardStocksCardMetrics, readStocksIndexMetrics, readNseLabeledMetric, readNseTrackerNiftyMetrics, compareNiftyMetrics, readMoneycontrolSensexMetrics, compareSensexMetrics, compareStocksEquityOverview, readTopIndexPrice, recordQuoteComparison, verifyTradingViewMpinIfPrompted } = require('../stocks-helpers');

test.describe('Stocks section', () => {
  test.setTimeout(90_000);

  test('Stocks page remains available after refresh', async ({ dashboardPage: page }) => {
    await openStocks(page);

    await page.reload({ waitUntil: 'commit' });

    await expect(page).toHaveURL(STOCKS_URL);
    await expect(page).toHaveTitle(/stocks?/i);
    await expect(page.locator(VIEW)).toBeVisible();
    await expect(page.locator(`${VIEW} canvas`)).toBeVisible();
  });
});
