// @ts-check

const { test, expect } = require('../../../fixtures');
const { STOCKS_URL, NSE_INDICES_URL, NSE_NIFTY_TRACKER_URL, MONEYCONTROL_SENSEX_URL, GROWW_ADANIENT_URL, MONEYCONTROL_MARKETS_URL, VIEW, enableFlutterAccessibility, gotoWithNetworkRetry, openStocks, closeStockSearchOverlayIfOpen, parseIndexPrice, isRegularNseMarketHours, readNiftyPrice, readMoneycontrolIndexQuote, INDEX_METRICS, STOCK_OHLC_METRICS, parseIndexMetricsFromText, readGrowwAdaniMetrics, readAdanientFlutterMetrics, compareAdaniMetrics, EQUITY_OVERVIEW_METRICS, STOCKS_CARD_COMPARISON_METRICS, parseEquityMetricNumber, parseEquityOverviewMetrics, readDashboardStocksCardMetrics, readStocksIndexMetrics, selectIndexOptionChain, readNseLabeledMetric, readNseTrackerNiftyMetrics, compareNiftyMetrics, readMoneycontrolSensexMetrics, compareSensexMetrics, compareStocksEquityOverview, readTopIndexPrice, recordQuoteComparison, verifyTradingViewMpinIfPrompted } = require('../stocks-helpers');

test.describe('Stocks section', () => {
  test.setTimeout(90_000);

  test('SENSEX Indices page verification', async ({ dashboardPage: page }) => {
    test.setTimeout(90_000);
    await openStocks(page);

    // Reuse the existing SENSEX quote check before opening its index details.
    await readTopIndexPrice(page, 'SENSEX');
    const sensexIndex = page.getByRole('button', { name: /^SENSEX\s+[\d,]+(?:\.\d+)?/i }).first();
    await expect(sensexIndex, 'Stocks should show SENSEX in the top index navigation.').toBeVisible();
    await sensexIndex.click();
    await expect(page).toHaveURL(STOCKS_URL);

    const details = page.getByRole('group', { name: /stockdetails/i });
    await expect(details, 'Selecting SENSEX should open its index details page.').toBeVisible();
    const sectionControl = async (name) => {
      const control = details.getByRole('tab', { name, exact: true });
      await expect(control.first(), `SENSEX index details should offer the ${name} section.`).toBeVisible();
      await control.first().scrollIntoViewIfNeeded();
      await control.first().click();
      await expect(control.first(), `SENSEX ${name} tab should be selected after opening it.`)
        .toHaveAttribute('aria-selected', 'true');
      await expect(page.getByRole('tabpanel').first(), `SENSEX ${name} page should be visible.`)
        .toBeVisible();
    };
    const expectSectionData = async (name) => {
      await expect.poll(async () => {
        const text = (await page.getByRole('tabpanel').first().innerText()).trim();
        return text.length > name.length && /\d/.test(text);
      }, {
        message: `SENSEX ${name} section should load data.`,
        timeout: 15_000,
      }).toBe(true);
    };

    await expect(details.getByRole('tab', { name: 'Overview', exact: true }), 'SENSEX should open on Overview.')
      .toHaveAttribute('aria-selected', 'true');
    await expectSectionData('Overview');
    const periods = ['1D', '1W', '1M', '1Y', '5Y'];
    const chart = page.locator(`${VIEW} canvas`);

    for (const period of periods) {
      const periodControl = page.getByRole('button', { name: period, exact: true });
      await expect(periodControl, `SENSEX chart should offer a ${period} timeframe.`).toBeVisible();
      await periodControl.click();
      await expect(chart, `SENSEX chart should be visible for ${period}.`).toBeVisible();
    }

    await sectionControl('Chart');
    const sensexChart = async () => {
      for (const frame of page.frames()) {
        const chartCanvas = frame.locator('canvas[aria-label^="Chart for"]');
        if (!(await chartCanvas.first().isVisible().catch(() => false))) continue;
        const label = await chartCanvas.first().getAttribute('aria-label');
        if (/SENSEX/i.test(label || '')) return label;
      }
      return null;
    };
    await expect.poll(sensexChart, {
      message: 'SENSEX Chart tab should render a chart canvas with SENSEX data.',
      timeout: 30_000,
    }).not.toBeNull();
    let sensexOverviewPrice = null;
    let sensexChartPrice = null;
    const readSensexOverviewPrice = async () => {
      const lines = (await details.innerText()).split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
      const sensexLabelIndex = lines.findIndex((line) => /^bse\s+sensex$/i.test(line));
      return sensexLabelIndex > 0 ? parseIndexPrice(lines[sensexLabelIndex - 1]) : null;
    };
    const readSensexChartPrice = async () => {
      const frame = page.frames().find((candidate) => candidate.url().startsWith('blob:https://tv.torusdigital.com/'));
      if (!frame) return null;
      const lines = (await frame.locator('.chart-container').first().innerText().catch(() => ''))
        .split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
      const closeIndex = lines.findIndex((line) => /^C$/i.test(line));
      if (closeIndex < 0) return null;
      return parseIndexPrice(lines[closeIndex + 1] || '');
    };
    await expect.poll(async () => {
      sensexOverviewPrice = await readSensexOverviewPrice();
      sensexChartPrice = await readSensexChartPrice();
      if (sensexOverviewPrice === null || sensexChartPrice === null) return false;
      const tolerance = sensexOverviewPrice * 0.0001;
      return Math.abs(sensexChartPrice - sensexOverviewPrice) <= tolerance;
    }, {
      message: 'SENSEX Chart close should match the current Overview quote within 0.01%.',
      timeout: 30_000,
    }).toBe(true);
    test.info().annotations.push({
      type: 'SENSEX Overview and Chart price comparison',
      description: `Overview ${sensexOverviewPrice}; Chart close ${sensexChartPrice}; difference ${Math.abs(sensexChartPrice - sensexOverviewPrice).toFixed(2)} points.`,
    });

    for (const section of ['Technicals', 'Options', 'Constituents']) {
      await sectionControl(section);
      if (section === 'Options') {
        const optionsText = await selectIndexOptionChain(page, 'SENSEX');
        expect(optionsText, 'SENSEX option chain must not show an LTP of 0.')
          .not.toMatch(/\bLTP\b\s*[:\-]?\s*(?:₹\s*)?0(?:\.0+)?(?![\d.])/i);
      } else {
        await expectSectionData(section);
      }
    }
  });
});
