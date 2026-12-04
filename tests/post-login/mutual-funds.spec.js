// @ts-check

const { test, expect } = require('../fixtures');
const { openDashboard } = require('../helpers/auth');
const { VIEW, enableFlutterAccessibility } = require('../pages/flutter-app');

const MUTUAL_FUNDS_URL = 'https://app.torusdigital.com/mutual-funds';

function mutualFundsFrame(page) {
  return page.frameLocator('iframe').first();
}

function firstArray(value, depth = 0) {
  if (Array.isArray(value)) return value;
  if (!value || typeof value !== 'object' || depth > 6) return undefined;
  for (const child of Object.values(value)) {
    const result = firstArray(child, depth + 1);
    if (result) return result;
  }
  return undefined;
}

async function openMutualFunds(page) {
  await openDashboard(page);
  await expect(page.locator(VIEW)).toBeVisible();
  await enableFlutterAccessibility(page);

  const mutualFundsButton = page.getByRole('button', { name: 'Mutual Funds', exact: true });
  await expect(mutualFundsButton).toBeVisible();
  await mutualFundsButton.click();

  await expect(page).toHaveURL(/\/mutual-funds(?:\/|$)/i);
  await expect(page.locator(VIEW)).toBeVisible();
  await expect(page.locator(`${VIEW} canvas`)).toBeVisible();
  await expect(page.locator('iframe')).toBeVisible();
  await expect(mutualFundsFrame(page).getByRole('link', { name: /wealth builder/i })).toBeVisible();
}

