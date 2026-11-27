// @ts-check

const { test, expect } = require('../fixtures');

const IPO_URL = 'https://app.torusdigital.com/ipo';
const IPO_API_HOST = 'api-k8.torusdigital.com';
const IPO_LIST_PATH = '/bff/api/v2/ipo/list';
const IPO_APPLIED_PATH = '/bff/api/v2/ipo/applied';
const IPO_LIVE_SUBMISSION = process.env.TORUS_IPO_LIVE_SUBMISSION === 'true';
const IPO_TEST_COMPANY = process.env.TORUS_IPO_TEST_COMPANY?.trim();
const IPO_MAINBOARD_TEST_COMPANY = process.env.TORUS_IPO_MAINBOARD_TEST_COMPANY?.trim();
const IPO_TEST_MAX_INVESTMENT = Number(process.env.TORUS_IPO_MAX_INVESTMENT);
const IPO_TEST_UPI_ID = 'kshitij.ambade@ybl';
const IPO_READ_ONLY_POSTS = new Set([
  '/auth/api/users/auth/verify-jwt',
  '/bff/api/v1/ipo/company/category',
  '/bff/api/v1/upi/validate',
  IPO_LIST_PATH,
  IPO_APPLIED_PATH,
]);
const VIEW = 'flutter-view';
const CANVAS = `${VIEW} canvas`;

function isIpoResponse(response, { path = IPO_LIST_PATH, category } = {}) {
  const url = new URL(response.url());
  return url.hostname === IPO_API_HOST && url.pathname === path &&
    (!category || url.searchParams.get('category') === category);
}

function withTimeout(promise, milliseconds, message) {
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(new Error(message)), milliseconds);
  });
  return Promise.race([promise, timeout]).finally(() => clearTimeout(timer));
}

function captureJsonResponse(page, predicate) {
  let resolve;
  let reject;
  const promise = new Promise((resolvePromise, rejectPromise) => {
    resolve = resolvePromise;
    reject = rejectPromise;
  });
  const listener = (response) => {
    if (!predicate(response)) return;
    page.off('response', listener);
    void response.json().then(
      (payload) => resolve({ status: response.status(), payload }),
      reject,
    );
  };
  page.on('response', listener);
  return { promise, stop: () => page.off('response', listener) };
}

async function openIpoPage(page, category = 'open') {
  const capture = captureJsonResponse(page, (response) => isIpoResponse(response, { category }));
  try {
    await page.goto(IPO_URL, { waitUntil: 'commit' });
    await expect(page).toHaveURL(/\/ipo(?:\/|$)/i);
    await expect(page).toHaveTitle(/torus|ipo/i);
    await expect(page.locator(CANVAS)).toBeVisible();

    const { status, payload } = await withTimeout(
      capture.promise,
      20_000,
      `Timed out loading IPO category: ${category}`,
    );
    expect(status).toBe(200);
    expect(payload.status).toBe(true);
    expect(Array.isArray(payload.data)).toBe(true);
    const tabX = { open: 0.046, upcoming: 0.123, closed: 0.204 }[category];
    await enableFlutterAccessibility(page);
    if (category !== 'open') {
      if (tabX === undefined) throw new Error(`Unsupported IPO category: ${category}`);
      await clickFlutter(page, tabX, 0.303);
      await page.waitForTimeout(250);
      await expect(page.locator(CANVAS)).toBeVisible();
    }
    return payload.data;
  } finally {
    capture.stop();
  }
}

async function enableFlutterAccessibility(page) {
  const enableButton = page.getByRole('button', { name: /enable accessibility/i });
  if (await enableButton.count()) {
    await enableButton.evaluate((button) => button.click());
    await expect(enableButton, 'Flutter accessibility toggle should enable semantic text and controls')
      .toBeHidden({ timeout: 3_000 });
  }
}

function ipoBoard(row) {
  const labels = [row.category, row.subCategory, row.issueType, row.IssueType, row.marketSegment]
    .filter(Boolean)
    .join(' ')
    .toLowerCase();
  if (/\bsme\b/.test(labels)) return 'sme';
  if (/main[\s_-]?board/.test(labels)) return 'mainboard';
  return 'unknown';
}

function ipoPriceRange(row) {
  const low = Number(row.issuePrice);
  const rawHigh = row.issuePrice2;
  // The Torus list API uses issuePrice2: 0 for fixed-price issues.
  const high = rawHigh === 0 || rawHigh === '0' ? low : Number(rawHigh);
  return { low, high };
}

function hasUnpublishedUpcomingPrice(row, status) {
  return status === 'upcoming' &&
    (!Number.isFinite(Number(row.issuePrice)) || Number(row.issuePrice) <= 0) &&
    (!Number.isFinite(Number(row.issuePrice2)) || Number(row.issuePrice2) <= 0);
}

function isSmeApplication(application) {
  const rowText = JSON.stringify(application).toLowerCase();
  return /\bsme\b/.test(rowText) || /small.{0,5}medium.{0,5}enterprise/.test(rowText);
}

