// @ts-check

const { test, expect } = require('../../fixtures');
const {
  STOCKS_URL,
  VIEW,
  enableFlutterAccessibility,
  gotoWithNetworkRetry,
  openStocks,
  closeStockSearchOverlayIfOpen,
} = require('../../pages/stocks-page');

const NSE_INDICES_URL = 'https://www.nseindia.in/market-data/live-market-indices';
const NSE_NIFTY_TRACKER_URL = 'https://www.nseindia.in/index-tracker/NIFTY%2050';
const MONEYCONTROL_SENSEX_URL = 'https://www.moneycontrol.com/indian-indices/sensex-4.html';
const GROWW_ADANIENT_URL = 'https://groww.in/stocks/adani-enterprises-ltd';
const GROWW_SENSEX_URL = 'https://groww.in/indices/sp-bse-sensex';
const MONEYCONTROL_MARKETS_URL = 'https://www.moneycontrol.com/markets/indian-indices/live-markets';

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

function isOrderFundsCheckWindow(date = new Date()) {
  const parts = new Intl.DateTimeFormat('en-IN', {
    timeZone: 'Asia/Kolkata',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(date);
  const values = Object.fromEntries(parts.map(({ type, value }) => [type, value]));
  const minutes = Number(values.hour) * 60 + Number(values.minute);
  return minutes >= 9 * 60 && minutes < 16 * 60;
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

async function readMoneycontrolIndexQuote(page, indexName) {
  const quote = async () => {
    const tableQuote = await page.locator('table tr').evaluateAll((rows, target) => {
    const normalize = (value) => value.replace(/\s+/g, ' ').trim().toLowerCase();
    for (const row of rows) {
      const cells = [...row.querySelectorAll('th, td')].map((cell) => normalize(cell.innerText));
      const name = cells[0] || '';
      const matches = target === 'NIFTY'
        ? /^nifty\s*50$/.test(name)
        : /^(?:bse\s+)?sensex$/.test(name);
      if (!matches) continue;
      const value = Number((cells[1] || '').replace(/[₹,\s]/g, ''));
      if (Number.isFinite(value) && value >= 1_000 && value <= 100_000) return value;
    }
    return null;
    }, indexName);
    if (tableQuote !== null) return tableQuote;

    // Moneycontrol sometimes renders its index strip as generic elements
    // instead of a table. Read the quote adjacent to the exact index label.
    return page.locator('body').evaluate((body, target) => {
      const normalize = (value) => value.replace(/\s+/g, ' ').trim();
      const parsePrice = (value) => {
        const match = value.match(/[₹]?\s*([\d,]+(?:\.\d{1,2})?)/);
        if (!match) return null;
        const price = Number(match[1].replace(/,/g, ''));
        return Number.isFinite(price) && price >= 1_000 && price <= 100_000 ? price : null;
      };
      const lines = (body.innerText || '').split(/\r?\n/).map(normalize).filter(Boolean);
      const isTarget = (line) => target === 'NIFTY'
        ? /^NIFTY\s*50$/i.test(line)
        : /^(?:S&P\s+BSE\s+)?SENSEX$/i.test(line);
      for (let index = 0; index < lines.length; index += 1) {
        if (!isTarget(lines[index])) continue;
        for (const candidate of [lines[index], ...lines.slice(index + 1, index + 4)]) {
          const price = parsePrice(candidate);
          if (price !== null) return price;
        }
      }
      return null;
    }, indexName);
  };

  await expect.poll(quote, {
    message: `Moneycontrol should show a ${indexName} quote in its index table.`,
    timeout: 30_000,
  }).not.toBeNull();
  return quote();
}

async function readGrowwSensexQuote(page) {
  const readQuote = async () => page.locator('body').evaluate((body) => {
    const lines = (body.innerText || '').split(/\r?\n/).map((line) => line.replace(/\s+/g, ' ').trim());
    const parsePrice = (text) => {
      const match = text.match(/(?:^|\s)((?:\d{1,3}(?:,\d{2,3})+|\d{4,6})(?:\.\d{1,2})?)(?:\s|$)/);
      if (!match) return null;
      const value = Number(match[1].replace(/,/g, ''));
      return Number.isFinite(value) && value >= 1_000 && value <= 100_000 ? value : null;
    };
    const labelIndex = lines.findIndex((line) => /^(?:S\s*&\s*P\s+)?(?:BSE\s+)?SENSEX$/i.test(line));
    if (labelIndex < 0) return null;

    for (const line of lines.slice(labelIndex, labelIndex + 5)) {
      const quoteLine = line.replace(/^(?:S\s*&\s*P\s+)?(?:BSE\s+)?SENSEX\s*/i, '');
      const value = parsePrice(quoteLine);
      if (value !== null) return value;
    }
    return null;
  });

  await expect.poll(readQuote, {
    message: 'Groww should display a current BSE SENSEX index quote.',
    timeout: 30_000,
  }).not.toBeNull();
  return readQuote();
}

async function readMoneycontrolNiftyMetrics(page) {
  let latestMetrics = {};
  await expect.poll(async () => {
    latestMetrics = await page.locator('table tr').evaluateAll((rows) => {
      const normalize = (value) => value.replace(/\s+/g, ' ').trim().toLowerCase();
      const parseValue = (value) => {
        const match = value.match(/[₹]?\s*([\d,]+(?:\.\d{1,2})?)/);
        if (!match) return undefined;
        const parsed = Number(match[1].replace(/,/g, ''));
        return Number.isFinite(parsed) && parsed >= 1_000 && parsed <= 100_000 ? parsed : undefined;
      };
      for (const row of rows) {
        const cells = [...row.querySelectorAll('th, td')];
        if (!/^nifty\s*50$/i.test(normalize(cells[0]?.innerText || ''))) continue;
        const table = row.closest('table');
        const headers = [...(table?.querySelectorAll('thead tr:last-child th, thead tr:last-child td') || [])]
          .map((cell) => normalize(cell.innerText));
        const indexOf = (pattern) => headers.findIndex((header) => pattern.test(header));
        const field = (pattern) => {
          const index = indexOf(pattern);
          return index >= 0 ? parseValue(cells[index]?.innerText || '') : undefined;
        };
        return {
          open: field(/^open$/),
          high: field(/^high$/),
          low: field(/^low$/),
          weekHigh: field(/^52\s*(?:week|wk)\s*high$/),
          weekLow: field(/^52\s*(?:week|wk)\s*low$/),
        };
      }
      return {};
    });
    return INDEX_METRICS.every((metric) => latestMetrics[metric] !== undefined);
  }, {
    message: 'Moneycontrol NIFTY 50 table should show Open, High, Low, and 52-week range.',
    timeout: 30_000,
  }).toBe(true);
  return latestMetrics;
}

const INDEX_METRICS = ['open', 'high', 'low', 'weekHigh', 'weekLow'];
const STOCK_OHLC_METRICS = ['open', 'high', 'low', 'close', 'weekHigh', 'weekLow'];

function parseIndexMetricsFromText(text) {
  const lines = text.split(/\r?\n/)
    .flatMap((line) => line.split(/\s*\|\s*/))
    .map((line) => line.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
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

async function readGrowwAdaniMetrics(page) {
  let latestMetrics = {};
  await expect.poll(async () => {
    latestMetrics = parseIndexMetricsFromText(await page.locator('body').innerText());
    return STOCK_OHLC_METRICS.every((metric) => latestMetrics[metric] !== undefined);
  }, {
    message: 'Groww ADANIENT quote should show Open, High, Low, Previous Close, and 52-week High/Low.',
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
    .filter(({ text, width, height, left, top }) =>
      text && width > 0 && height > 0 && left >= 0 && top >= 0));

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
    })).filter((entry) => entry.value !== null && entry.verticalGap >= 0 && entry.verticalGap <= 32 && entry.horizontalGap <= 90);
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

async function selectIndexOptionChain(page, indexName) {
  const optionsPanel = page.getByRole('tabpanel').last();
  const callButton = optionsPanel.getByRole('button', { name: 'Call', exact: true });
  if (await callButton.isVisible().catch(() => false)) await callButton.click();

  // The option selector offers dated expiries. Skip today's expiry where
  // possible because the chain can be empty after the market close.
  const expiries = optionsPanel.getByRole('button', { name: /^\d{1,2}\s+[A-Za-z]{3}\s+\d{2}$/ });
  const expiryCount = await expiries.count();
  if (expiryCount > 0) await expiries.nth(expiryCount > 1 ? 1 : 0).click();

  let optionsText = '';
  await expect.poll(async () => {
    optionsText = await page.getByRole('tabpanel').last().innerText();
    return /\bLTP\b/i.test(optionsText);
  }, {
    message: `${indexName} option chain should show LTP after selecting a side and expiry.`,
    timeout: 15_000,
  }).toBe(true);
  return optionsText;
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

function compareNiftyMetrics(stockMetrics, referenceMetrics, providerName = 'Moneycontrol') {
  for (const metric of INDEX_METRICS) {
    expect(
      Number(stockMetrics[metric].toFixed(2)),
      `NIFTY ${metric} in Stocks should match ${providerName} (Stocks ${stockMetrics[metric]}; ${providerName} ${referenceMetrics[metric]}).`,
    ).toBe(Number(referenceMetrics[metric].toFixed(2)));
  }
  test.info().annotations.push({
    type: 'NIFTY index data comparison',
    description: `All fields matched: ${INDEX_METRICS.map((metric) => `${metric} Stocks ${stockMetrics[metric]} / ${providerName} ${referenceMetrics[metric]}`).join('; ')}.`,
  });
}

async function readMoneycontrolSensexMetrics(page) {
  let latestMetrics = {};
  await expect.poll(async () => {
    latestMetrics = parseIndexMetricsFromText(await page.locator('body').innerText());
    return INDEX_METRICS.every((metric) => latestMetrics[metric] !== undefined);
  }, {
    message: 'Moneycontrol SENSEX quote should show Open, High, Low, 52-week High, and 52-week Low.',
    timeout: 30_000,
  }).toBe(true);
  return latestMetrics;
}

async function readGrowwSensexMetrics(page) {
  const readGrowwWeekRange = async () => page.locator('table, [role="table"]').evaluateAll((tables) => {
    const normalize = (value) => value.replace(/\s+/g, ' ').trim().toLowerCase();
    const parseValue = (value) => {
      const match = value.match(/[₹]?\s*([\d,]+(?:\.\d{1,2})?)/);
      if (!match) return undefined;
      const parsed = Number(match[1].replace(/,/g, ''));
      return Number.isFinite(parsed) && parsed >= 1_000 && parsed <= 100_000 ? parsed : undefined;
    };

    for (const table of tables) {
      const headerRows = [...table.querySelectorAll('thead tr')];
      const headers = headerRows.length
        ? [...headerRows[headerRows.length - 1].querySelectorAll('th, td')].map((cell) => normalize(cell.innerText))
        : [...table.querySelectorAll('tr:first-child th, tr:first-child td')].map((cell) => normalize(cell.innerText));
      const highIndex = headers.findIndex((header) => /^(?:52\s*[- ]?w(?:eek)?|52w)\s*high$/.test(header));
      const lowIndex = headers.findIndex((header) => /^(?:52\s*[- ]?w(?:eek)?|52w)\s*low$/.test(header));
      if (highIndex < 0 || lowIndex < 0) continue;

      for (const row of table.querySelectorAll('tbody tr, tr')) {
        const cells = [...row.querySelectorAll('th, td')];
        const firstCell = normalize(cells[0]?.innerText || '');
        if (!/^bse\s+sensex$/.test(firstCell) && !/^sensex$/.test(firstCell)) continue;
        return {
          weekHigh: cells[highIndex] ? parseValue(cells[highIndex].innerText) : undefined,
          weekLow: cells[lowIndex] ? parseValue(cells[lowIndex].innerText) : undefined,
        };
      }
    }
    return {};
  });

  let latestMetrics = {};
  await expect.poll(async () => {
    const bodyText = await page.locator('body').innerText();
    const textMetrics = parseIndexMetricsFromText(bodyText);
    const tableMetrics = await readGrowwWeekRange();
    // Groww may render the indices grid with divs instead of a native table.
    // In that case the SENSEX row still contains its 52-week values as text.
    const lines = bodyText.split(/\r?\n/).map((line) => line.replace(/\s+/g, ' ').trim());
    let sensexRow = [];
    for (let rowIndex = 0; rowIndex < lines.length; rowIndex += 1) {
      if (!/^BSE\s+SENSEX$/i.test(lines[rowIndex])) continue;
      const values = [];
      for (let valueIndex = rowIndex + 1; valueIndex < Math.min(lines.length, rowIndex + 7); valueIndex += 1) {
        if (/^(?:NIFTY|BSE|INDIA\s+VIX)\b/i.test(lines[valueIndex])) break;
        const rowValues = lines[valueIndex].match(/[\d,]+(?:\.\d{1,2})?/g) || [];
        for (const rawValue of rowValues) {
          const value = Number(rawValue.replace(/,/g, ''));
          if (Number.isFinite(value) && value >= 1_000 && value <= 100_000) values.push(value);
        }
      }
      if (values.length >= 2) {
        sensexRow = values;
        break;
      }
    }
    latestMetrics = {
      open: textMetrics.open,
      high: textMetrics.high,
      low: textMetrics.low,
      weekHigh: tableMetrics.weekHigh ?? sensexRow.at(-2) ?? textMetrics.weekHigh,
      weekLow: tableMetrics.weekLow ?? sensexRow.at(-1) ?? textMetrics.weekLow,
      unavailableMetrics: ['high', 'low'].filter((metric) => {
        const label = metric === 'high' ? /(?:today(?:['’]s)?\s+)?high/i : /(?:today(?:['’]s)?\s+)?low/i;
        return new RegExp(`${label.source}\\s+NA`, 'i').test(bodyText);
      }),
    };
    const requiredMetrics = ['open', 'weekHigh', 'weekLow'];
    const dailyMetricsArePresentOrUnavailable = ['high', 'low'].every((metric) =>
      latestMetrics[metric] !== undefined || latestMetrics.unavailableMetrics.includes(metric));
    return requiredMetrics.every((metric) => latestMetrics[metric] !== undefined) &&
      dailyMetricsArePresentOrUnavailable;
  }, {
    message: 'Groww SENSEX should show Open and both 52-week range values; daily High/Low may be unavailable on delayed public quotes.',
    timeout: 30_000,
  }).toBe(true);
  return latestMetrics;
}

function compareSensexMetrics(stockMetrics, referenceMetrics, providerName = 'Groww') {
  const requiredMetrics = ['open', 'weekHigh', 'weekLow'];
  for (const metric of requiredMetrics) {
    expect(referenceMetrics[metric], `${providerName} must provide SENSEX ${metric}.`).toBeDefined();
  }

  for (const metric of INDEX_METRICS) {
    if (referenceMetrics[metric] === undefined) continue;
    const stockValue = Number(stockMetrics[metric].toFixed(2));
    const referenceValue = Number(referenceMetrics[metric].toFixed(2));
    const message =
      `SENSEX ${metric} in Stocks should match ${providerName} (Stocks ${stockValue}; ${providerName} ${referenceValue}).`;

    if (metric === 'weekHigh' || metric === 'weekLow') {
      // Independent providers can retain slightly different historical 52-week
      // extrema. Allow at most a 0.5% difference for these historical values.
      const tolerance = Math.abs(referenceValue) * 0.005;
      expect(Math.abs(stockValue - referenceValue), message).toBeLessThanOrEqual(tolerance);
    } else {
      expect(stockValue, message).toBe(referenceValue);
    }
  }
  const unavailableMetrics = referenceMetrics.unavailableMetrics || [];
  test.info().annotations.push({
    type: `SENSEX ${providerName} index data comparison`,
    description: `Available fields compared; daily fields matched exactly and 52-week extrema checked within 0.5%.` +
      `${unavailableMetrics.length ? ` Groww did not publish: ${unavailableMetrics.join(', ')}.` : ''}`,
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

  // The dashboard card and Equity view refresh live quotes separately. Allow
  // 0.5% of invested value for quote timing, with a ₹0.05 floor and ₹1 cap.
  const liveValueTolerance = Math.min(
    1,
    Math.max(0.05, Math.abs(dashboardMetrics.investedValue) * 0.005),
  );
  const tolerances = {
    currentValue: liveValueTolerance,
    investedValue: 0.05,
    unrealizedPL: liveValueTolerance,
    todayPL: liveValueTolerance,
  };
  const mismatches = STOCKS_CARD_COMPARISON_METRICS
    .filter((metric) => Math.abs(
      Math.round(equityMetrics[metric] * 100) - Math.round(dashboardMetrics[metric] * 100),
    ) > Math.round(tolerances[metric] * 100))
    .map((metric) => `${metric}: dashboard ${dashboardMetrics[metric]}, Equity Overview ${equityMetrics[metric]}, ` +
      `allowed difference ₹${tolerances[metric].toFixed(2)}`);
  expect(mismatches, 'Dashboard Stocks card and Portfolio Equity Overview should match within their metric tolerances.')
    .toEqual([]);
  test.info().annotations.push({
    type: 'Stocks Equity overview comparison',
    description: `Matched Dashboard and Equity values within tolerance (₹0.05 invested; ` +
      `live-value tolerance ₹${liveValueTolerance.toFixed(2)}): ${STOCKS_CARD_COMPARISON_METRICS.map((metric) => `${metric} dashboard ${dashboardMetrics[metric]} / Equity ${equityMetrics[metric]}`).join('; ')}.`,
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

module.exports = {
  STOCKS_URL,
  NSE_INDICES_URL,
  NSE_NIFTY_TRACKER_URL,
  MONEYCONTROL_SENSEX_URL,
  GROWW_ADANIENT_URL,
  GROWW_SENSEX_URL,
  MONEYCONTROL_MARKETS_URL,
  VIEW,
  enableFlutterAccessibility,
  gotoWithNetworkRetry,
  openStocks,
  closeStockSearchOverlayIfOpen,
  parseIndexPrice,
  isRegularNseMarketHours,
  isOrderFundsCheckWindow,
  readNiftyPrice,
  readMoneycontrolIndexQuote,
  readGrowwSensexQuote,
  readMoneycontrolNiftyMetrics,
  INDEX_METRICS,
  STOCK_OHLC_METRICS,
  parseIndexMetricsFromText,
  readGrowwAdaniMetrics,
  readAdanientFlutterMetrics,
  compareAdaniMetrics,
  EQUITY_OVERVIEW_METRICS,
  STOCKS_CARD_COMPARISON_METRICS,
  parseEquityMetricNumber,
  parseEquityOverviewMetrics,
  readDashboardStocksCardMetrics,
  readStocksIndexMetrics,
  selectIndexOptionChain,
  readNseLabeledMetric,
  readNseTrackerNiftyMetrics,
  compareNiftyMetrics,
  readMoneycontrolSensexMetrics,
  readGrowwSensexMetrics,
  compareSensexMetrics,
  compareStocksEquityOverview,
  readTopIndexPrice,
  recordQuoteComparison,
  verifyTradingViewMpinIfPrompted,
};
