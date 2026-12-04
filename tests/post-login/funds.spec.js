// @ts-check

const { test, expect } = require('../fixtures');
const { openDashboard } = require('../helpers/auth');
const { STOCKS_URL } = require('../pages/stocks-page');
const { VIEW, enableFlutterAccessibility } = require('../pages/flutter-app');

const DEPOSIT_AMOUNT = '10';

async function openFunds(page) {
  await openDashboard(page);
  await expect(page.locator(VIEW)).toBeVisible({ timeout: 15_000 });
  await enableFlutterAccessibility(page);

  const stocksButton = page.getByRole('button', { name: 'Stocks', exact: true });
  await expect(stocksButton).toBeVisible({ timeout: 15_000 });
  await stocksButton.click();
  await expect(page).toHaveURL(STOCKS_URL);
  await expect(page.locator(`${VIEW} canvas`)).toBeVisible();
  await enableFlutterAccessibility(page);

  const fundsButton = page.getByRole('button', { name: 'Funds', exact: true });
  if (await fundsButton.isVisible().catch(() => false)) {
    await fundsButton.click();
  } else {
    const view = page.locator(VIEW);
    const bounds = await view.boundingBox();
    if (!bounds) throw new Error('Stocks Flutter view is not visible.');
    await view.click({ position: { x: bounds.width * 0.55, y: bounds.height * 0.23 } });
  }
  await expect(page).toHaveURL(STOCKS_URL);
  await expect(page.locator(`${VIEW} canvas`)).toBeVisible();
  await expect(page.getByRole('button', { name: /add funds/i }).first()).toBeVisible({ timeout: 15_000 });
}

async function openFundsHistory(page) {
  await openFunds(page);
  const history = page.getByRole('button', { name: /funds history/i });
  await expect(history, 'Funds should provide a History section.').toBeVisible({ timeout: 15_000 });
  await history.click();

  const historyPanel = page.getByRole('group', { name: 'FundsHistoryModal' });
  await expect(historyPanel).toBeVisible();
  await expect.poll(() => historyPanel.innerText(), {
    message: 'Funds History should finish loading transactions.',
    timeout: 15_000,
  }).toMatch(/(?:\d+\s+Transactions|no transactions)/i);
  return historyPanel;
}

test.describe('Funds section', () => {
  test('failed net banking deposit is recorded as Failed in Funds History', async ({ dashboardPage: page }) => {
    test.setTimeout(120_000);
    await openFunds(page);

    const depositEntry = () => page.getByRole('button', {
      name: new RegExp(`Added Net Banking .*₹\\s*${DEPOSIT_AMOUNT}\\s*\\.?\\s*00`, 'i'),
    }).first();

    await page.getByRole('button', { name: /add funds/i }).first().click();

    const netBankingOption = page.getByRole('radio', { name: /pay via netbanking/i });
    if (!(await netBankingOption.isVisible().catch(() => false))) {
      const view = page.locator(VIEW);
      const bounds = await view.boundingBox();
      if (!bounds) throw new Error('The Add Funds drawer is not visible.');
      // Payment methods overflow the Add Funds drawer on a 720px viewport.
      await page.mouse.move(
        bounds.x + bounds.width * 0.9,
        bounds.y + bounds.height * 0.72,
      );
      await page.mouse.wheel(0, 500);
    }
    await expect(netBankingOption, 'Add Funds should offer Net Banking.').toBeVisible();
    if (await netBankingOption.getAttribute('aria-checked') !== 'true') {
      await netBankingOption.click();
    }
    await expect(netBankingOption).toHaveAttribute('aria-checked', 'true');

    const amountField = page.getByRole('textbox', { name: '0.00', exact: true });
    await expect(amountField, 'Add Funds should show an amount field.').toBeVisible();
    await amountField.click();
    await amountField.press('ControlOrMeta+A');
    await amountField.press('Backspace');
    await amountField.pressSequentially(DEPOSIT_AMOUNT);
    await amountField.press('Tab');
    await expect(amountField).toHaveValue(new RegExp(`^₹?\\s?${DEPOSIT_AMOUNT}(?:\\.00)?$`));
    await expect(netBankingOption).toHaveAttribute('aria-checked', 'true');

    const submitButton = page.getByRole('button', { name: /^add funds$/i }).last();
    await expect(submitButton, 'The Net Banking deposit should be ready to submit.').toBeEnabled();
    const bankTabPromise = page.context().waitForEvent('page', { timeout: 30_000 });
    await submitButton.click();
    const bankTab = await bankTabPromise;

    try {
      await expect.poll(async () => {
        const currentUrl = bankTab.url();
        return currentUrl && currentUrl !== 'about:blank' && new URL(currentUrl).host !== new URL(page.url()).host;
      }, {
        timeout: 30_000,
        message: 'Net Banking should open the selected bank or payment gateway in a new tab.',
      }).toBe(true);
      await bankTab.waitForLoadState('domcontentloaded', { timeout: 15_000 }).catch(() => {});
      await bankTab.waitForLoadState('load', { timeout: 10_000 }).catch(() => {});
      await test.info().attach('Net Banking redirect before cancellation', {
        body: await bankTab.screenshot({ animations: 'disabled' }),
        contentType: 'image/png',
      });
    } finally {
      // This is the negative path: close the bank page without entering
      // credentials, approving the payment, or submitting anything there.
      await bankTab.close().catch(() => {});
    }

    // The gateway callback can take time to update history. Reopen the panel to
    // fetch a fresh transaction list between bounded waits instead of polling a
    // stale modal snapshot.
    await openFundsHistory(page);
    let depositFound = false;
    for (let refresh = 0; refresh < 4; refresh += 1) {
      try {
        await expect.poll(() => depositEntry().count(), {
          message: `Funds History should render the ₹${DEPOSIT_AMOUNT} Net Banking deposit.`,
          timeout: 10_000,
          intervals: [250, 500, 1_000, 2_000],
        }).toBeGreaterThan(0);
        depositFound = true;
        break;
      } catch {
        if (refresh < 3) await openFundsHistory(page);
      }
    }
    expect(depositFound, `Funds History should render the ₹${DEPOSIT_AMOUNT} Net Banking deposit.`).toBe(true);

    await expect(depositEntry(), `The ₹${DEPOSIT_AMOUNT} deposit should be marked Failed after closing Net Banking.`)
      .toHaveAccessibleName(/failed/i);
  });
});