test.describe('Mutual Funds section', () => {
  test('Mutual Funds opens from dashboard navigation', async ({ dashboardPage: page }) => {
    await openMutualFunds(page);
    await expect(page).toHaveURL(MUTUAL_FUNDS_URL);
  });

  test('home shows collections, scheme columns, and investment actions', async ({ dashboardPage: page }) => {
    await openMutualFunds(page);
    const mf = mutualFundsFrame(page);

    for (const collection of [/wealth builder/i, /tax savers/i, /best performers/i, /high risks/i]) {
      await expect(mf.getByRole('link', { name: collection })).toBeVisible();
    }
    for (const column of ['Scheme Name', 'Min. Invest', 'Risk', 'AUM']) {
      await expect(mf.getByText(column, { exact: true }).last()).toBeVisible();
    }
    await expect(mf.getByRole('link', { name: /^invest$/i }).first()).toBeVisible();
    await expect.poll(
      () => mf.getByText(/Direct\s*\([GIDC]\)/i).count(),
      { message: 'The home scheme table should render at least one direct plan.', timeout: 15_000 },
    ).toBeGreaterThan(0);
  });

  test('collection cards update the visible scheme list', async ({ dashboardPage: page }) => {
    await openMutualFunds(page);
    const mf = mutualFundsFrame(page);
    let previousList = await mf.locator('body').innerText();

    for (const collection of [/tax savers/i, /best performers/i, /high risks/i, /wealth builder/i]) {
      const card = mf.getByRole('link', { name: collection });
      await expect(card).toBeVisible();
      await card.click();
      await expect.poll(() => mf.locator('body').innerText()).not.toBe(previousList);
      await expect(page).toHaveURL(MUTUAL_FUNDS_URL);
      previousList = await mf.locator('body').innerText();
    }
  });

  test('fund category links update the displayed category', async ({ dashboardPage: page }) => {
    await openMutualFunds(page);
    const mf = mutualFundsFrame(page);

    for (const category of ['Equity', 'Debt', 'Hybrid', 'Index']) {
      const categoryLink = mf.getByRole('link', { name: category, exact: true });
      await expect(categoryLink).toBeVisible();
      const previousView = await mf.locator('body').innerText();
      await categoryLink.click();
      await expect.poll(() => mf.locator('body').innerText()).not.toBe(previousView);
      await expect(page).toHaveURL(MUTUAL_FUNDS_URL);
    }
  });

  test('fund search returns a non-empty scheme list', async ({ dashboardPage: page }) => {
    const schemeResponse = page.waitForResponse((response) => {
      const url = new URL(response.url());
      return url.hostname === 'api-k8.torusdigital.com' &&
        url.pathname === '/bff/api/v1/schemes/search';
    }, { timeout: 20_000 });

    await openMutualFunds(page);
    const response = await schemeResponse;
    expect(response.status()).toBe(200);

    const payload = await response.json();
    const schemes = firstArray(payload);
    expect(Array.isArray(schemes), 'Scheme search should return an array of results.').toBe(true);
    expect(schemes.length, 'Mutual Funds should show at least one scheme.').toBeGreaterThan(0);
    expect(
      schemes.some((scheme) => scheme && typeof scheme === 'object' &&
        Object.keys(scheme).some((key) => /scheme|fund|name/i.test(key))),
      'Scheme results should identify their fund or scheme.',
    ).toBe(true);
    await expect(mutualFundsFrame(page).getByRole('link', { name: /wealth builder/i })).toBeVisible();
  });

  test('Invest, Portfolio, and Account sidebar pages open', async ({ dashboardPage: page }) => {
    await openMutualFunds(page);
    const mf = mutualFundsFrame(page);

    for (const section of ['Invest', 'Portfolio', 'Account']) {
      const sectionLink = mf.getByRole('link', { name: new RegExp(`^${section}$`, 'i') }).first();
      await expect(sectionLink, `${section} should be available in the Mutual Funds sidebar.`).toBeVisible();
      const previousView = await mf.locator('body').innerText();
      await sectionLink.click();
      await expect.poll(() => mf.locator('body').innerText()).not.toBe(previousView);
      await expect(page.locator('iframe')).toBeVisible();
    }
  });

  test('selecting a scheme opens its details', async ({ dashboardPage: page }) => {
    await openMutualFunds(page);
    const mf = mutualFundsFrame(page);
    const scheme = mf.getByText(/Direct\s*\([GIDC]\)/i).first();
    await expect(scheme).toBeVisible();

    const listBefore = await mf.locator('body').innerText();
    await scheme.click();
    await expect.poll(() => mf.locator('body').innerText()).not.toBe(listBefore);
    await expect(page).toHaveURL(MUTUAL_FUNDS_URL);
    // Wait for the detail view to load, rather than accepting its initial skeleton.
    await expect(mf.getByText('Investment Amount', { exact: true })).toBeVisible();
    await expect(mf.getByText(/Minimum amount should be ₹\s?500/i)).toBeVisible();
    await expect(mf.getByText('Risk', { exact: true })).toBeVisible();
    await expect(mf.getByText('Fund Size', { exact: true })).toBeVisible();
    await expect(mf.getByText('NAV', { exact: true })).toBeVisible();
    await expect(mf.getByText('1M', { exact: true })).toBeVisible();
    await expect(mf.getByLabel('Returns')).toHaveValue('1Y');
  });

  test('scheme investment panel supports SIP and one-time modes without placing an order', async ({ dashboardPage: page }) => {
    test.setTimeout(60_000);
    const blockedWrites = [];
    const readOnlyPosts = new Set([
      '/bff/api/v1/schemes/search',
      '/bff/api/v1/schemes/fundhouses/search',
      '/bff/api/v1/schemes/nfos/search',
    ]);
    const routePattern = '**/bff/api/**';
    await page.route(routePattern, async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const isWrite = /^(POST|PUT|PATCH|DELETE)$/i.test(request.method()) &&
        !readOnlyPosts.has(url.pathname);
      if (url.hostname === 'api-k8.torusdigital.com' && isWrite) {
        blockedWrites.push({ method: request.method(), path: url.pathname });
        await route.fulfill({
          status: 403,
          contentType: 'application/json',
          body: JSON.stringify({ status: false, message: 'Write blocked by read-only test.' }),
        });
      } else {
        await route.continue();
      }
    });

    try {
      await openMutualFunds(page);
      const mf = mutualFundsFrame(page);
      const scheme = mf.getByText(/Direct\s*\([GIDC]\)/i).first();
      await expect(scheme).toBeVisible();
      await scheme.click();
      await expect(mf.getByRole('heading', { level: 1 }).first()).toBeVisible();
      await expect(mf.getByText('Investment Amount', { exact: true })).toBeVisible();
      await expect(mf.getByText(/Minimum amount should be ₹\s?500/i)).toBeVisible();
      const sipTab = mf.getByRole('tab', { name: 'SIP' });
      const oneTimeTab = mf.getByRole('tab', { name: 'One Time' });
      await expect(sipTab).toHaveAttribute('aria-selected', 'true');
      await expect(mf.getByText(/SIP date/i)).toBeVisible();
      await expect(mf.getByText(/First order today/i)).toBeVisible();
      await expect(mf.getByText(/By continuing, I agree/i)).toBeVisible();
      await expect(mf.getByRole('textbox', { name: '0' })).toBeVisible();

      await oneTimeTab.click();
      await expect(oneTimeTab).toHaveAttribute('aria-selected', 'true');
      await expect(mf.getByText('Investment Amount', { exact: true })).toBeVisible();
      await sipTab.click();
      await expect(sipTab).toHaveAttribute('aria-selected', 'true');
      expect(blockedWrites, 'The read-only Invest check must not send a write request.').toEqual([]);
    } finally {
      await page.unroute(routePattern).catch(() => {});
    }
  });
});