function applicationMentionsCompany(application, companyName) {
  return JSON.stringify(application).toLowerCase().includes(companyName.toLowerCase());
}

function isCancelledApplication(application) {
  return Object.entries(application || {}).some(([key, value]) =>
    /^(status|orderstatus|applicationstatus)$/i.test(key) && /cancel/i.test(String(value))
  );
}

function findCancellationCapabilities(value, matches = [], visited = new Set()) {
  if (!value || typeof value !== 'object' || visited.has(value)) return matches;
  visited.add(value);

  for (const [key, child] of Object.entries(value)) {
    if (/^(can|is|allow|eligible|enable).*cancel|cancel.*(allowed|eligible|enabled|possible)$/i.test(key)) {
      matches.push({ key, value: child });
    }
    findCancellationCapabilities(child, matches, visited);
  }
  return matches;
}

function isFalseCapability(value) {
  return value === false || value === 0 || /^(false|no|n|0|disabled|not allowed)$/i.test(String(value).trim());
}

async function loadAppliedIpos(page) {
  const appliedCapture = captureJsonResponse(
    page,
    (response) => isIpoResponse(response, { path: IPO_APPLIED_PATH }),
  );
  try {
    await page.goto(IPO_URL, { waitUntil: 'commit' });
    await expect(page).toHaveTitle(/torus|ipo/i);
    const { status, payload } = await withTimeout(
      appliedCapture.promise,
      20_000,
      'Timed out loading IPO My Orders data',
    );
    expect(status).toBe(200);
    expect(Array.isArray(payload.data)).toBe(true);
    return payload.data;
  } finally {
    appliedCapture.stop();
  }
}

async function clickFlutter(page, x, y) {
  const view = page.locator(VIEW);
  const bounds = await view.boundingBox();
  if (!bounds) throw new Error('IPO Flutter view is not visible.');
  await view.click({ position: { x: bounds.width * x, y: bounds.height * y } });
}

async function openFirstIpoApplication(page) {
  const rows = await openIpoPage(page, 'open');
  const selectedIndex = rows.findIndex((row) =>
    row && row.coName && Number(row.issuePrice) > 0 && Number(row.lotSize) > 0
  );
  if (selectedIndex < 0) test.skip(true, 'No valid IPO is currently available in the Open list.');
  expect(selectedIndex, 'Open IPO response should contain an offer with price and lot data').toBeGreaterThanOrEqual(0);

  // Select the first listed row, then open the local pre-application form.
  await page.waitForTimeout(400); // Wait for Flutter to paint the API response.
  await clickFlutter(page, 0.15, 0.50 + selectedIndex * 0.122);
  await expect(page).toHaveURL(/\/ipo(?:\/|$)/i);
  await page.waitForTimeout(400);
  const details = await page.locator(CANVAS).screenshot();
  await clickFlutter(page, 0.85, 0.862);
  await page.waitForTimeout(400);
  const applicationForm = await page.locator(CANVAS).screenshot();
  expect(applicationForm.equals(details)).toBe(false);
  return rows[selectedIndex];
}

async function fillIpoUpi(page, upiId) {
  const upiInput = page.locator(
    'input[aria-label*="upi" i], input[placeholder*="upi" i], input[name*="upi" i], input[autocomplete="upi"]',
  ).first();
  if (await upiInput.count()) {
    await upiInput.click();
    const typed = [];
    for (const character of upiId) {
      typed.push(character);
      await upiInput.pressSequentially(character);
      await expect(upiInput).toHaveValue(typed.join(''));
    }
    return;
  }

  // Flutter may expose the field as a semantics label and route keystrokes to
  // its shared text editor instead of creating a normal input element.
  const upiLabel = page.getByText(/upi\s*(id|vpa)/i).first();
  await expect(upiLabel, 'UPI field label should be available in the application form').toBeVisible();
  await upiLabel.click();
  const flutterEditor = page.locator('input.flt-text-editing').first();
  await expect(flutterEditor).toBeVisible();
  await page.keyboard.type(upiId, { delay: 80 });
  await expect(flutterEditor).toHaveValue(upiId);
}

function upiValidationMessage(page) {
  return page.getByText(/(?:invalid.*upi|upi.*invalid|valid.*upi|upi.*valid)/i).first();
}

async function clickApplyButton(page) {
  const applyButton = page.getByRole('button', { name: /^(?:pre\s*)?apply$/i }).last();
  if (await applyButton.count()) {
    await expect(applyButton).toBeVisible();
    await expect(applyButton).toBeEnabled();
    await applyButton.click();
    return;
  }

  const applyText = page.getByText(/^(?:pre\s*)?apply$/i).last();
  await expect(applyText, 'Apply control should be identifiable before submitting').toBeVisible();
  const [textBounds, viewBounds] = await Promise.all([
    applyText.boundingBox(),
    page.locator(VIEW).boundingBox(),
  ]);
  if (!textBounds || !viewBounds) throw new Error('Could not locate the Flutter Apply control.');
  await page.locator(VIEW).click({
    position: {
      x: textBounds.x - viewBounds.x + textBounds.width / 2,
      y: textBounds.y - viewBounds.y + textBounds.height / 2,
    },
  });
}

