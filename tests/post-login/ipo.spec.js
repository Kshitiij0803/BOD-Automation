// @ts-check

const { test, expect } = require('../fixtures');
const { DASHBOARD_URL, closeExperiencePopup, verifyMpinIfPrompted } = require('../helpers/auth');
const { VIEW, enableFlutterAccessibility, clickFlutterAt: clickFlutter } = require('../pages/flutter-app');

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

async function openIpoPage(page, category = 'open', responseTimeout = 20_000) {
  const capture = captureJsonResponse(page, (response) => isIpoResponse(response, { category }));
  try {
    await page.goto(IPO_URL, { waitUntil: 'commit' });
    await expect(page).toHaveURL(/\/ipo(?:\/|$)/i);
    await expect(page).toHaveTitle(/torus|ipo/i);
    await expect(page.locator(CANVAS)).toBeVisible();

    const { status, payload } = await withTimeout(
      capture.promise,
      responseTimeout,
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
    await closeExperiencePopup(page);
    const mpinHeading = page.getByRole('heading', { name: 'Enter MPIN', exact: true });
    await mpinHeading.waitFor({ state: 'visible', timeout: 2_000 }).catch(() => {});
    if (await mpinHeading.isVisible().catch(() => false)) {
      await verifyMpinIfPrompted(page, '8888');
      await expect(page).toHaveURL(DASHBOARD_URL, { timeout: 30_000 });
    }
    await closeExperiencePopup(page);
    await enableFlutterAccessibility(page);
    const ipoNavigation = page.getByRole('button', { name: 'IPO', exact: true });
    await expect(ipoNavigation, 'Dashboard navigation should expose the IPO section after overlays clear.')
      .toBeVisible({ timeout: 15_000 });
    await ipoNavigation.click();
    await expect(page).toHaveURL(/\/ipo(?:\/|$)/i, { timeout: 15_000 });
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
    test.setTimeout(70_000);
    const responseTimeout = 30_000;
    const before = await openIpoPage(page, 'open', responseTimeout);
    const capture = captureJsonResponse(page, (response) => isIpoResponse(response, { category: 'open' }));
    try {
      await page.reload({ waitUntil: 'commit' });
      const { status, payload } = await withTimeout(capture.promise, responseTimeout, 'Timed out refreshing IPO data');
      expect(status).toBe(200);
      expect(payload.data.length).toBe(before.length);
      expect(payload.data.map((row) => [row.coName, row.issuePrice, row.issuePrice2, row.lotSize]))
        .toEqual(before.map((row) => [row.coName, row.issuePrice, row.issuePrice2, row.lotSize]));
      await expect(page.locator(CANVAS)).toBeVisible();
    } finally {
      capture.stop();
    }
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


});
