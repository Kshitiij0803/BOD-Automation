// @ts-check

const { test, expect } = require('../../../fixtures');
const { STOCKS_URL, NSE_INDICES_URL, NSE_NIFTY_TRACKER_URL, MONEYCONTROL_SENSEX_URL, GROWW_ADANIENT_URL, MONEYCONTROL_MARKETS_URL, VIEW, enableFlutterAccessibility, gotoWithNetworkRetry, openStocks, closeStockSearchOverlayIfOpen, parseIndexPrice, isRegularNseMarketHours, readNiftyPrice, readMoneycontrolIndexQuote, INDEX_METRICS, STOCK_OHLC_METRICS, parseIndexMetricsFromText, readGrowwAdaniMetrics, readAdanientFlutterMetrics, compareAdaniMetrics, EQUITY_OVERVIEW_METRICS, STOCKS_CARD_COMPARISON_METRICS, parseEquityMetricNumber, parseEquityOverviewMetrics, readDashboardStocksCardMetrics, readStocksIndexMetrics, readNseLabeledMetric, readNseTrackerNiftyMetrics, compareNiftyMetrics, readMoneycontrolSensexMetrics, compareSensexMetrics, compareStocksEquityOverview, readTopIndexPrice, recordQuoteComparison, verifyTradingViewMpinIfPrompted } = require('../stocks-helpers');

test.describe('Stocks section', () => {
  test.setTimeout(90_000);

  test('Trade On TV opens the NIFTY chart in a new tab', async ({ dashboardPage: page }) => {
    test.setTimeout(90_000);
    await openStocks(page);

    const tradingViewButton = page.getByRole('button', { name: /trade\s*on\s*tv|trading\s*view/i }).last();
    await expect(tradingViewButton, 'Stocks should expose its Trade On TV button.').toBeVisible();

    const tradingViewTabPromise = page.context().waitForEvent('page', { timeout: 20_000 });
    await tradingViewButton.click();
    const tradingViewTab = await tradingViewTabPromise;
    try {
      await tradingViewTab.waitForLoadState('domcontentloaded', { timeout: 15_000 }).catch(() => {});
      await verifyTradingViewMpinIfPrompted(tradingViewTab);
      const riskDisclosure = tradingViewTab.getByRole('heading', { name: /Risk Disclosures on Derivatives/i });
      if (await riskDisclosure.isVisible().catch(() => false)) {
        await tradingViewTab.getByRole('button', { name: /ok,\s*got it/i }).click();
      }

      await expect.poll(
        () => tradingViewTab.frames().some((frame) => frame.url().startsWith('blob:https://tv.torusdigital.com/')),
        { message: 'Trade On TV should load its embedded TradingView chart frame.', timeout: 30_000 },
      ).toBe(true);
      const chartFrame = tradingViewTab.frames()
        .find((frame) => frame.url().startsWith('blob:https://tv.torusdigital.com/'));
      expect(chartFrame, 'TradingView chart frame should remain attached.').toBeTruthy();
      const symbolChart = chartFrame.locator('canvas[aria-label^="Chart for NSE:"]');
      await expect(symbolChart.first(), 'Trade On TV should render a visible chart in the new tab.')
        .toBeVisible({ timeout: 30_000 });

      const currentChartLabel = await symbolChart.first().getAttribute('aria-label');
      if (!/^Chart for NSE:NIFTY,/.test(currentChartLabel || '')) {
        await chartFrame.getByRole('button', { name: 'Symbol Search' }).click();
        const indexFilter = chartFrame.getByText('Index', { exact: true }).last();
        await expect(indexFilter, 'TradingView symbol search should offer an Index filter.').toBeVisible({ timeout: 5_000 });
        await indexFilter.click();
        const symbolQuery = chartFrame.locator('input:visible').last();
        await expect(symbolQuery, 'TradingView symbol search should expose its search field.').toBeVisible({ timeout: 10_000 });
        await symbolQuery.fill('NIFTY 50');
        const niftyResult = chartFrame.getByText(/^NIFTY\s*50$/i).last();
        await expect(niftyResult, 'TradingView Index search should offer the NIFTY 50 index.').toBeVisible({ timeout: 15_000 });
        await niftyResult.click();
      }
      await expect(
        chartFrame.locator('canvas[aria-label^="Chart for NSE:NIFTY,"]').first(),
        'The Trading View chart should show the NSE NIFTY index (not an option contract).',
      ).toBeVisible({ timeout: 15_000 });
    } finally {
      await tradingViewTab.close().catch(() => {});
    }
  });
});
