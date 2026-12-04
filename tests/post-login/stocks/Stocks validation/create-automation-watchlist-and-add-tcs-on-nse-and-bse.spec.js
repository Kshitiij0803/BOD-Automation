// @ts-check

const { test, expect } = require('../../../fixtures');
const { STOCKS_URL, NSE_INDICES_URL, NSE_NIFTY_TRACKER_URL, MONEYCONTROL_SENSEX_URL, GROWW_ADANIENT_URL, MONEYCONTROL_MARKETS_URL, VIEW, enableFlutterAccessibility, gotoWithNetworkRetry, openStocks, closeStockSearchOverlayIfOpen, parseIndexPrice, isRegularNseMarketHours, readNiftyPrice, readMoneycontrolIndexQuote, INDEX_METRICS, STOCK_OHLC_METRICS, parseIndexMetricsFromText, readGrowwAdaniMetrics, readAdanientFlutterMetrics, compareAdaniMetrics, EQUITY_OVERVIEW_METRICS, STOCKS_CARD_COMPARISON_METRICS, parseEquityMetricNumber, parseEquityOverviewMetrics, readDashboardStocksCardMetrics, readStocksIndexMetrics, readNseLabeledMetric, readNseTrackerNiftyMetrics, compareNiftyMetrics, readMoneycontrolSensexMetrics, compareSensexMetrics, compareStocksEquityOverview, readTopIndexPrice, recordQuoteComparison, verifyTradingViewMpinIfPrompted } = require('../stocks-helpers');

async function waitForAutomationTab(page) {
  const automationTab = page.getByRole('tab', { name: /^Automation tab,/i });

  for (let refresh = 0; refresh < 3; refresh += 1) {
    await closeStockSearchOverlayIfOpen(page);
    try {
      await expect(automationTab, 'The Automation watchlist should appear after saving or refreshing Stocks.')
        .toBeVisible({ timeout: 8_000 });
      return automationTab;
    } catch (error) {
      if (refresh === 2) throw error;
      await page.reload({ waitUntil: 'commit' });
      await expect(page).toHaveURL(STOCKS_URL);
      await expect(page.locator(`${VIEW} canvas`)).toBeVisible({ timeout: 20_000 });
      await enableFlutterAccessibility(page);
    }
  }

  throw new Error('The Automation watchlist did not appear after refreshing Stocks.');
}

test.describe('Stocks section', () => {
  test.setTimeout(90_000);

  test('Create Automation watchlist and add TCS on NSE and BSE', async ({ dashboardPage: page }) => {
    test.setTimeout(90_000);
    await openStocks(page);
    await closeStockSearchOverlayIfOpen(page);
    const view = page.locator(VIEW);
    const bounds = await view.boundingBox();
    if (!bounds) throw new Error('Stocks Flutter view is not visible.');
    await view.click({ position: { x: bounds.width * 0.07, y: bounds.height * 0.23 } });
    const nifty50Watchlist = page.getByRole('tab', { name: /^NIFTY\s*50 tab, 50 stocks(?:, selected)?$/i });
    await expect(nifty50Watchlist).toBeVisible({ timeout: 30_000 });
    let automationTab = page.getByRole('tab', { name: /^Automation tab,/i });
    if (!(await automationTab.count())) {
      const createWatchlistButton = page.getByRole('button', { name: /^Create watchlist$/i });
      await expect(createWatchlistButton, 'The watchlist page should expose its + control.')
        .toBeVisible({ timeout: 15_000 });
      await createWatchlistButton.click();
      const createDialog = page.getByRole('dialog').last();
      const watchlistName = createDialog.getByRole('textbox');
      await expect(watchlistName, 'The new watchlist form should expose its name field.').toBeVisible();
      await watchlistName.click();
      await expect(watchlistName, 'The name field should have focus before typing.')
        .toBeFocused();
      for (let attempt = 0; attempt < 3; attempt += 1) {
        await watchlistName.press('ControlOrMeta+A');
        await watchlistName.pressSequentially('Automation', { delay: 80 });
        if (await watchlistName.inputValue() === 'Automation') break;
      }
      await expect(watchlistName).toHaveValue('Automation');
      await createDialog.getByRole('button', { name: /^Create$/i }).click();
      automationTab = await waitForAutomationTab(page);
      if (await createDialog.isVisible().catch(() => false)) {
        const closeDialog = createDialog.getByRole('button', { name: /^close$/i });
        if (await closeDialog.isVisible().catch(() => false)) await closeDialog.click();
      }
      await expect(createDialog, 'The create dialog should close after saving the watchlist.')
        .toBeHidden({ timeout: 15_000 });
    }
    automationTab = await waitForAutomationTab(page);
    await automationTab.click();
    await expect(automationTab).toHaveAttribute('aria-selected', 'true');
    const getAutomationCount = async () => {
      const label = await automationTab.getAttribute('aria-label');
      const count = label?.match(/Automation tab,\s*(\d+) stocks/i)?.[1];
      if (count === undefined) throw new Error(`Could not read Automation watchlist count from: ${label}`);
      return Number(count);
    };
    let watchlistCount = await getAutomationCount();
    await page.getByRole('button', { name: /Search stocks/i }).click();
    const symbolSearch = page.getByRole('textbox', { name: /Search Symbols/i });
    await expect(symbolSearch).toBeVisible();
    await symbolSearch.click();
    await symbolSearch.pressSequentially('TCS');
    await expect.poll(() => page.locator('body').innerText(), {
      message: 'The symbol search should return TCS results.',
      timeout: 15_000,
    }).toMatch(/TCS/i);
    const addExchangeListing = async (exchange) => {
      const resultName = `TCS ${exchange} TCS`;
      const result = page.getByRole('button', { name: resultName, exact: true });
      await expect(result, `${resultName} should appear in symbol search.`).toBeVisible();
      const buttons = page.getByRole('button');
      const resultIndex = await buttons.evaluateAll(
        (items, name) => items.findIndex((item) => item.innerText.trim() === name),
        resultName,
      );
      if (resultIndex < 0) throw new Error(`Could not find the ${resultName} search result.`);
      await buttons.nth(resultIndex + 1).click();
    };

    if (watchlistCount === 0) {
      await addExchangeListing('NSE');
      watchlistCount = 1;
    }
    if (watchlistCount === 1) {
      await addExchangeListing('BSE');
    }

    // The search panel is a Flutter overlay, so use its first unlabeled
    // back button to return to the watchlist before checking its stock count.
    await page.getByRole('button').first().click();
    await expect(automationTab).toHaveAttribute('aria-label', /^Automation tab, 2 stocks(?:, selected)?$/);
    await test.info().attach('Automation watchlist with TCS NSE and BSE', {
      body: await page.screenshot({ animations: 'disabled' }),
      contentType: 'image/png',
    });
  });
});
