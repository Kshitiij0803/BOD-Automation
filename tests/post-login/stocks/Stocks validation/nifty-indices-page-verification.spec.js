// @ts-check

const { test, expect } = require('../../../fixtures');
const { STOCKS_URL, NSE_INDICES_URL, NSE_NIFTY_TRACKER_URL, MONEYCONTROL_SENSEX_URL, GROWW_ADANIENT_URL, MONEYCONTROL_MARKETS_URL, VIEW, enableFlutterAccessibility, gotoWithNetworkRetry, openStocks, closeStockSearchOverlayIfOpen, parseIndexPrice, isRegularNseMarketHours, readNiftyPrice, readMoneycontrolIndexQuote, INDEX_METRICS, STOCK_OHLC_METRICS, parseIndexMetricsFromText, readGrowwAdaniMetrics, readAdanientFlutterMetrics, compareAdaniMetrics, EQUITY_OVERVIEW_METRICS, STOCKS_CARD_COMPARISON_METRICS, parseEquityMetricNumber, parseEquityOverviewMetrics, readDashboardStocksCardMetrics, readStocksIndexMetrics, selectIndexOptionChain, readNseLabeledMetric, readNseTrackerNiftyMetrics, compareNiftyMetrics, readMoneycontrolSensexMetrics, compareSensexMetrics, compareStocksEquityOverview, readTopIndexPrice, recordQuoteComparison, verifyTradingViewMpinIfPrompted } = require('../stocks-helpers');

test.describe('Stocks section', () => {
  test.setTimeout(90_000);

  test('NIFTY Indices page verification', async ({ dashboardPage: page }) => {
    test.setTimeout(90_000);
    await openStocks(page);

    await readTopIndexPrice(page, 'NIFTY');
    const niftyIndex = page.getByRole('button', { name: /^NIFTY(?:\s+50)?\s+[\d,]+(?:\.\d+)?/i }).first();
    await expect(niftyIndex, 'Stocks should show NIFTY in the top index navigation.').toBeVisible();
    await niftyIndex.click();
    await expect(page).toHaveURL(STOCKS_URL);

    const details = page.getByRole('group', { name: /stockdetails/i });
    await expect(details, 'Selecting NIFTY should open its index details page.').toBeVisible();
    const sectionControl = async (name) => {
      const control = details.getByRole('tab', { name, exact: true });
      await expect(control.first(), `NIFTY index details should offer the ${name} section.`).toBeVisible();
      await control.first().scrollIntoViewIfNeeded();
      await control.first().click();
      await expect(control.first(), `NIFTY ${name} tab should be selected after opening it.`)
        .toHaveAttribute('aria-selected', 'true');
      await expect(page.getByRole('tabpanel').first(), `NIFTY ${name} page should be visible.`)
        .toBeVisible();
    };
    const expectSectionData = async (name) => {
      await expect.poll(async () => {
        const text = (await page.getByRole('tabpanel').first().innerText()).trim();
        return text.length > name.length && /\d/.test(text);
      }, {
        message: `NIFTY ${name} section should load data.`,
        timeout: 15_000,
      }).toBe(true);
    };

    await expect(details.getByRole('tab', { name: 'Overview', exact: true }), 'NIFTY should open on Overview.')
      .toHaveAttribute('aria-selected', 'true');
    await expectSectionData('Overview');
    const periods = ['1D', '1W', '1M', '1Y', '5Y'];
    const chart = page.locator(`${VIEW} canvas`);

    for (const period of periods) {
      const periodControl = page.getByRole('button', { name: period, exact: true });
      await expect(periodControl, `NIFTY chart should offer a ${period} timeframe.`).toBeVisible();
      await periodControl.click();
      await expect(chart, `NIFTY chart should be visible for ${period}.`).toBeVisible();
    }

    await sectionControl('Chart');
    const niftyChart = async () => {
      for (const frame of page.frames()) {
        const chartCanvas = frame.locator('canvas[aria-label^="Chart for"]');
        if (!(await chartCanvas.first().isVisible().catch(() => false))) continue;
        const label = await chartCanvas.first().getAttribute('aria-label');
        if (/NIFTY/i.test(label || '')) return label;
      }
      return null;
    };
    await expect.poll(niftyChart, {
      message: 'NIFTY Chart tab should render a chart canvas with NIFTY data.',
      timeout: 30_000,
    }).not.toBeNull();
    let niftyOverviewPrice = null;
    let niftyChartPrice = null;
    const readNiftyOverviewPrice = async () => {
      const lines = (await details.innerText()).split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
      const niftyLabelIndex = lines.findIndex((line) => /^(?:nse\s+)?nifty\s*50$/i.test(line));
      return niftyLabelIndex > 0 ? parseIndexPrice(lines[niftyLabelIndex - 1]) : null;
    };
    const readNiftyChartPrice = async () => {
      const frame = page.frames().find((candidate) => candidate.url().startsWith('blob:https://tv.torusdigital.com/'));
      if (!frame) return null;
      const lines = (await frame.locator('.chart-container').first().innerText().catch(() => ''))
        .split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
      const closeIndex = lines.findIndex((line) => /^C$/i.test(line));
      if (closeIndex < 0) return null;
      return parseIndexPrice(lines[closeIndex + 1] || '');
    };
    await expect.poll(async () => {
      niftyOverviewPrice = await readNiftyOverviewPrice();
      niftyChartPrice = await readNiftyChartPrice();
      if (niftyOverviewPrice === null || niftyChartPrice === null) return false;
      const tolerance = niftyOverviewPrice * 0.0001;
      return Math.abs(niftyChartPrice - niftyOverviewPrice) <= tolerance;
    }, {
      message: 'NIFTY Chart close should match the current Overview quote within 0.01%.',
      timeout: 30_000,
    }).toBe(true);
    test.info().annotations.push({
      type: 'NIFTY Overview and Chart price comparison',
      description: `Overview ${niftyOverviewPrice}; Chart close ${niftyChartPrice}; difference ${Math.abs(niftyChartPrice - niftyOverviewPrice).toFixed(2)} points.`,
    });

    for (const section of ['Technicals', 'Options', 'Constituents']) {
      await sectionControl(section);
      if (section === 'Options') {
        const optionsText = await selectIndexOptionChain(page, 'NIFTY');
        expect(optionsText, 'NIFTY option chain must not show an LTP of 0.')
          .not.toMatch(/\bLTP\b\s*[:\-]?\s*(?:₹\s*)?0(?:\.0+)?(?![\d.])/i);
      } else {
        await expectSectionData(section);
      }
    }
  });
});