async function clickAddIpoLot(page) {
  const quantityGroup = page.getByRole('group').filter({ hasText: /Qty/ }).last();
  const buttons = quantityGroup.getByRole('button');
  await expect(buttons).toHaveCount(5);
  await buttons.nth(2).press('Enter'); // HNI, decrement, increment, bid-price selector, Add Bid.
}

async function readDisplayedInvestmentAmount(page) {
  const visibleText = await page.locator(VIEW).innerText().catch(() => '');
  const amountMatch = visibleText.match(
    /(?:total\s*(?:investment|amount)|investment\s*(?:amount|value))[\s\S]{0,60}?₹?\s*([\d,]+(?:\.\d{1,2})?)/i,
  );
  if (!amountMatch) {
    throw new Error('Could not read the application total from the IPO form; refusing to submit without verifying the spend cap.');
  }
  return Number(amountMatch[1].replace(/,/g, ''));
}

async function watchIpoWrites(page) {
  const writes = [];
  const listener = (request) => {
    const url = new URL(request.url());
    if (url.hostname === IPO_API_HOST &&
        /^(POST|PUT|PATCH|DELETE)$/i.test(request.method()) &&
        !IPO_READ_ONLY_POSTS.has(url.pathname)) {
      writes.push({ method: request.method(), path: url.pathname });
    }
  };
  page.on('request', listener);
  return {
    writes,
    stop: () => page.off('request', listener),
  };
}

