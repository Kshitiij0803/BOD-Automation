// @ts-check

const { test, expect } = require('../../../fixtures');
const { STOCKS_URL, NSE_INDICES_URL, NSE_NIFTY_TRACKER_URL, MONEYCONTROL_SENSEX_URL, GROWW_ADANIENT_URL, MONEYCONTROL_MARKETS_URL, VIEW, enableFlutterAccessibility, gotoWithNetworkRetry, openStocks, closeStockSearchOverlayIfOpen, parseIndexPrice, isRegularNseMarketHours, readNiftyPrice, readMoneycontrolIndexQuote, INDEX_METRICS, STOCK_OHLC_METRICS, parseIndexMetricsFromText, readGrowwAdaniMetrics, readAdanientFlutterMetrics, compareAdaniMetrics, EQUITY_OVERVIEW_METRICS, STOCKS_CARD_COMPARISON_METRICS, parseEquityMetricNumber, parseEquityOverviewMetrics, readDashboardStocksCardMetrics, readStocksIndexMetrics, readNseLabeledMetric, readNseTrackerNiftyMetrics, compareNiftyMetrics, readMoneycontrolSensexMetrics, compareSensexMetrics, compareStocksEquityOverview, readTopIndexPrice, recordQuoteComparison, verifyTradingViewMpinIfPrompted } = require('../stocks-helpers');

test.describe('Stocks section', () => {
  test.setTimeout(90_000);

  test('Stocks Equity portfolio values match the dashboard Stocks card', async ({ dashboardPage: page }) => {
    test.setTimeout(90_000);
    await enableFlutterAccessibility(page);
    const closePopup = page.getByRole('button', { name: /close popup/i });
    if (await closePopup.isVisible().catch(() => false)) await closePopup.click();
    const view = page.locator(VIEW);
    await expect(view).toBeVisible();
    await page.mouse.move(640, 500);

    let dashboardMetrics = {};
    let scrollAttempts = 0;
    await expect.poll(async () => {
      dashboardMetrics = await readDashboardStocksCardMetrics(page);
      if (STOCKS_CARD_COMPARISON_METRICS.every((metric) => dashboardMetrics[metric] !== undefined)) {
        return true;
      }

      // The dashboard loads its portfolio cards below the first screen. Scroll
      // the Flutter view while waiting for the Stocks card to become readable.
      if (scrollAttempts < 8) {
        await page.mouse.wheel(0, 650);
        scrollAttempts += 1;
      }
      return null;
    }, {
      message: 'Dashboard Stocks card should load Current Value, Invested Value, Unrealized P&L, and Today’s P&L while scrolling its portfolio section into view.',
      timeout: 30_000,
      intervals: [500, 1_000, 1_500],
    }).not.toBeNull();

    await openStocks(page);
    const portfolioNavigation = page.getByRole('button', { name: /^Portfolio(?:\s+selected)?$/i });
    await expect(portfolioNavigation, 'Stocks should show Portfolio navigation.').toBeVisible({ timeout: 15_000 });
    await portfolioNavigation.evaluate((button) => button.click());
    await expect.poll(async () => /\bEquity\b/i.test(await page.locator('body').innerText().catch(() => '')), {
      message: 'Portfolio navigation should open the Equity overview.',
      timeout: 20_000,
      intervals: [250, 500, 1_000, 2_000],
    }).toBe(true);

    let equityMetrics = {};
    await expect.poll(async () => {
      equityMetrics = parseEquityOverviewMetrics(await page.locator('body').innerText());
      return STOCKS_CARD_COMPARISON_METRICS.every((metric) => equityMetrics[metric] !== undefined);
    }, {
      message: 'Stocks Portfolio Equity overview should display Current Value, Invested Value, Unrealized P&L, and Today’s P&L.',
      timeout: 30_000,
    }).toBe(true);

    await test.info().attach('Dashboard Stocks card and Equity overview values', {
      body: Buffer.from(JSON.stringify({ dashboardMetrics, equityMetrics }, null, 2)),
      contentType: 'application/json',
    });
    compareStocksEquityOverview(dashboardMetrics, equityMetrics);
  });
});
