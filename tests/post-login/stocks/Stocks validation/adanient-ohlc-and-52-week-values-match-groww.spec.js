// @ts-check

const { test, expect } = require('../../../fixtures');
const { STOCKS_URL, NSE_INDICES_URL, NSE_NIFTY_TRACKER_URL, MONEYCONTROL_SENSEX_URL, GROWW_ADANIENT_URL, MONEYCONTROL_MARKETS_URL, enableFlutterAccessibility, gotoWithNetworkRetry, openStocks, closeStockSearchOverlayIfOpen, parseIndexPrice, isRegularNseMarketHours, readNiftyPrice, readMoneycontrolIndexQuote, INDEX_METRICS, STOCK_OHLC_METRICS, parseIndexMetricsFromText, readGrowwAdaniMetrics, readAdanientFlutterMetrics, compareAdaniMetrics, EQUITY_OVERVIEW_METRICS, STOCKS_CARD_COMPARISON_METRICS, parseEquityMetricNumber, parseEquityOverviewMetrics, readDashboardStocksCardMetrics, readStocksIndexMetrics, readNseLabeledMetric, readNseTrackerNiftyMetrics, compareNiftyMetrics, readMoneycontrolSensexMetrics, compareSensexMetrics, compareStocksEquityOverview, readTopIndexPrice, recordQuoteComparison, verifyTradingViewMpinIfPrompted } = require('../stocks-helpers');

async function selectNifty50Watchlist(page) {
  const watchlistTabs = page.getByRole('tablist').first();
  const nifty50Tab = watchlistTabs.getByRole('tab', {
    name: /^NIFTY\s*50 tab, 50 stocks(?:, selected)?$/i,
  });
  await expect(nifty50Tab, 'The NIFTY 50 watchlist should be available.').toBeVisible({ timeout: 15_000 });

  if (await nifty50Tab.getAttribute('aria-selected') !== 'true') {
    // Flutter's semantics layer is sometimes covered by the app's HTML hit
    // target, so dispatch the click through the semantics node itself.
    await nifty50Tab.evaluate((tab) => tab.click());
    const selected = await expect(nifty50Tab).toHaveAttribute('aria-selected', 'true', { timeout: 2_000 })
      .then(() => true)
      .catch(() => false);
    if (!selected) {
      await nifty50Tab.click({ force: true });
      await expect(nifty50Tab, 'Clicking the NIFTY 50 tab should select that watchlist.')
        .toHaveAttribute('aria-selected', 'true', { timeout: 5_000 });
    }
  }
}

test.describe('Stocks section', () => {
  test.setTimeout(90_000);

  // @ts-ignore
  test('ADANIENT OHLC and 52-week values match Groww', async ({ dashboardPage: page }) => {
    test.setTimeout(120_000);
    await openStocks(page);
    // Stocks opens with its Watchlist page selected already.
    await expect(page).toHaveURL(STOCKS_URL);

    await selectNifty50Watchlist(page);

    const adanientRow = page.getByRole('button', { name: /ADANIENT|Adani Enterprises/i }).first();
    await expect(adanientRow, 'Selecting NIFTY 50 should show Adani Enterprises (ADANIENT) as a stock.')
      .toBeVisible({ timeout: 20_000 });
    await adanientRow.evaluate((row) => row.click());

    const stockDetails = page.getByRole('tabpanel').first();
    await expect(stockDetails, 'Selecting ADANIENT should open its stock details.').toBeVisible();
    let stocksMetrics = {};
    let metricsLoaded = false;
    for (let selectionAttempt = 1; selectionAttempt <= 3 && !metricsLoaded; selectionAttempt += 1) {
      if (selectionAttempt > 1) {
        // Flutter can update the selected symbol before its detail metrics.
        // Re-select the same live watchlist row to refresh that detail panel.
        await adanientRow.evaluate((row) => row.click());
      }
      try {
        await expect.poll(async () => {
          stocksMetrics = await readAdanientFlutterMetrics(stockDetails);
          return STOCK_OHLC_METRICS.every((metric) => stocksMetrics[metric] !== undefined);
        }, {
          message: `ADANIENT details should finish loading all six OHLC and 52-week values (selection ${selectionAttempt}/3).`,
          timeout: 5_000,
          intervals: [250, 500, 1_000],
        }).toBe(true);
        metricsLoaded = true;
      } catch {}
    }
    expect(
      metricsLoaded,
      `ADANIENT details did not refresh after three row selections. Last metrics: ${JSON.stringify(stocksMetrics)}.`,
    ).toBe(true);
    await expect(page.locator('body')).toContainText(/ADANIENT/i);
    await test.info().attach('ADANIENT Stocks details', {
      body: await page.screenshot({ animations: 'disabled' }),
      contentType: 'image/png',
    });

    const growwPage = await page.context().newPage();
    try {
      await gotoWithNetworkRetry(growwPage, GROWW_ADANIENT_URL);
      await expect(growwPage.locator('body')).toContainText(/ADANIENT|Adani Enterprises/i);
      const growwMetrics = await readGrowwAdaniMetrics(growwPage);
      await test.info().attach('Groww ADANIENT reference data', {
        body: Buffer.from(JSON.stringify(growwMetrics, null, 2)),
        contentType: 'application/json',
      });
      compareAdaniMetrics(stocksMetrics, growwMetrics);
    } finally {
      await growwPage.close().catch(() => {});
    }
  });
});
