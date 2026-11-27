// @ts-check

const { test, expect } = require('../fixtures');
const { DASHBOARD_URL } = require('../helpers/auth');

const STOCKS_URL = 'https://app.torusdigital.com/stocks';
const NSE_INDICES_URL = 'https://www.nseindia.in/market-data/live-market-indices';
const NSE_NIFTY_TRACKER_URL = 'https://www.nseindia.in/index-tracker/NIFTY%2050';
const GOOGLE_SENSEX_URL = 'https://www.google.com/finance/quote/SENSEX:INDEXBOM';
const GROWW_ADANIENT_URL = 'https://groww.in/stocks/adani-enterprises-ltd';
const VIEW = 'flutter-view';

async function enableFlutterAccessibility(page) {
  const enableButton = page.getByRole('button', { name: /enable accessibility/i });
  if (await enableButton.count()) {
    await enableButton.evaluate((button) => button.click());
    await expect(enableButton).toBeHidden();
  }
}

async function gotoWithNetworkRetry(page, url) {
  for (let attempt = 1; attempt <= 3; attempt += 1) {
    try {
      await page.goto(url, { waitUntil: 'commit', timeout: 30_000 });
      return;
    } catch (error) {
      const transientNavigationError =
        /ERR_NETWORK_CHANGED|ERR_QUIC_PROTOCOL_ERROR|ERR_HTTP2_PROTOCOL_ERROR|ERR_CONNECTION_RESET/.test(String(error));
      if (!transientNavigationError || attempt === 3) throw error;
      await page.waitForTimeout(attempt * 1_000);
    }
  }
}

async function openStocks(page) {
  if (page.url() !== DASHBOARD_URL) {
    await page.goto(DASHBOARD_URL, { waitUntil: 'commit' });
  }
  await expect(page).toHaveURL(DASHBOARD_URL);
  await expect(page.locator(VIEW)).toBeVisible({ timeout: 20_000 });
  await enableFlutterAccessibility(page);

  const stocksButton = page.getByRole('button', { name: 'Stocks', exact: true });
  await expect(stocksButton, 'Dashboard navigation should render Stocks after Flutter finishes loading.')
    .toBeVisible({ timeout: 15_000 });
  await stocksButton.click();

  await expect(page).toHaveURL(STOCKS_URL);
  await expect(page).toHaveTitle(/stocks?/i);
  await expect(page.locator(VIEW)).toBeVisible();
  await expect(page.locator(`${VIEW} canvas`)).toBeVisible();
  await enableFlutterAccessibility(page);
}

function parseIndexPrice(value) {
  const normalized = value.trim().replace(/[₹,\s]/g, '');
  if (!/^\d{4,6}(?:\.\d{1,2})?$/.test(normalized)) return null;
  const price = Number(normalized);
  return Number.isFinite(price) && price >= 1_000 && price <= 100_000 ? price : null;
}

function isRegularNseMarketHours(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  const weekday = !['Sat', 'Sun'].includes(values.weekday);
  const minutes = Number(values.hour) * 60 + Number(values.minute);
  return weekday && minutes >= 9 * 60 + 15 && minutes < 15 * 60 + 30;
}

async function readNiftyPrice(page, sourceName) {
  const readPrice = () => page.locator('table tr').evaluateAll((rows) => {
    const normalize = (value) => value.replace(/\s+/g, ' ').trim().toLowerCase();
    const parsePrice = (value) => {
      const normalized = value.trim().replace(/[₹,\s]/g, '');
      if (!/^\d{4,6}(?:\.\d{1,2})?$/.test(normalized)) return null;
      const price = Number(normalized);
      return Number.isFinite(price) && price >= 1_000 && price <= 100_000 ? price : null;
    };

    for (const row of rows) {
      const cells = [...row.querySelectorAll('th, td')];
      const indexColumn = cells.findIndex((cell) => /^nifty\s*50$/.test(normalize(cell.innerText)));
      if (indexColumn < 0) continue;

      const table = row.closest('table');
      const headers = [...(table?.querySelectorAll('thead tr:last-child th, thead tr:last-child td') || [])]
        .map((cell) => normalize(cell.innerText));
      const lastColumn = headers.findIndex((header) => /^(last|last price|current value)$/.test(header));
      const valueColumn = lastColumn >= 0 ? lastColumn : indexColumn + 1;
      if (valueColumn <= indexColumn || valueColumn >= cells.length) continue;
      const price = parsePrice(cells[valueColumn].innerText);
      if (price !== null) return price;
    }
    return null;
  });

  await expect.poll(readPrice, {
    message: `${sourceName} should display a NIFTY 50 price.`,
    timeout: 30_000,
  }).not.toBeNull();
  return readPrice();
}

const INDEX_METRICS = ['open', 'high', 'low', 'weekHigh', 'weekLow'];
const STOCK_OHLC_METRICS = ['open', 'high', 'low', 'close', 'weekHigh', 'weekLow'];

