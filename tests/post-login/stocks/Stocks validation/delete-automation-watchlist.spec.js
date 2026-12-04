// @ts-check

const { test, expect } = require('../../../fixtures');
const { STOCKS_URL, NSE_INDICES_URL, NSE_NIFTY_TRACKER_URL, MONEYCONTROL_SENSEX_URL, GROWW_ADANIENT_URL, MONEYCONTROL_MARKETS_URL, VIEW, enableFlutterAccessibility, gotoWithNetworkRetry, openStocks, closeStockSearchOverlayIfOpen, parseIndexPrice, isRegularNseMarketHours, readNiftyPrice, readMoneycontrolIndexQuote, INDEX_METRICS, STOCK_OHLC_METRICS, parseIndexMetricsFromText, readGrowwAdaniMetrics, readAdanientFlutterMetrics, compareAdaniMetrics, EQUITY_OVERVIEW_METRICS, STOCKS_CARD_COMPARISON_METRICS, parseEquityMetricNumber, parseEquityOverviewMetrics, readDashboardStocksCardMetrics, readStocksIndexMetrics, readNseLabeledMetric, readNseTrackerNiftyMetrics, compareNiftyMetrics, readMoneycontrolSensexMetrics, compareSensexMetrics, compareStocksEquityOverview, readTopIndexPrice, recordQuoteComparison, verifyTradingViewMpinIfPrompted } = require('../stocks-helpers');

test.describe('Stocks section', () => {
  test.setTimeout(90_000);

  test('Delete Automation watchlist', async ({ dashboardPage: page }) => {
    test.setTimeout(90_000);
    await openStocks(page);
    await closeStockSearchOverlayIfOpen(page);
    const view = page.locator(VIEW);
    const bounds = await view.boundingBox();
    if (!bounds) throw new Error('Stocks Flutter view is not visible.');
    await view.click({ position: { x: bounds.width * 0.07, y: bounds.height * 0.23 } });
    const automationTab = page.getByRole('tab', { name: /^Automation tab,/i });
    await expect(automationTab, 'The Automation list should exist before deletion.').toBeVisible();
    await automationTab.click();
    await expect(automationTab).toHaveAttribute('aria-selected', 'true');

    const controlDetails = await page.getByRole('button').evaluateAll((buttons) => buttons.map((button, index) => {
      const rect = button.getBoundingClientRect();
      return {
        index,
        text: button.innerText,
        label: button.getAttribute('aria-label'),
        title: button.getAttribute('title'),
        x: Math.round(rect.x),
        y: Math.round(rect.y),
        width: Math.round(rect.width),
        height: Math.round(rect.height),
      };
    }));
    await test.info().attach('Automation watchlist controls before deletion', {
      body: Buffer.from(JSON.stringify({
        automation: await automationTab.getAttribute('aria-label'),
        controls: controlDetails,
        body: await page.locator('body').innerText(),
      }, null, 2)),
      contentType: 'application/json',
    });

    const editWatchlistHeading = page.getByRole('heading', { name: 'Edit Watchlist', exact: true });
    const searchHeading = page.getByRole('heading', { name: 'Search Stocks', exact: true });
    for (const xPosition of [0.289, 0.285, 0.28, 0.275, 0.27]) {
      await view.click({ position: { x: bounds.width * xPosition, y: bounds.height * 0.313 } });
      let opened = null;
      try {
        await expect.poll(async () => {
          if (await editWatchlistHeading.isVisible().catch(() => false)) return 'edit';
          if (await searchHeading.isVisible().catch(() => false)) return 'search';
          return null;
        }, { timeout: 1_500 }).not.toBeNull();
        if (await editWatchlistHeading.isVisible().catch(() => false)) opened = 'edit';
        else if (await searchHeading.isVisible().catch(() => false)) opened = 'search';
      } catch {}

      if (opened === 'edit') break;
      if (opened === 'search') await closeStockSearchOverlayIfOpen(page);
    }
    await expect(editWatchlistHeading, 'The selected Automation watchlist should open its edit dialog.').toBeVisible();
    await page.getByRole('button', { name: 'Delete', exact: true }).click();
    await expect(page.getByText('Deleting watchlist?', { exact: true })).toBeVisible();
    await page.getByRole('button', { name: 'Delete', exact: true }).last().click();
    await expect.poll(() => page.getByRole('tab', { name: /^Automation tab,/i }).count(), {
      message: 'Automation should disappear after deletion.',
      timeout: 15_000,
    }).toBe(0);
  });
});