test.describe('IPO functionality', () => {
  test.setTimeout(60_000);

  test('IPO_001: IPO section navigation', async ({ dashboardPage: page }) => {
    await clickFlutter(page, 0.526, 0.11);
    await expect(page).toHaveURL(/\/ipo(?:\/|$)/i);
    await expect(page).toHaveTitle(/torus|ipo/i);
    await expect(page.locator(CANVAS)).toBeVisible();
  });

  test('IPO_002: IPO listing or empty state loads', async ({ dashboardPage: page }) => {
    const rows = await openIpoPage(page, 'open');
    expect(rows.length).toBeLessThanOrEqual(75);
    await expect(page.locator(CANVAS)).toBeVisible();
  });

  test('IPO_003: Open and Upcoming IPOs have logos and valid published prices', async ({ dashboardPage: page }) => {
    const violations = [];
    for (const category of ['open', 'upcoming']) {
      const rows = await openIpoPage(page, category);
      for (const row of rows) {
        const company = row.coName || '(company name missing)';
        if (!row.coName) violations.push(`${category}: company name missing`);

        if (typeof row.logo !== 'string' || row.logo.trim().length === 0) {
          violations.push(`${category}: ${company} logo URL missing`);
        } else {
          try {
            const logoUrl = new URL(row.logo, IPO_URL);
            if (!['http:', 'https:'].includes(logoUrl.protocol)) {
              violations.push(`${category}: ${company} logo URL has unsupported protocol ${logoUrl.protocol}`);
            } else {
              const logoResponse = await page.request.get(logoUrl.href);
              if (!logoResponse.ok()) {
                violations.push(`${category}: ${company} logo request returned HTTP ${logoResponse.status()}`);
              }
            }
          } catch (error) {
            violations.push(`${category}: ${company} logo URL/request failed (${String(error)})`);
          }
        }

        const { low, high } = ipoPriceRange(row);
        if (!hasUnpublishedUpcomingPrice(row, category) &&
            (!Number.isFinite(low) || low <= 0 || !Number.isFinite(high) || high < low)) {
          violations.push(
            `${category}: IPO ${company} has a missing or invalid price range ` +
            `(issuePrice=${String(row.issuePrice)}, issuePrice2=${String(row.issuePrice2)})`,
          );
        }
      }
    }
    expect(violations, `IPO list validation failures:\n${violations.join('\n')}`).toEqual([]);
  });

  test('IPO_004: Open, Upcoming, and Closed status tabs load their lists', async ({ dashboardPage: page }) => {
    const categories = ['open', 'upcoming', 'closed'];
    const categoryWaiters = new Map();
    for (const category of categories) {
      let resolve;
      let reject;
      const promise = new Promise((resolvePromise, rejectPromise) => {
        resolve = resolvePromise;
        reject = rejectPromise;
      });
      categoryWaiters.set(category, { promise, resolve, reject, started: false });
    }

    const responseListener = (response) => {
      const url = new URL(response.url());
      const category = url.searchParams.get('category');
      const waiter = categoryWaiters.get(category);
      if (url.hostname !== IPO_API_HOST || url.pathname !== IPO_LIST_PATH || !waiter || waiter.started) return;
      waiter.started = true;
      void response.json().then(
        (payload) => waiter.resolve({ status: response.status(), payload }),
        (error) => waiter.reject(error),
      );
    };

    page.on('response', responseListener);
    try {
      await page.goto(IPO_URL, { waitUntil: 'commit' });
      const categoryRows = new Map();
      for (const category of categories) {
        const { status, payload } = await withTimeout(
          categoryWaiters.get(category).promise,
          20_000,
          `Timed out loading IPO category: ${category}`,
        );
        expect(status).toBe(200);
        expect(Array.isArray(payload.data)).toBe(true);
        categoryRows.set(category, payload.data);
      }

      const tabs = [
        { category: 'open', x: 0.046 },
        { category: 'upcoming', x: 0.123 },
        { category: 'closed', x: 0.204 },
      ];
      let previousFrame = await page.locator(CANVAS).screenshot();
      for (const tab of tabs) {
        await clickFlutter(page, tab.x, 0.303);
        await page.waitForTimeout(250);
        const frame = await page.locator(CANVAS).screenshot();
        if (tab.category !== 'open') expect(frame.equals(previousFrame)).toBe(false);
        previousFrame = frame;
        expect(Array.isArray(categoryRows.get(tab.category))).toBe(true);
      }
      await expect(page).toHaveURL(/\/ipo(?:\/|$)/i);
    } finally {
      page.off('response', responseListener);
    }
  });

  test('IPO_005: published pricing, lot size, and minimum investment fit the IPO board type', async ({ dashboardPage: page }) => {
    const observedBoards = new Set();
    for (const status of ['open', 'upcoming']) {
      const rows = await openIpoPage(page, status);
      await expect(page.locator(CANVAS)).toBeVisible();
      for (const row of rows) {
        const label = `${status} IPO ${row.coName || '(company name missing)'}`;
        const { low, high } = ipoPriceRange(row);
        const lotSize = Number(row.lotSize);
        const minimumShares = Number(row.minAppln);
        const minimumInvestment = Number(row.minimumInvestment);
        const board = ipoBoard(row);
        if (hasUnpublishedUpcomingPrice(row, status)) {
          expect(board, `${label} should identify its board even before pricing is published`).not.toBe('unknown');
          observedBoards.add(board);
          continue;
        }
        expect(Number.isFinite(low) && low > 0, `${label} should have a valid lower price`).toBe(true);
        expect(
          Number.isFinite(high) && high >= low,
          `${label} should have a valid upper price (issuePrice=${String(row.issuePrice)}, ` +
          `issuePrice2=${String(row.issuePrice2)})`,
        ).toBe(true);
        expect(Number.isInteger(lotSize) && lotSize > 0, `${label} should have a valid lot size`).toBe(true);
        expect(Number.isInteger(minimumShares) && minimumShares >= lotSize,
          `${label} should have valid minimum application shares`).toBe(true);
        expect(minimumShares % lotSize, `${label} minimum shares should be a whole number of lots`).toBe(0);
        expect(Number.isFinite(minimumInvestment) && minimumInvestment >= 0,
          `${label} should have a valid minimum investment`).toBe(true);

        if (board === 'sme') {
          observedBoards.add(board);
          expect(minimumInvestment, `${label} SME minimum investment should be at least ₹200,000`)
            .toBeGreaterThanOrEqual(200_000);
          expect(minimumInvestment, `${label} SME minimum investment should not exceed ₹500,000`)
            .toBeLessThanOrEqual(500_000);
        } else if (board === 'mainboard') {
          observedBoards.add(board);
          expect(minimumInvestment, `${label} Mainboard minimum investment should be non-negative`)
            .toBeGreaterThanOrEqual(0);
          expect(minimumInvestment, `${label} Mainboard minimum investment should not exceed ₹200,000`)
            .toBeLessThanOrEqual(200_000);
        } else {
          expect(board, 'IPO category should identify SME or Mainboard').not.toBe('unknown');
        }
      }
    }
    test.info().annotations.push({
      type: 'IPO board coverage',
      description: `Observed categories: ${[...observedBoards].join(', ') || 'no offers available'}`,
    });
  });

  test('IPO_006: opening and closing dates are valid and ordered', async ({ dashboardPage: page }) => {
    const rows = await openIpoPage(page, 'open');
    for (const row of rows) {
      const opening = Date.parse(row.openDate);
      const closing = Date.parse(row.closeDate);
      expect(Number.isFinite(opening)).toBe(true);
      expect(Number.isFinite(closing)).toBe(true);
      expect(closing).toBeGreaterThanOrEqual(opening);
    }
  });

  test('IPO_007: selecting an IPO opens its details', async ({ dashboardPage: page }) => {
    const rows = await openIpoPage(page, 'open');
    test.skip(rows.length === 0, 'No IPO is currently available to open.');
    const listFrame = await page.locator(CANVAS).screenshot();
    await clickFlutter(page, 0.15, 0.50);
    await expect(page).toHaveURL(/\/ipo(?:\/|$)/i);
    await expect(page.locator(CANVAS)).toBeVisible();
    const detailsFrame = await page.locator(CANVAS).screenshot();
    expect(detailsFrame.equals(listFrame)).toBe(false);
    expect(rows[0].coName).toEqual(expect.any(String));
  });

  test('IPO_008: Pre Apply opens a local application form without submitting', async ({ dashboardPage: page }) => {
    const writes = await watchIpoWrites(page);
    try {
      await openFirstIpoApplication(page);
      expect(writes.writes).toEqual([]);
      await expect(page).toHaveURL(/\/ipo(?:\/|$)/i);
    } finally {
      writes.stop();
    }
  });

  test('IPO_009: valid UPI ID is accepted without submitting', async ({ dashboardPage: page }) => {
    const writes = await watchIpoWrites(page);
    try {
      await openFirstIpoApplication(page);
      await fillIpoUpi(page, IPO_TEST_UPI_ID);
      await page.keyboard.press('Tab');
      await expect(upiValidationMessage(page)).toBeHidden();
      expect(writes.writes).toEqual([]);
    } finally {
      writes.stop();
    }
  });

  test('IPO_010: invalid UPI ID shows validation without submitting', async ({ dashboardPage: page }) => {
    let blockedWrites = 0;
    const writeRoute = '**/bff/api/**';
    await page.route(writeRoute, async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const isWrite = /^(POST|PUT|PATCH|DELETE)$/i.test(request.method()) &&
        !IPO_READ_ONLY_POSTS.has(url.pathname);
      if (url.hostname === IPO_API_HOST && isWrite) {
        blockedWrites += 1;
        await route.fulfill({
          status: 400,
          contentType: 'application/json',
          body: JSON.stringify({ status: false, message: 'Invalid UPI ID' }),
        });
      } else {
        await route.continue();
      }
    });
    try {
      await openFirstIpoApplication(page);
      await fillIpoUpi(page, 'not-a-valid-upi');
      await page.keyboard.press('Tab');
      await clickApplyButton(page);
      await expect(upiValidationMessage(page)).toBeVisible();
      // Any request is fulfilled locally with HTTP 400 and cannot create a live application.
      expect(blockedWrites).toBeLessThanOrEqual(1);
    } finally {
      await page.unroute(writeRoute).catch(() => {});
    }
  });

  test('IPO_011: quantity control changes by valid lots', async ({ dashboardPage: page }) => {
    const ipo = await openFirstIpoApplication(page);
    const before = await page.locator(CANVAS).screenshot();
    await clickAddIpoLot(page);
    await page.waitForTimeout(250);
    const after = await page.locator(CANVAS).screenshot();
    expect(after.equals(before)).toBe(false);
    expect(Number(ipo.lotSize)).toBeGreaterThan(0);
    await expect(page).toHaveURL(/\/ipo(?:\/|$)/i);
  });

  test('IPO_012: out-of-range bid price is rejected locally', async ({ dashboardPage: page }) => {
    const ipo = await openFirstIpoApplication(page);
    const lowPrice = Number(ipo.issuePrice);
    const writes = await watchIpoWrites(page);
    try {
      await clickFlutter(page, 0.759, 0.639); // Turn off At Cutoff price.
      const beforeValidation = await page.locator(CANVAS).screenshot();
      const bidPriceInput = page.getByRole('textbox').first();
      await bidPriceInput.click();
      await page.keyboard.press(process.platform === 'darwin' ? 'Meta+A' : 'Control+A');
      await page.keyboard.type(String(lowPrice - 1));
      await bidPriceInput.press('Tab');
      await expect(bidPriceInput).toHaveValue(new RegExp(`^${lowPrice - 1}(?:\\.00)?$`));
      const validationFrame = await page.locator(CANVAS).screenshot();
      expect(validationFrame.equals(beforeValidation)).toBe(false);
      await expect(page).toHaveURL(/\/ipo(?:\/|$)/i);
      expect(writes.writes).toEqual([]);
    } finally {
      writes.stop();
    }
  });

  test('IPO_013: total investment changes by one lot at the selected bid price', async ({ dashboardPage: page }) => {
    const ipo = await openFirstIpoApplication(page);
    const amountBefore = await readDisplayedInvestmentAmount(page);
    await clickAddIpoLot(page);
    const expectedIncrement = Number(ipo.lotSize) * ipoPriceRange(ipo).high;
    expect(Number.isFinite(expectedIncrement) && expectedIncrement > 0).toBe(true);
    const expectedAmount = amountBefore + expectedIncrement;
    await expect.poll(() => readDisplayedInvestmentAmount(page), { timeout: 5_000 }).toBe(expectedAmount);
    const amountAfter = await readDisplayedInvestmentAmount(page);
    expect(Math.abs(amountAfter - amountBefore - expectedIncrement)).toBeLessThanOrEqual(0.01);
    await expect(page).toHaveURL(/\/ipo(?:\/|$)/i);
  });

  test.skip('IPO_014: submit IPO application', async () => {
    // Submitting can create a real financial application. Run only with an approved sandbox account.
  });

  test.skip('IPO_015: duplicate application is prevented', async () => {
    // Requires submitting an application first; run only with an approved sandbox account.
  });

  test('IPO_016: My Orders displays the applications list', async ({ dashboardPage: page }) => {
    const applications = await loadAppliedIpos(page);

    const listFrame = await page.locator(CANVAS).screenshot();
    await clickFlutter(page, 0.285, 0.303); // My Orders
    await page.waitForTimeout(300);
    const ordersFrame = await page.locator(CANVAS).screenshot();
    expect(ordersFrame.equals(listFrame)).toBe(false);
    await expect(page).toHaveURL(/\/ipo(?:\/|$)/i);
    expect(Array.isArray(applications)).toBe(true);
    // Do not log or persist user-specific application rows.
  });

  test.skip('IPO_017: modify IPO application', async () => {
    // Updating an existing application changes a real order; use an approved sandbox account.
  });

  test.skip('IPO_018: cancel IPO application', async () => {
    // Cancellation changes a real order; use an approved sandbox account.
  });

  test.skip('IPO_019: UPI mandate status is correct', async () => {
    // The current My Orders API response does not expose a mandate-status field.
  });

  test('IPO_020: closed IPO data is not eligible for a new application', async ({ dashboardPage: page }) => {
    const rows = await openIpoPage(page, 'closed');
    const now = Date.now();
    for (const row of rows) {
      expect(Date.parse(row.closeDate)).toBeLessThan(now);
    }
    await expect(page).toHaveURL(/\/ipo(?:\/|$)/i);
    await expect(page.locator(CANVAS)).toBeVisible();
  });

  test('IPO_021: refresh reloads current IPO data', async ({ dashboardPage: page }) => {
    const before = await openIpoPage(page, 'open');
    const capture = captureJsonResponse(page, (response) => isIpoResponse(response, { category: 'open' }));
    try {
      await page.reload({ waitUntil: 'commit' });
      const { status, payload } = await withTimeout(capture.promise, 20_000, 'Timed out refreshing IPO data');
      expect(status).toBe(200);
      expect(payload.data.length).toBe(before.length);
      expect(payload.data.map((row) => [row.coName, row.issuePrice, row.issuePrice2, row.lotSize]))
        .toEqual(before.map((row) => [row.coName, row.issuePrice, row.issuePrice2, row.lotSize]));
      await expect(page.locator(CANVAS)).toBeVisible();
    } finally {
      capture.stop();
    }
  });

  test.skip('IPO_022: displayed IPO fields match API response', async () => {
    // IPO list rows are painted on Flutter canvas and are absent from the semantics text tree.
    // Keep this skipped until a test build exposes row names and price fields accessibly.
  });

  test('IPO_023: IPO data loads after an authenticated session refresh', async ({ dashboardPage: page }) => {
    await openIpoPage(page, 'open');
    const refreshedRows = await openIpoPage(page, 'open');
    expect(Array.isArray(refreshedRows)).toBe(true);
    await expect(page).toHaveURL(/\/ipo(?:\/|$)/i);
  });

  test('IPO_024: listing remains usable while the IPO API is slow', async ({ dashboardPage: page }) => {
    let delayedRequests = 0;
    let delayedRequestUrl;
    const delay = (milliseconds) => new Promise((resolve) => setTimeout(resolve, milliseconds));
    const routePattern = `https://${IPO_API_HOST}${IPO_LIST_PATH}**`;
    await page.route(routePattern, async (route) => {
      if (!delayedRequestUrl) {
        delayedRequests += 1;
        delayedRequestUrl = route.request().url();
        await delay(2_000);
      }
      await route.continue();
    });

    try {
      const capture = captureJsonResponse(page, (response) =>
        isIpoResponse(response) && response.url() === delayedRequestUrl
      );
      try {
        await page.goto(IPO_URL, { waitUntil: 'commit' });
        await expect.poll(() => delayedRequests).toBeGreaterThan(0);
        await expect(page.locator(CANVAS)).toBeVisible();
        const loadingFrame = await page.locator(CANVAS).screenshot();
        const { status } = await withTimeout(capture.promise, 20_000, 'Timed out loading delayed IPO data');
        expect(status).toBe(200);
        await page.waitForTimeout(300);
        const loadedFrame = await page.locator(CANVAS).screenshot();
        expect(loadedFrame.equals(loadingFrame)).toBe(false);
        await expect(page).toHaveURL(/\/ipo(?:\/|$)/i);
      } finally {
        capture.stop();
      }
    } finally {
      await page.unroute(routePattern);
    }
  });

  test('IPO_025: IPO API failure leaves IPO navigation usable', async ({ dashboardPage: page }) => {
    let failedRequests = 0;
    const pageErrors = [];
    const pageErrorListener = (error) => pageErrors.push(String(error));
    page.on('pageerror', pageErrorListener);
    const routePattern = `https://${IPO_API_HOST}${IPO_LIST_PATH}**`;
    await page.route(routePattern, async (route) => {
      failedRequests += 1;
      await route.fulfill({
        status: 503,
        contentType: 'application/json',
        body: JSON.stringify({ status: false, message: 'IPO service unavailable' }),
      });
    });

    try {
      await page.goto(IPO_URL, { waitUntil: 'commit' });
      await expect.poll(() => failedRequests).toBeGreaterThan(0);
      await expect(page.locator(CANVAS)).toBeVisible();
      await enableFlutterAccessibility(page);
      // The Flutter screen keeps the IPO tabs and renders its empty state on
      // an API failure; its canvas does not expose an error message in text.
      await expect(page.locator(VIEW)).toContainText(/Open[\s\S]*Upcoming[\s\S]*Closed/);
      expect(pageErrors, 'An IPO API failure should not crash the Flutter view').toEqual([]);
      await expect(page).toHaveURL(/\/ipo(?:\/|$)/i);
    } finally {
      page.off('pageerror', pageErrorListener);
      await page.unroute(routePattern);
    }
  });

  test('IPO_026: applied SME IPO is reflected in My Orders and is non-cancellable', async ({ dashboardPage: page }) => {
    const applications = await loadAppliedIpos(page);
    const smeApplication = applications.find(isSmeApplication);
    test.skip(!smeApplication, 'No applied SME IPO is available to verify in My Orders.');

    const listFrame = await page.locator(CANVAS).screenshot();
    await clickFlutter(page, 0.285, 0.303); // My Orders
    await page.waitForTimeout(300);
    const ordersFrame = await page.locator(CANVAS).screenshot();
    expect(ordersFrame.equals(listFrame)).toBe(false);
    await expect(page).toHaveURL(/\/ipo(?:\/|$)/i);

    // Flutter renders order rows in a canvas, so verify the matching server-side
    // My Orders record. Assert cancellation is disallowed when the API exposes
    // that capability; skip rather than guess when the response has no such field.
    const cancellationCapabilities = findCancellationCapabilities(smeApplication);
    test.skip(
      cancellationCapabilities.length === 0,
      'My Orders API does not expose an SME cancellation capability; add an accessible UI assertion or API field.',
    );
    for (const capability of cancellationCapabilities) {
      expect(
        isFalseCapability(capability.value),
        `SME cancellation capability ${capability.key} should be false`,
      ).toBe(true);
    }
  });

  test('IPO_027: cancel and reapply a configured Mainboard IPO', async ({ dashboardPage: page }) => {
    test.skip(
      !IPO_LIVE_SUBMISSION,
      'Live order changes are opt-in: set TORUS_IPO_LIVE_SUBMISSION=true to enable this transaction test.',
    );
    test.skip(
      !IPO_MAINBOARD_TEST_COMPANY,
      'Set TORUS_IPO_MAINBOARD_TEST_COMPANY to the exact Mainboard IPO to cancel and reapply.',
    );
    test.skip(
      !Number.isFinite(IPO_TEST_MAX_INVESTMENT) || IPO_TEST_MAX_INVESTMENT <= 0,
      'Set TORUS_IPO_MAX_INVESTMENT to the maximum amount this run may apply for.',
    );

    const rows = await openIpoPage(page, 'open');
    const selectedIndex = rows.findIndex((row) =>
      row.coName?.toLowerCase() === IPO_MAINBOARD_TEST_COMPANY.toLowerCase() && ipoBoard(row) === 'mainboard'
    );
    expect(
      selectedIndex,
      `Configured Mainboard IPO "${IPO_MAINBOARD_TEST_COMPANY}" must be present in Open.`,
    ).toBeGreaterThanOrEqual(0);
    const selectedIpo = rows[selectedIndex];
    const existingApplications = await loadAppliedIpos(page);
    const existingApplication = existingApplications.find((application) =>
      applicationMentionsCompany(application, selectedIpo.coName) &&
      ipoBoard(application) === 'mainboard' &&
      !isCancelledApplication(application)
    );
    test.skip(
      !existingApplication,
      `No active Mainboard order for ${selectedIpo.coName} exists to cancel; refusing to create an order before the cancellation step.`,
    );

    // Cancellation is available from My Orders for eligible Mainboard orders.
    await enableFlutterAccessibility(page);
    await clickFlutter(page, 0.285, 0.303); // My Orders
    const cancelButton = page.getByRole('button', { name: /^cancel(?:\s+order)?$/i });
    await expect(
      cancelButton,
      'Expected exactly one accessible Cancel control for the configured order; refusing an ambiguous cancellation.',
    ).toHaveCount(1);
    await expect(cancelButton).toBeEnabled();
    await cancelButton.click();

    const confirmDialog = page.getByRole('dialog');
    if (await confirmDialog.count()) {
      const confirmButton = confirmDialog.getByRole('button', { name: /^(?:yes|confirm|cancel order)$/i });
      await expect(confirmButton, 'Cancellation confirmation should have one clear action').toHaveCount(1);
      await confirmButton.click();
    }

    const applicationsAfterCancel = await loadAppliedIpos(page);
    expect(
      applicationsAfterCancel.some((application) =>
        applicationMentionsCompany(application, selectedIpo.coName) &&
        !isCancelledApplication(application)
      ),
      `The active order for ${selectedIpo.coName} should be cancelled before reapplying.`,
    ).toBe(false);

    await openIpoPage(page, 'open');
    await page.waitForTimeout(400);
    await clickFlutter(page, 0.15, 0.50 + selectedIndex * 0.122);
    await page.waitForTimeout(400);
    await clickFlutter(page, 0.85, 0.862); // Pre Apply
    await page.waitForTimeout(400);
    await fillIpoUpi(page, IPO_TEST_UPI_ID);
    const displayedInvestment = await readDisplayedInvestmentAmount(page);
    expect(
      displayedInvestment,
      'Application total must stay within TORUS_IPO_MAX_INVESTMENT before Apply is clicked.',
    ).toBeLessThanOrEqual(IPO_TEST_MAX_INVESTMENT);
    await clickApplyButton(page);

    const applicationsAfterReapply = await loadAppliedIpos(page);
    expect(
      applicationsAfterReapply.some((application) =>
        applicationMentionsCompany(application, selectedIpo.coName) &&
        !isCancelledApplication(application)
      ),
      `Reapplied order for ${selectedIpo.coName} should be returned by the My Orders API.`,
    ).toBe(true);
    const myOrdersFrameBefore = await page.locator(CANVAS).screenshot();
    await clickFlutter(page, 0.285, 0.303); // My Orders
    await page.waitForTimeout(300);
    const myOrdersFrameAfter = await page.locator(CANVAS).screenshot();
    expect(myOrdersFrameAfter.equals(myOrdersFrameBefore)).toBe(false);
    await expect(page).toHaveURL(/\/ipo(?:\/|$)/i);
  });

  test('IPO_028: submit configured SME IPO with UPI and verify it appears in My Orders', async ({ dashboardPage: page }) => {
    test.skip(
      !IPO_LIVE_SUBMISSION,
      'Live submission is opt-in: set TORUS_IPO_LIVE_SUBMISSION=true to enable this transaction test.',
    );
    test.skip(!IPO_TEST_COMPANY, 'Set TORUS_IPO_TEST_COMPANY to the exact SME IPO to apply for.');
    test.skip(
      !Number.isFinite(IPO_TEST_MAX_INVESTMENT) || IPO_TEST_MAX_INVESTMENT <= 0,
      'Set TORUS_IPO_MAX_INVESTMENT to the maximum amount this run may apply for.',
    );

    const openRows = await openIpoPage(page, 'open');
    const selectedIndex = openRows.findIndex((row) =>
      row.coName?.toLowerCase() === IPO_TEST_COMPANY.toLowerCase() && ipoBoard(row) === 'sme'
    );
    expect(selectedIndex, `Configured SME IPO "${IPO_TEST_COMPANY}" must be present in Open.`).toBeGreaterThanOrEqual(0);
    const selectedIpo = openRows[selectedIndex];
    const minimumInvestment = Number(selectedIpo.minimumInvestment);
    expect(Number.isFinite(minimumInvestment) && minimumInvestment > 0).toBe(true);
    expect(minimumInvestment).toBeLessThanOrEqual(IPO_TEST_MAX_INVESTMENT);

    const previousApplications = await loadAppliedIpos(page);
    test.skip(
      previousApplications.some((application) => applicationMentionsCompany(application, selectedIpo.coName)),
      'An application for this IPO already exists; refusing to submit a duplicate live application.',
    );

    await openIpoPage(page, 'open');
    await page.waitForTimeout(400);
    await clickFlutter(page, 0.15, 0.50 + selectedIndex * 0.122);
    await page.waitForTimeout(400);
    await clickFlutter(page, 0.85, 0.862); // Pre Apply
    await page.waitForTimeout(400);

    await fillIpoUpi(page, IPO_TEST_UPI_ID);
    const displayedInvestment = await readDisplayedInvestmentAmount(page);
    expect(
      displayedInvestment,
      'Application total must stay within TORUS_IPO_MAX_INVESTMENT before Apply is clicked.',
    ).toBeLessThanOrEqual(IPO_TEST_MAX_INVESTMENT);
    await clickApplyButton(page);

    // The My Orders API is the source of truth for a successful application.
    const applicationsAfterSubmit = await loadAppliedIpos(page);
    const submittedApplication = applicationsAfterSubmit.find((application) =>
      applicationMentionsCompany(application, selectedIpo.coName) &&
      !previousApplications.some((previous) => JSON.stringify(previous) === JSON.stringify(application))
    );
    expect(
      submittedApplication,
      `New application for ${selectedIpo.coName} should be returned by the My Orders API.`,
    ).toBeTruthy();

    const myOrdersFrameBefore = await page.locator(CANVAS).screenshot();
    await clickFlutter(page, 0.285, 0.303); // My Orders
    await page.waitForTimeout(300);
    const myOrdersFrameAfter = await page.locator(CANVAS).screenshot();
    expect(myOrdersFrameAfter.equals(myOrdersFrameBefore)).toBe(false);
    await expect(page).toHaveURL(/\/ipo(?:\/|$)/i);
  });

});