function parseIndexMetricsFromText(text) {
  const lines = text.split(/\r?\n/).map((line) => line.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const labelPatterns = {
    open: /^open(?:\s+price)?$/i,
    high: /^(?:(?:today|day)(?:['’]s)?\s+)?high$/i,
    low: /^(?:(?:today|day)(?:['’]s)?\s+)?low$/i,
    close: /^(?:(?:previous|prev\.?)\s*)?close(?:\s+price)?$/i,
    weekHigh: /^(?:52\s*[- ]?(?:week|wk)|52w|year)\s+high$/i,
    weekLow: /^(?:52\s*[- ]?(?:week|wk)|52w|year)\s+low$/i,
  };
  const values = {};
  const detailMetrics = Object.keys(labelPatterns);
  const metricForLine = (line) => detailMetrics.find((key) => labelPatterns[key].test(line));

  for (let index = 0; index < lines.length; index += 1) {
    const metric = metricForLine(lines[index]);
    if (!metric || values[metric] !== undefined) continue;

    let labelStart = index;
    while (metricForLine(lines[labelStart - 1])) labelStart -= 1;
    let labelCount = 0;
    while (metricForLine(lines[labelStart + labelCount])) labelCount += 1;
    const labelOffset = index - labelStart;
    const candidates = labelCount > 1
      ? [lines[labelStart + labelCount + labelOffset]]
      : [lines[index].replace(labelPatterns[metric], ''), ...lines.slice(index + 1, index + 5)];
    for (const candidate of candidates) {
      if (/^(?:n\/?a|na|--?)$/i.test(candidate?.trim() || '')) break;
      if (metricForLine(candidate || '')) break;
      const match = candidate?.match(/₹?\s*([\d,]+(?:\.\d{1,2})?)/);
      const value = match ? parseIndexPrice(match[1]) : null;
      if (value !== null) {
        values[metric] = value;
        break;
      }
    }
  }
  return values;
}

function parseGrowwAdaniMetrics(text) {
  const lines = text.split(/\r?\n/).map((line) => line.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const labels = {
    open: /^open\s+price$/i,
    high: /^(?:(?:today|day)(?:['’]s)?\s+)?high$/i,
    low: /^(?:(?:today|day)(?:['’]s)?\s+)?low$/i,
    close: /^(?:(?:previous|prev\.?)\s*close(?:\s+price)?|close(?:\s+price)?)$/i,
    weekHigh: /^(?:52\s*[- ]?(?:week|wk)|52w|year)\s+high$/i,
    weekLow: /^(?:52\s*[- ]?(?:week|wk)|52w|year)\s+low$/i,
  };
  const metricForLine = (line) => Object.entries(labels).find(([, pattern]) => pattern.test(line))?.[0];
  const metrics = {};

  for (let index = 0; index < lines.length; index += 1) {
    const metric = metricForLine(lines[index]);
    if (!metric || metrics[metric] !== undefined) continue;
    for (const candidate of lines.slice(index + 1, index + 4)) {
      if (metricForLine(candidate)) break;
      const match = candidate.match(/₹?\s*([\d,]+(?:\.\d{1,2})?)/);
      const value = match ? parseIndexPrice(match[1]) : null;
      if (value !== null) {
        metrics[metric] = value;
        break;
      }
    }
  }
  return metrics;
}

async function readGrowwAdaniMetrics(page) {
  let latestMetrics = {};
  await expect.poll(async () => {
    latestMetrics = parseGrowwAdaniMetrics(await page.locator('body').innerText());
    return STOCK_OHLC_METRICS.every((metric) => latestMetrics[metric] !== undefined);
  }, {
    message: 'Groww ADANIENT page should show Open, High, Low, Previous Close, and 52-week High/Low.',
    timeout: 30_000,
  }).toBe(true);
  return latestMetrics;
}

async function readAdanientFlutterMetrics(details) {
  const entries = await details.locator('flt-semantics').evaluateAll((nodes) => nodes
    .filter((node) => ![...node.children].some((child) => child.tagName === 'FLT-SEMANTICS'))
    .map((node) => {
      const bounds = node.getBoundingClientRect();
      return {
        text: node.innerText.replace(/\s+/g, ' ').trim(),
        left: bounds.left,
        top: bounds.top,
        width: bounds.width,
        height: bounds.height,
      };
    })
    .filter(({ text }) => text));

  const labelPatterns = {
    open: /^open(?:\s+price)?$/i,
    high: /^(?:(?:today|day)(?:['’]s)?\s+)?high$/i,
    low: /^(?:(?:today|day)(?:['’]s)?\s+)?low$/i,
    close: /^(?:previous\s+close|prev\.?(?:\s*)close)$/i,
    weekHigh: /^(?:52\s*[- ]?(?:week|wk)|52w|year)\s+high$/i,
    weekLow: /^(?:52\s*[- ]?(?:week|wk)|52w|year)\s+low$/i,
  };
  const parsePrice = (text) => {
    const normalized = text.replace(/[₹,\s]/g, '');
    if (!/^\d{1,6}(?:\.\d{1,2})?$/.test(normalized)) return null;
    const value = Number(normalized);
    return Number.isFinite(value) && value >= 1_000 && value <= 100_000 ? value : null;
  };
  const metrics = {};

  for (const [metric, pattern] of Object.entries(labelPatterns)) {
    const label = entries.find((entry) => pattern.test(entry.text));
    if (!label) continue;
    const labelCenter = label.left + label.width / 2;
    const candidates = entries.map((entry) => ({
      ...entry,
      value: parsePrice(entry.text),
      verticalGap: entry.top - (label.top + label.height),
      horizontalGap: Math.abs(entry.left + entry.width / 2 - labelCenter),
    })).filter((entry) => entry.value !== null && entry.verticalGap >= -2 && entry.verticalGap <= 28);
    candidates.sort((left, right) =>
      left.horizontalGap - right.horizontalGap || left.verticalGap - right.verticalGap);
    if (candidates[0]) metrics[metric] = candidates[0].value;
  }
  return metrics;
}

function compareAdaniMetrics(stocksMetrics, growwMetrics) {
  const mismatches = STOCK_OHLC_METRICS
    .filter((metric) => Number(stocksMetrics[metric].toFixed(2)) !== Number(growwMetrics[metric].toFixed(2)))
    .map((metric) => `ADANIENT ${metric}: Stocks ${stocksMetrics[metric]}, Groww ${growwMetrics[metric]}`);
  expect(mismatches, 'ADANIENT OHLC and 52-week values in Stocks should match Groww.').toEqual([]);
  test.info().annotations.push({
    type: 'ADANIENT Groww data comparison',
    description: `Matched: ${STOCK_OHLC_METRICS.map((metric) => `${metric} ${stocksMetrics[metric]}`).join('; ')}.`,
  });
}

const EQUITY_OVERVIEW_METRICS = {
  currentValue: /^current\s*value$/i,
  investedValue: /^invested\s*value$/i,
  unrealizedPL: /^(?:unreali[sz]ed\s*(?:p\s*\/\s*l|p\s*&\s*l|profit\s*(?:&|and)\s*loss)|total\s*p\s*[&/]\s*l)$/i,
  todayPL: /^today(?:['’]s)?\s*(?:p\s*\/\s*l|p\s*&\s*l|profit\s*(?:&|and)\s*loss)$/i,
  xirr: /^xirr$/i,
};
const STOCKS_CARD_COMPARISON_METRICS = ['currentValue', 'investedValue', 'unrealizedPL', 'todayPL'];

function parseEquityMetricNumber(value) {
  if (value.includes('%')) return undefined;
  const match = value.match(/(-?)\s*₹?\s*([\d,]+(?:\.\d{1,2})?)\s*(%?)/);
  if (!match) return undefined;
  const number = Number(match[2].replace(/,/g, '')) * (match[1] ? -1 : 1);
  return Number.isFinite(number) ? number : undefined;
}

function parseEquityOverviewMetrics(text) {
  const lines = text.split(/\r?\n/).map((line) => line.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const metrics = {};
  const inlineValuePatterns = {
    currentValue: /current\s*value\s*[:\-]?\s*(?:₹\s*)?(-?\s*[\d,]+(?:\.\d{1,2})?)/i,
    investedValue: /invested\s*value\s*[:\-]?\s*(?:₹\s*)?(-?\s*[\d,]+(?:\.\d{1,2})?)/i,
    unrealizedPL: /(?:unreali[sz]ed\s*(?:p\s*\/\s*l|p\s*&\s*l|profit\s*(?:&|and)\s*loss)|total\s*p\s*[&/]\s*l)\s*[:\-]?\s*(?:₹\s*)?(-?\s*[\d,]+(?:\.\d{1,2})?)/i,
    todayPL: /today(?:['’]s)?\s*(?:p\s*\/\s*l|p\s*&\s*l|profit\s*(?:&|and)\s*loss)\s*[:\-]?\s*(?:₹\s*)?(-?\s*[\d,]+(?:\.\d{1,2})?)/i,
  };
  for (const [key, pattern] of Object.entries(inlineValuePatterns)) {
    for (const line of lines) {
      const match = line.match(pattern);
      if (match) {
        metrics[key] = parseEquityMetricNumber(match[1]);
        break;
      }
    }
  }
  const metricForLine = (line) => Object.entries(EQUITY_OVERVIEW_METRICS)
    .find(([, pattern]) => pattern.test(line))?.[0];
  for (const [key, pattern] of Object.entries(EQUITY_OVERVIEW_METRICS)) {
    if (metrics[key] !== undefined) continue;
    const labelIndex = lines.findIndex((line) => pattern.test(line));
    if (labelIndex < 0) continue;
    const inline = lines[labelIndex].replace(pattern, '').trim();
    let labelStart = labelIndex;
    while (metricForLine(lines[labelStart - 1] || '')) labelStart -= 1;
    let labelCount = 0;
    while (metricForLine(lines[labelStart + labelCount] || '')) labelCount += 1;
    const labelOffset = labelIndex - labelStart;
    const candidates = labelCount > 1
      ? lines.slice(labelStart + labelCount + labelOffset, labelStart + labelCount + labelOffset + 3)
      : [inline, ...lines.slice(labelIndex + 1, labelIndex + 4)];
    for (const candidate of candidates) {
      if (!candidate || Object.values(EQUITY_OVERVIEW_METRICS).some((other) => other.test(candidate))) break;
      const value = parseEquityMetricNumber(candidate);
      if (value !== undefined) {
        metrics[key] = value;
        break;
      }
    }
  }
  return metrics;
}

async function readDashboardStocksCardMetrics(page) {
  const stocksCard = page.getByRole('button', { name: /^Stocks\s+Current Value\b/i }).last();
  if (!(await stocksCard.isVisible().catch(() => false))) return {};
  const cardText = (await stocksCard.getAttribute('aria-label')) || await stocksCard.innerText();
  return parseEquityOverviewMetrics(cardText);
}

async function readStocksIndexMetrics(page, indexName) {
  const details = page.getByRole('group', { name: /stockdetails/i });
  await expect(details, `Selecting ${indexName} should open its index details panel.`).toBeVisible();
  let latestMetrics = {};
  await expect.poll(async () => {
    latestMetrics = parseIndexMetricsFromText(await details.innerText());
    return INDEX_METRICS.every((metric) => latestMetrics[metric] !== undefined);
  }, {
    message: `The ${indexName} details panel should show Open, High, Low, 52-week High, and 52-week Low.`,
    timeout: 20_000,
  }).toBe(true);
  return latestMetrics;
}

function readNseLabeledMetric(lines, label) {
  const index = lines.findIndex((line) => new RegExp(`^${label}$`, 'i').test(line));
  if (index < 0) return undefined;
  for (const candidate of lines.slice(index + 1, index + 4)) {
    if (/^(?:low|high|open|intraday|52\s*week|returns)$/i.test(candidate)) break;
    const match = candidate.match(/₹?\s*([\d,]+(?:\.\d{1,2})?)/);
    const value = match ? parseIndexPrice(match[1]) : null;
    if (value !== null) return value;
  }
  return undefined;
}

async function readNseTrackerNiftyMetrics(page) {
  let latestMetrics = {};
  await expect.poll(async () => {
    const lines = (await page.locator('body').innerText()).split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    const openIndex = lines.findIndex((line) => /^open$/i.test(line));
    const weekStart = lines.findIndex((line) => /^52\s*week$/i.test(line));
    const intradayStart = lines.findIndex((line) => /^intraday$/i.test(line));
    const returnsStart = lines.findIndex((line, index) => index > intradayStart && /^returns$/i.test(line));
    const weekLines = weekStart >= 0 && intradayStart > weekStart ? lines.slice(weekStart + 1, intradayStart) : [];
    const intradayLines = intradayStart >= 0
      ? lines.slice(intradayStart + 1, returnsStart >= 0 ? returnsStart : undefined)
      : [];

    latestMetrics = {
      open: openIndex >= 0 ? readNseLabeledMetric(lines.slice(openIndex, openIndex + 2), 'Open') : undefined,
      high: readNseLabeledMetric(intradayLines, 'High'),
      low: readNseLabeledMetric(intradayLines, 'Low'),
      weekHigh: readNseLabeledMetric(weekLines, 'High'),
      weekLow: readNseLabeledMetric(weekLines, 'Low'),
    };
    return INDEX_METRICS.every((metric) => latestMetrics[metric] !== undefined);
  }, {
    message: 'NSE NIFTY 50 tracker should show Open, Intraday High, Intraday Low, 52-week High, and 52-week Low.',
    timeout: 30_000,
  }).toBe(true);
  return latestMetrics;
}

function compareNiftyMetrics(stockMetrics, nseMetrics) {
  for (const metric of INDEX_METRICS) {
    expect(
      Number(stockMetrics[metric].toFixed(2)),
      `NIFTY ${metric} in Stocks should match NSE (Stocks ${stockMetrics[metric]}; NSE ${nseMetrics[metric]}).`,
    ).toBe(Number(nseMetrics[metric].toFixed(2)));
  }
  test.info().annotations.push({
    type: 'NIFTY index data comparison',
    description: `All fields matched: ${INDEX_METRICS.map((metric) => `${metric} Stocks ${stockMetrics[metric]} / NSE ${nseMetrics[metric]}`).join('; ')}.`,
  });
}

async function readGoogleSensexMetrics(page) {
  let latestMetrics = {};
  await expect.poll(async () => {
    latestMetrics = parseIndexMetricsFromText(await page.locator('body').innerText());
    return INDEX_METRICS.every((metric) => latestMetrics[metric] !== undefined);
  }, {
    message: 'Google Finance SENSEX should show Open, High, Low, 52-week High, and 52-week Low.',
    timeout: 30_000,
  }).toBe(true);
  return latestMetrics;
}

function compareSensexMetrics(stockMetrics, googleMetrics) {
  for (const metric of INDEX_METRICS) {
    expect(
      Number(stockMetrics[metric].toFixed(2)),
      `SENSEX ${metric} in Stocks should match Google Finance (Stocks ${stockMetrics[metric]}; Google Finance ${googleMetrics[metric]}).`,
    ).toBe(Number(googleMetrics[metric].toFixed(2)));
  }
  test.info().annotations.push({
    type: 'SENSEX Google Finance index data comparison',
    description: `All fields matched: ${INDEX_METRICS.map((metric) => `${metric} Stocks ${stockMetrics[metric]} / Google Finance ${googleMetrics[metric]}`).join('; ')}.`,
  });
}

function compareStocksEquityOverview(dashboardMetrics, equityMetrics) {
  for (const metric of STOCKS_CARD_COMPARISON_METRICS) {
    expect(
      dashboardMetrics[metric],
      `The dashboard Stocks card should show ${metric}.`,
    ).toBeDefined();
    expect(
      equityMetrics[metric],
      `Portfolio Equity overview should show ${metric}.`,
    ).toBeDefined();
  }

  const mismatches = STOCKS_CARD_COMPARISON_METRICS
    .filter((metric) => Number(equityMetrics[metric].toFixed(2)) !== Number(dashboardMetrics[metric].toFixed(2)))
    .map((metric) => `${metric}: dashboard ${dashboardMetrics[metric]}, Equity Overview ${equityMetrics[metric]}`);
  expect(mismatches, 'Dashboard Stocks card and Portfolio Equity Overview should match on all four metrics.')
    .toEqual([]);
  test.info().annotations.push({
    type: 'Stocks Equity overview comparison',
    description: `Matched dashboard Stocks card on ${STOCKS_CARD_COMPARISON_METRICS.join(', ')}: ${STOCKS_CARD_COMPARISON_METRICS.map((metric) => `${metric} ${equityMetrics[metric]}`).join('; ')}.`,
  });
}

async function readTopIndexPrice(page, indexName) {
  const label = indexName === 'NIFTY' ? /^NIFTY(?:\s+50)?\s+/i : /^SENSEX\s+/i;
  const indexButton = page.getByRole('button', { name: label }).first();
  await expect(indexButton, `Stocks should show ${indexName} in the top index ribbon.`).toBeVisible();
  const readPrice = async () => {
    const text = await indexButton.evaluate((button) => button.getAttribute('aria-label') || button.innerText);
    const quoteText = text.replace(label, ' ');
    const quote = quoteText.match(/\b(?:\d{1,3}(?:,\d{2,3})+|\d{4,6})(?:\.\d{1,2})?\b/);
    return quote ? parseIndexPrice(quote[0]) : null;
  };
  await expect.poll(readPrice, {
    message: `The top ${indexName} ribbon quote should load as a valid index price.`,
    timeout: 20_000,
  }).not.toBeNull();
  return readPrice();
}

async function readGoogleSensexPrice(page) {
  const readPrice = async () => {
    const lines = (await page.locator('body').innerText()).split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
    const labelIndex = lines.findIndex((line) => /^BSE SENSEX$/i.test(line));
    if (labelIndex < 0) return null;
    for (const candidate of lines.slice(labelIndex + 1, labelIndex + 5)) {
      const price = parseIndexPrice(candidate);
      if (price !== null) return price;
    }
    return null;
  };
  await expect.poll(readPrice, {
    message: 'Google Finance should show a valid BSE SENSEX quote.',
    timeout: 30_000,
  }).not.toBeNull();
  return readPrice();
}

function recordQuoteComparison(indexName, stockQuote, exchangeQuote, exchangeName) {
  if (isRegularNseMarketHours()) {
    test.info().annotations.push({
      type: `${indexName} price comparison`,
      description: `Market hours: comparison recorded without asserting equality (Stocks ${stockQuote}; ${exchangeName} ${exchangeQuote}).`,
    });
    return;
  }

  expect(
    Number(stockQuote.toFixed(2)),
    `Off-hours ${indexName} price in Stocks should equal ${exchangeName} (Stocks ${stockQuote}; ${exchangeName} ${exchangeQuote}).`,
  ).toBe(Number(exchangeQuote.toFixed(2)));
  test.info().annotations.push({
    type: `${indexName} price comparison`,
    description: `Off-hours prices matched: Stocks ${stockQuote}; ${exchangeName} ${exchangeQuote}.`,
  });
}

async function verifyTradingViewMpinIfPrompted(page) {
  const heading = page.getByRole('heading', { name: 'Enter MPIN', exact: true });
  await heading.waitFor({ state: 'visible', timeout: 3_000 }).catch(() => {});
  if (!(await heading.isVisible().catch(() => false))) return;

  const digits = page.getByRole('textbox', { name: 'Enter MPIN digit' });
  await expect(digits).toHaveCount(4);
  for (const [index, digit] of [...'8888'].entries()) {
    await digits.nth(index).fill(digit);
  }
  await page.getByRole('button', { name: 'Verify MPIN', exact: true }).click();
  await expect(heading).toBeHidden();
}

test.describe('Stocks section', () => {
  test.setTimeout(90_000);

  test('Stocks opens from dashboard navigation', async ({ dashboardPage: page }) => {
    await openStocks(page);
  });

  test('Stocks page remains available after refresh', async ({ dashboardPage: page }) => {
    await openStocks(page);

    await page.reload({ waitUntil: 'commit' });

    await expect(page).toHaveURL(STOCKS_URL);
    await expect(page).toHaveTitle(/stocks?/i);
    await expect(page.locator(VIEW)).toBeVisible();
    await expect(page.locator(`${VIEW} canvas`)).toBeVisible();
  });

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
    const bounds = await view.boundingBox();
    if (!bounds) throw new Error('Stocks Flutter view is not visible.');
    await view.click({ position: { x: bounds.width * 0.44, y: bounds.height * 0.23 } });
    await expect(page.locator('body')).toContainText(/Equity/i);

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

  test('Top NIFTY ribbon quote matches NSE outside regular market hours', async ({ dashboardPage: page }) => {
    test.setTimeout(90_000);
    await openStocks(page);

    const stockQuote = await readTopIndexPrice(page, 'NIFTY');

    const nsePage = await page.context().newPage();
    try {
      await nsePage.goto(NSE_INDICES_URL, { waitUntil: 'domcontentloaded' });
      await expect(nsePage).toHaveURL(NSE_INDICES_URL);
      const nseQuote = await readNiftyPrice(nsePage, 'NSE live indices');
      recordQuoteComparison('NIFTY', stockQuote, nseQuote, 'NSE');
    } finally {
      await nsePage.close().catch(() => {});
    }
  });

  test('Top SENSEX ribbon quote matches Google Finance outside regular market hours', async ({ dashboardPage: page }) => {
    test.setTimeout(90_000);
    await openStocks(page);

    const stockQuote = await readTopIndexPrice(page, 'SENSEX');
    const googleContext = await page.context().browser().newContext();
    const googlePage = await googleContext.newPage();
    try {
      await gotoWithNetworkRetry(googlePage, GOOGLE_SENSEX_URL);
      const googleQuote = await readGoogleSensexPrice(googlePage);
      recordQuoteComparison('SENSEX', stockQuote, googleQuote, 'Google Finance');
    } finally {
      await googleContext.close().catch(() => {});
    }
  });

  test('SENSEX index details match Google Finance Open, High, Low, and 52-week range', async ({ dashboardPage: page }) => {
    test.setTimeout(90_000);
    await openStocks(page);

    const sensexIndex = page.getByRole('button', { name: /^SENSEX\s+[\d,]+(?:\.\d+)?/i }).first();
    await expect(sensexIndex, 'Stocks should show SENSEX in the top index navigation.').toBeVisible();
    await sensexIndex.click();
    await expect(page).toHaveURL(STOCKS_URL);
    await expect(page.locator(`${VIEW} canvas`)).toBeVisible();
    const stockMetrics = await readStocksIndexMetrics(page, 'SENSEX');
    await test.info().attach('Stocks SENSEX index details', {
      body: await page.screenshot({ animations: 'disabled' }),
      contentType: 'image/png',
    });

    const googleContext = await page.context().browser().newContext();
    const googlePage = await googleContext.newPage();
    try {
      await gotoWithNetworkRetry(googlePage, GOOGLE_SENSEX_URL);
      await expect(googlePage.locator('body')).toContainText(/BSE SENSEX/i);
      const googleMetrics = await readGoogleSensexMetrics(googlePage);
      await test.info().attach('Google Finance SENSEX reference data', {
        body: Buffer.from(JSON.stringify(googleMetrics, null, 2)),
        contentType: 'application/json',
      });
      compareSensexMetrics(stockMetrics, googleMetrics);
    } finally {
      await googleContext.close().catch(() => {});
    }
  });

  test('NIFTY index details match NSE Open, High, Low, and 52-week range', async ({ dashboardPage: page }) => {
    test.setTimeout(90_000);
    await openStocks(page);

    const niftyIndex = page.getByRole('button', { name: /^NIFTY\s+[\d,]+(?:\.\d+)?/i }).first();
    await expect(niftyIndex, 'Stocks should show NIFTY in the top index navigation.').toBeVisible();
    await niftyIndex.click();
    await expect(page).toHaveURL(STOCKS_URL);
    await expect(page.locator(`${VIEW} canvas`)).toBeVisible();
    const stockMetrics = await readStocksIndexMetrics(page, 'NIFTY');
    await test.info().attach('Stocks NIFTY index details', {
      body: await page.screenshot({ animations: 'disabled' }),
      contentType: 'image/png',
    });

    const nseContext = await page.context().browser().newContext();
    const nsePage = await nseContext.newPage();
    try {
      await gotoWithNetworkRetry(nsePage, NSE_NIFTY_TRACKER_URL);
      await expect(nsePage).toHaveURL(NSE_NIFTY_TRACKER_URL);
      await expect(nsePage.locator('body')).toContainText(/NIFTY\s*50/i);
      const nseMetrics = await readNseTrackerNiftyMetrics(nsePage);
      await test.info().attach('NSE NIFTY reference data', {
        body: Buffer.from(JSON.stringify(nseMetrics, null, 2)),
        contentType: 'application/json',
      });
      compareNiftyMetrics(stockMetrics, nseMetrics);
    } finally {
      await nseContext.close().catch(() => {});
    }
  });

  // @ts-ignore
  test('ADANIENT OHLC and 52-week values match Groww', async ({ dashboardPage: page }) => {
    test.setTimeout(120_000);
    await openStocks(page);

    const view = page.locator(VIEW);
    let bounds = await view.boundingBox();
    if (!bounds) throw new Error('Stocks Flutter view is not visible.');
    await view.click({ position: { x: bounds.width * 0.07, y: bounds.height * 0.23 } });
    await expect(page).toHaveURL(STOCKS_URL);

    const nifty50Watchlist = page.getByRole('tab', { name: /^NIFTY\s*50 tab, 50 stocks$/i });
    await expect(nifty50Watchlist, 'Watchlist should offer the NIFTY 50 list.').toBeVisible({ timeout: 15_000 });
    await nifty50Watchlist.click();
    await expect(nifty50Watchlist).toHaveAttribute('aria-selected', 'true');

    const adanientRow = page.getByRole('button', { name: /ADANIENT/i }).first();
    await expect(adanientRow, 'ADANIENT should be the first stock shown in the NIFTY 50 watchlist.').toBeVisible({ timeout: 20_000 });
    await expect(adanientRow).toContainText(/ADANIENT/i);
    await adanientRow.click();

    const stockDetails = page.getByRole('tabpanel').first();
    await expect(stockDetails, 'Selecting ADANIENT should open its stock details.').toBeVisible();
    let stocksMetrics = {};
    await expect.poll(async () => {
      stocksMetrics = await readAdanientFlutterMetrics(stockDetails);
      return STOCK_OHLC_METRICS.every((metric) => stocksMetrics[metric] !== undefined);
    }, {
      message: 'ADANIENT details should show Open, High, Low, Close, 52-week High, and 52-week Low.',
      timeout: 30_000,
    }).toBe(true);
    await expect(page.locator('body')).toContainText(/ADANIENT/i);
    await test.info().attach('ADANIENT Stocks details', {
      body: await page.screenshot({ animations: 'disabled' }),
      contentType: 'image/png',
    });

    const growwPage = await page.context().newPage();
    try {
      await gotoWithNetworkRetry(growwPage, GROWW_ADANIENT_URL);
      await expect(growwPage.locator('body')).toContainText(/ADANIENT/i);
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

  async function placeAdanientOrder(page, productType) {
    await openStocks(page);

    const view = page.locator(VIEW);
    const bounds = await view.boundingBox();
    if (!bounds) throw new Error('Stocks Flutter view is not visible.');
    await view.click({ position: { x: bounds.width * 0.07, y: bounds.height * 0.23 } });
    const nifty50Watchlist = page.getByRole('tab', { name: /^NIFTY\s*50 tab, 50 stocks$/i });
    await expect(nifty50Watchlist).toBeVisible({ timeout: 15_000 });
    await nifty50Watchlist.click();
    await expect(nifty50Watchlist).toHaveAttribute('aria-selected', 'true');

    const adanientRow = page.getByRole('button', { name: /ADANIENT/i }).first();
    await expect(adanientRow, 'ADANIENT should be listed in the NIFTY 50 watchlist.').toBeVisible({ timeout: 20_000 });
    await adanientRow.click();
    await expect(page.locator('body')).toContainText(/ADANIENT/i);

    const buyButton = page.getByRole('button', { name: /^buy$/i }).last();
    await expect(buyButton, 'ADANIENT details should provide a Buy action.').toBeVisible();
    await buyButton.click();
    const orderDialog = page.getByRole('dialog');
    await expect(orderDialog, 'Buy should open the ADANIENT order ticket.').toBeVisible();
    const productSelector = orderDialog.getByRole('textbox', { name: /Delivery.*Intraday.*MTF/i });
    await expect(productSelector, 'The order ticket product selector should finish rendering.')
      .toBeVisible({ timeout: 15_000 });
    const ticketBounds = await view.boundingBox();
    if (!ticketBounds) throw new Error('Stocks Flutter view is not visible.');
    // The order ticket product selectors are rendered in Flutter's canvas,
    // without separate accessible buttons.
    const productTypePositions = { Delivery: 0.354, Intraday: 0.423, MTF: 0.486 };
    const productTypeX = productTypePositions[productType];
    if (productTypeX === undefined) throw new Error(`Unsupported ADANIENT product type: ${productType}`);
    const ticketBeforeProductSelection = await view.screenshot();
    await view.click({ position: { x: ticketBounds.width * productTypeX, y: ticketBounds.height * 0.18 } });
    await expect.poll(async () => !(await view.screenshot()).equals(ticketBeforeProductSelection), {
      message: `Selecting ${productType} should visibly update the ADANIENT order ticket.`,
      timeout: 5_000,
    }).toBe(true);

    const nseOption = orderDialog.getByRole('button', { name: /NSE Toggle Button.*Selected/i });
    await expect(nseOption, 'NSE should be selected for the order.').toBeVisible();
    let displayedNsePrice = null;
    let nseOptionText = '';
    await expect.poll(async () => {
      nseOptionText = await nseOption.evaluate((button) => button.getAttribute('aria-label') || button.innerText);
      displayedNsePrice = nseOptionText.match(/\bPrice\s*₹?\s*([\d,]+(?:\.\d{1,2})?)/i)?.[1] || null;
      return displayedNsePrice;
    }, {
      message: 'Wait for the NSE quote to load before submitting the limit order.',
      timeout: 30_000,
    }).not.toBeNull();
    const limitPrice = displayedNsePrice.replace(/,/g, '');
    await view.click({ position: { x: ticketBounds.width * 0.345, y: ticketBounds.height * 0.389 } });
    const priceField = orderDialog.getByRole('textbox').last();
    await expect(priceField, 'The limit price field should be available after unchecking Market Price.')
      .toBeVisible();
    await priceField.fill(limitPrice);
    await expect(orderDialog, 'Use the displayed NSE quote as the limit price.')
      .not.toContainText(/Please enter a valid price/i);
    await test.info().attach('ADANIENT order form before submit', {
      body: await page.screenshot({ animations: 'disabled' }),
      contentType: 'image/png',
    });

    await orderDialog.getByRole('button', { name: /^buy$/i }).last().click();
    const confirmButton = page.getByRole('button', { name: /^confirm$/i }).last();
    const goToOrders = page.getByRole('button', { name: /go to orders/i }).last();
    // The app may show an extra AMO confirmation for a closed-market order,
    // but some order flows submit directly after Buy. Handle the dialog when
    // it appears, then rely on the order confirmation below as the outcome.
    const nextStep = await Promise.race([
      confirmButton.waitFor({ state: 'visible', timeout: 30_000 }).then(() => 'AMO confirmation'),
      goToOrders.waitFor({ state: 'visible', timeout: 30_000 }).then(() => 'order placed'),
    ]);
    if (nextStep === 'AMO confirmation') {
      await confirmButton.click();
      await expect(goToOrders, 'The order should be placed after confirming the AMO prompt.')
        .toBeVisible({ timeout: 30_000 });
    }

    await expect(goToOrders, 'The order-placed confirmation should provide Go to Orders.')
      .toBeVisible({ timeout: 30_000 });
    await goToOrders.click();

    // Go to Orders opens the Portfolio page with Positions selected. Switch to
    // its separate Orders tab before checking the newly submitted order.
    const ordersTab = page.getByRole('button', { name: /^Orders(?:\s*\(\d+\))?$/i }).last();
    await expect(ordersTab, 'Portfolio should provide its Orders tab.').toBeVisible({ timeout: 15_000 });
    await ordersTab.click();

    const pendingAdanientOrder = page.getByRole('button', {
      name: /^Name ADANIENT Quantity 0 of 1 Avg Price .* Status Pending$/i,
    }).first();
    await expect(pendingAdanientOrder, 'The new ADANIENT order should appear as one pending share.')
      .toBeVisible({ timeout: 20_000 });
    // The product sublabel is visible in the Orders screenshot, but Flutter
    // omits it from the accessible button text used by this locator.
    await test.info().attach('ADANIENT order in Orders book', {
      body: await page.screenshot({ animations: 'disabled' }),
      contentType: 'image/png',
    });

    const modifyButton = pendingAdanientOrder.getByRole('button', { name: /^modify$/i });
    await expect(modifyButton, `The pending ${productType} order should expose Modify.`).toBeVisible();
    await modifyButton.click();
    const modifyDialog = page.getByRole('dialog').last();
    await expect(modifyDialog, `Modify should open the ${productType} order ticket.`).toBeVisible();

    const ticketBeforeQuantityChange = await view.screenshot();
    const modifyTicketBounds = await view.boundingBox();
    if (!modifyTicketBounds) throw new Error('Stocks Flutter view is not visible.');
    // The quantity increment control is painted in Flutter's order ticket.
    await view.click({ position: { x: modifyTicketBounds.width * 0.65, y: modifyTicketBounds.height * 0.292 } });
    await expect.poll(async () => !(await view.screenshot()).equals(ticketBeforeQuantityChange), {
      message: `Changing ${productType} quantity from one to two should update the order ticket.`,
      timeout: 5_000,
    }).toBe(true);

    const submitModification = modifyDialog.getByRole('button', { name: /^modify(?: order)?$/i }).last();
    await expect(submitModification, 'The modified order ticket should expose a Modify action.').toBeEnabled();
    await submitModification.click();

    const updatedAdanientOrders = page.getByRole('button', {
      name: /^Name ADANIENT Quantity 0 of 2 Avg Price .* Status Pending$/i,
    });
    const previousQuantityTwoCount = await updatedAdanientOrders.count();
    const modifyConfirmButton = page.getByRole('button', { name: /^confirm$/i }).last();
    const modifySuccessButton = page.getByRole('button', { name: /^go to orders$/i }).last();
    const modificationOutcome = await Promise.race([
      modifyConfirmButton.waitFor({ state: 'visible', timeout: 30_000 }).then(() => 'confirm'),
      modifySuccessButton.waitFor({ state: 'visible', timeout: 30_000 }).then(() => 'modified'),
    ]);
    if (modificationOutcome === 'confirm') {
      await modifyConfirmButton.click();
      await expect(modifySuccessButton, 'The app should confirm the order modification.')
        .toBeVisible({ timeout: 30_000 });
    }
    await expect(modifySuccessButton, 'The app should show an Order modified confirmation.')
      .toBeVisible({ timeout: 30_000 });
    await modifySuccessButton.click();
    await expect.poll(() => updatedAdanientOrders.count(), {
      message: `The pending ${productType} order quantity should update from one to two.`,
      timeout: 30_000,
    }).toBeGreaterThan(previousQuantityTwoCount);
    await test.info().attach(`${productType} ADANIENT order modified to quantity 2`, {
      body: await page.screenshot({ animations: 'disabled' }),
      contentType: 'image/png',
    });
  }

  test('delivery order placement and quantity modification', async ({ dashboardPage: page }) => {
    test.setTimeout(180_000);
    await placeAdanientOrder(page, 'Delivery');
  });

  test('intraday order placement and quantity modification', async ({ dashboardPage: page }) => {
    test.setTimeout(180_000);
    await placeAdanientOrder(page, 'Intraday');
  });

  test('MTF order placement and quantity modification', async ({ dashboardPage: page }) => {
    test.setTimeout(180_000);
    await placeAdanientOrder(page, 'MTF');
  });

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
        chartFrame.locator('canvas[aria-label^="Chart for NSE:NIFTY,"]'),
        'The Trading View chart should show the NSE NIFTY index (not an option contract).',
      ).toBeVisible({ timeout: 15_000 });
    } finally {
      await tradingViewTab.close().catch(() => {});
    }
  });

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
