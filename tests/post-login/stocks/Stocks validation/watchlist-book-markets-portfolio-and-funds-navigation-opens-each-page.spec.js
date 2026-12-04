// @ts-check

const { test, expect } = require('../../../fixtures');
const { STOCKS_URL, NSE_INDICES_URL, NSE_NIFTY_TRACKER_URL, MONEYCONTROL_SENSEX_URL, GROWW_ADANIENT_URL, MONEYCONTROL_MARKETS_URL, VIEW, enableFlutterAccessibility, gotoWithNetworkRetry, openStocks, closeStockSearchOverlayIfOpen, parseIndexPrice, isRegularNseMarketHours, readNiftyPrice, readMoneycontrolIndexQuote, INDEX_METRICS, STOCK_OHLC_METRICS, parseIndexMetricsFromText, readGrowwAdaniMetrics, readAdanientFlutterMetrics, compareAdaniMetrics, EQUITY_OVERVIEW_METRICS, STOCKS_CARD_COMPARISON_METRICS, parseEquityMetricNumber, parseEquityOverviewMetrics, readDashboardStocksCardMetrics, readStocksIndexMetrics, readNseLabeledMetric, readNseTrackerNiftyMetrics, compareNiftyMetrics, readMoneycontrolSensexMetrics, compareSensexMetrics, compareStocksEquityOverview, readTopIndexPrice, recordQuoteComparison, verifyTradingViewMpinIfPrompted } = require('../stocks-helpers');

test.describe('Stocks section', () => {
  test.setTimeout(90_000);

  test('Watchlist, Book, Markets, Portfolio, and Funds navigation opens each page', async ({ dashboardPage: page }) => {
    test.setTimeout(90_000);
    await openStocks(page);

    const sections = [
      // The Stocks navigation is drawn in Flutter's canvas; these are the
      // horizontal centers of its visible Watchlist/Book/Markets/Portfolio/Funds labels.
      { label: 'Watchlist', x: 0.07 },
      { label: 'Book', x: 0.188 },
      { label: 'Markets', x: 0.30 },
      { label: 'Portfolio', x: 0.44 },
      { label: 'Funds', x: 0.55 },
    ];

    for (const section of sections) {
      await test.step(`Open ${section.label}`, async () => {
        const view = page.locator(VIEW);
        const bounds = await view.boundingBox();
        if (!bounds) throw new Error('Stocks Flutter view is not visible.');
        const previousView = await page.screenshot({ animations: 'disabled' });
        await view.click({
          position: { x: bounds.width * section.x, y: bounds.height * 0.23 },
        });

        await expect(page).toHaveURL(STOCKS_URL);
        await expect(view).toBeVisible();
        const currentView = await page.screenshot({ animations: 'disabled' });
        expect(
          currentView.equals(previousView),
          `The Stocks screen should visibly change after selecting ${section.label}.`,
        ).toBe(false);
        await test.info().attach(`${section.label} Stocks screen`, {
          body: currentView,
          contentType: 'image/png',
        });
      });
    }
  });
});