test.describe('Mutual Funds orders', () => {
  test('SIP netbanking redirects to Suryoday after selecting its bank', async ({ dashboardPage: page }) => {
    test.setTimeout(90_000);
    await openMutualFunds(page);

    const mf = mutualFundsFrame(page);
    const scheme = mf.getByText(/Direct\s*\([GIDC]\)/i).first();
    await expect(scheme).toBeVisible();
    await scheme.click();
    await expect(mf.getByText('Investment Amount', { exact: true })).toBeVisible();
    await expect(mf.getByRole('tab', { name: 'SIP' })).toHaveAttribute('aria-selected', 'true');
    await expect(mf.getByRole('tab', { name: 'One Time' })).toHaveAttribute('aria-selected', 'false');

    const amount = mf.getByRole('textbox', { name: '0' });
    await amount.fill('10000');
    await expect(amount).toHaveValue(/^10,?000$/);
    const agreement = mf.getByRole('checkbox').last();
    if (!(await agreement.isChecked())) await agreement.check();
    await expect(agreement).toBeChecked();

    await mf.getByRole('button', { name: /proceed to buy/i }).click();
    await expect(mf.getByText(/pay with netbanking/i)).toBeVisible();
    const suryodayBank = mf.getByText(/^suryoday small finance bank limited$/i).last();
    await expect(suryodayBank).toBeVisible();
    const suryodayCard = suryodayBank.locator('xpath=ancestor::*[.//input[@type="radio"]][1]');
    const suryodayRadio = suryodayCard.getByRole('radio');
    await expect(suryodayRadio).toHaveCount(1);
    await suryodayRadio.check();
    await expect(suryodayRadio).toBeChecked();

    const payButton = mf.getByRole('button', { name: /^pay\s*₹\s?10,000$/i });
    await expect(payButton).toBeEnabled();
    const paymentOutcomePromise = Promise.race([
      page.context().waitForEvent('page', { timeout: 30_000 })
        .then((bankTab) => ({ kind: 'bank-page', bankTab })),
      mf.getByText(/something went wrong\. please try again after sometime\./i)
        .waitFor({ state: 'visible', timeout: 30_000 })
        .then(() => ({ kind: 'gateway-error' })),
    ]).catch(() => ({ kind: 'timeout' }));
    await payButton.click();
    const paymentOutcome = await paymentOutcomePromise;

    if (paymentOutcome.kind !== 'bank-page') {
      await test.info().attach('Netbanking payment initiation outcome', {
        body: await mf.locator('body').screenshot(),
        contentType: 'image/png',
      });
      if (paymentOutcome.kind === 'gateway-error') {
        throw new Error('Suryoday payment initiation returned “Something went wrong” instead of opening the bank page.');
      }
      throw new Error('Netbanking did not open a bank page or show a payment error within 30 seconds.');
    }
    const { bankTab } = paymentOutcome;

    try {
      await expect.poll(async () => {
        const title = await bankTab.title().catch(() => '');
        return `${new URL(bankTab.url()).hostname} ${title}`;
      }, {
        timeout: 15_000,
        message: 'The selected Suryoday bank should open a Suryoday bank page.',
      }).toMatch(/suryoday/i);
    } catch (error) {
      await test.info().attach('Wrong netbanking redirect: expected Suryoday', {
        body: await bankTab.screenshot(),
        contentType: 'image/png',
      });
      await test.info().attach('Suryoday selection in the payment panel', {
        body: await mf.locator('body').screenshot(),
        contentType: 'image/png',
      });
      throw error;
    } finally {
      await bankTab.close().catch(() => {});
    }
  });

  test('existing order appears as pending in Account All Orders', async ({ dashboardPage: page }) => {
    await openMutualFunds(page);

    const mf = mutualFundsFrame(page);
    const scheme = mf.getByText(/Direct\s*\([GIDC]\)/i).first();
    await expect(scheme).toBeVisible();
    await scheme.click();
    await expect(mf.getByText('Investment Amount', { exact: true })).toBeVisible();

    const schemeName = await mf.getByRole('heading', { level: 1 }).first().innerText();
    await test.step('Account → All Orders lists this scheme as Pending', async () => {
      await mf.getByRole('link', { name: /^account$/i }).first().click();
      const allOrders = mf.getByText(/all orders/i).last();
      await expect(allOrders).toBeVisible({ timeout: 15_000 });
      await allOrders.click();

      const schemeOrder = mf.getByRole('row')
        .filter({ hasText: schemeName })
        .filter({ hasText: /pending/i });
      await expect(
        schemeOrder.first(),
        `Expected ${schemeName} to appear with Pending status in Account → All Orders.`,
      ).toBeVisible({ timeout: 15_000 });
      await expect(schemeOrder.first()).toContainText(schemeName);
      await expect(schemeOrder.first()).toContainText(/pending/i);
    });
  });
});
