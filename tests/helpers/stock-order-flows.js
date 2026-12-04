// @ts-check

const { test, expect } = require('../fixtures');
const { VIEW, openStocks } = require('../pages/stocks-page');

async function firstVisible(locators) {
  for (const locator of locators) {
    if (await locator.isVisible().catch(() => false)) return locator;
  }
  return null;
}

async function clickTicketCanvas(page, viewBounds, xRatio, yRatio) {
  // Flutter's semantics host overlays the canvas, and its merged text-field
  // can capture pointer events even over unrelated controls. Temporarily hide
  // that invisible hit layer so the click reaches Flutter's rendered widget.
  const semanticsHost = page.locator('flt-semantics-host');
  const previousDisplay = await semanticsHost.evaluate((host) => {
    const previous = host.style.display;
    host.style.display = 'none';
    return previous;
  });
  const platformViews = page.locator('flt-platform-view');
  const previousPlatformPointerEvents = await platformViews.evaluateAll((nodes) => nodes.map((node) => {
    const previous = node.style.pointerEvents;
    node.style.pointerEvents = 'none';
    return { id: node.id, previous };
  }));
  try {
    const clickX = viewBounds.x + viewBounds.width * xRatio;
    const clickY = viewBounds.y + viewBounds.height * yRatio;
    await page.mouse.click(clickX, clickY);
  } finally {
    await page.evaluate((views) => {
      for (const { id, previous } of views) {
        const node = document.getElementById(id);
        if (node) node.style.pointerEvents = previous;
      }
    }, previousPlatformPointerEvents).catch(() => {});
    await semanticsHost.evaluate((host, display) => { host.style.display = display; }, previousDisplay).catch(() => {});
  }
}

async function getNifty50Watchlist(page) {
  const candidates = [
    page.getByRole('tab', { name: /NIFTY\s*50/i }),
    page.getByRole('button', { name: /^NIFTY\s*50\b/i }),
    page.getByText(/^NIFTY\s*50(?:\s*\(\s*50\s*\)|\s+tab,\s*50 stocks(?:,\s*selected)?)?$/i).first(),
  ];
  let watchlist = null;
  await expect.poll(async () => {
    watchlist = await firstVisible(candidates);
    return Boolean(watchlist);
  }, {
    message: 'Stocks should expose the NIFTY 50 watchlist after the Flutter page finishes rendering.',
    timeout: 15_000,
    intervals: [250, 500, 1_000],
  }).toBe(true);
  return watchlist;
}

function handleInsufficientFunds(action, reason, policy) {
  if (policy === 'skip') {
    test.skip(true, `${action} skipped because of insufficient funds: ${reason}`);
  }
  throw new Error(`${action} stopped before successful completion because of insufficient funds: ${reason}`);
}

async function waitForOrderFlowOutcome(
  page,
  confirmButton,
  successButton,
  action,
  insufficientFundsPolicy = 'skip',
  marginState = null,
) {
  let outcome = null;
  let errorMessage = '';
  const afterMarketAttempt = insufficientFundsPolicy === 'attempt';
  try {
    await expect.poll(async () => {
      if (await confirmButton.isVisible().catch(() => false)) return (outcome = 'confirm');
      if (await successButton.isVisible().catch(() => false)) return (outcome = 'success');

      const alerts = await page.getByRole('alert').allInnerTexts().catch(() => []);
      const pageText = await page.locator('body').innerText().catch(() => '');
      const orderErrorPattern = afterMarketAttempt
        ? /order.{0,80}(?:reject|failed|unable|cannot)|(?:reject|failed|unable).{0,80}order/i
        : /insufficient|margin|reject|failed|unable|invalid|error|cannot|not allowed/i;
      const orderError = alerts.find((text) => orderErrorPattern.test(text));
      const marginError = afterMarketAttempt ? null : pageText.match(
        /(?:insufficient.{0,80}(?:margin|balance|funds)|(?:margin|balance|funds).{0,80}insufficient|not enough.{0,80}(?:margin|balance|funds))/i,
      );
      const appError = pageText.match(afterMarketAttempt
        ? /order.{0,80}(?:failed|rejected)|(?:failed|rejected).{0,80}order/i
        : /(?:failed to fetch.{0,80}(?:margin|charge)|order.{0,80}(?:failed|rejected)|required margin.{0,120}available margin)/i);
      if (orderError || marginError || appError) {
        errorMessage = orderError?.trim() || marginError?.[0] || appError?.[0] || 'The order was rejected.';
        return (outcome = 'error');
      }
      // BOD (after-market) orders must be submitted regardless of the margin
      // preview. That response is informational in this window, not a gate.
      const margin = afterMarketAttempt ? null : marginState?.latest;
      if (margin) {
        const requiredMargin = Number(margin.totalMargin);
        const availableMargin = Number(margin.availableBal);
        const shortfall = Number(margin.insufficientBal);
        if (Number.isFinite(requiredMargin) && Number.isFinite(availableMargin) &&
            (shortfall > 0 || availableMargin < requiredMargin)) {
          errorMessage = `Insufficient margin: required ₹${requiredMargin.toFixed(2)}, ` +
            `available ₹${availableMargin.toFixed(2)}, shortfall ₹${Number.isFinite(shortfall)
              ? shortfall.toFixed(2)
              : Math.max(0, requiredMargin - availableMargin).toFixed(2)}.`;
          return (outcome = 'error');
        }
      }
      return null;
    }, {
      message: `${action} should be confirmed, succeed, or show a visible order error.`,
      timeout: 30_000,
    }).not.toBeNull();
  } catch (error) {
    const ticket = page.getByRole('dialog').last();
    if (!(await ticket.isVisible().catch(() => false))) throw error;
    if (!errorMessage) {
      const ticketText = (await ticket.innerText().catch(() => '')).replace(/\s+/g, ' ').trim();
      errorMessage = `The order ticket remained open without a confirmation or visible error.` +
        `${ticketText ? ` Ticket details: ${ticketText}.` : ''}`;
    }
  }

  if (outcome === 'error' || !outcome) {
    if (/(?:insufficient.{0,80}(?:margin|balance|funds)|(?:margin|balance|funds).{0,80}insufficient|not enough.{0,80}(?:margin|balance|funds))/i.test(errorMessage)) {
      handleInsufficientFunds(action, errorMessage, insufficientFundsPolicy);
    }
    await test.info().attach(`${action} did not complete`, {
      body: await page.screenshot({ animations: 'disabled' }),
      contentType: 'image/png',
    });
    throw new Error(`${action} was not accepted by the app: ${errorMessage}`);
  }
  return outcome;
}

function watchOrderMarginResponses(page) {
  const state = { latest: null };
  const listener = (response) => {
    if (!response.url().includes('/bff/stocks/api/v2/orders/margin') || response.request().method() !== 'POST') {
      return;
    }
    response.json()
      .then((body) => {
        if (body?.data) state.latest = body.data;
      })
      .catch(() => {});
  };
  page.on('response', listener);
  return { state, stop: () => page.off('response', listener) };
}

async function placeStockOrder(page, productType, stockSymbol = 'ADANIENT', insufficientFundsPolicy = 'skip') {
  await openStocks(page);

  const view = page.locator(VIEW);
  const bounds = await view.boundingBox();
  if (!bounds) throw new Error('Stocks Flutter view is not visible.');
  await view.click({ position: { x: bounds.width * 0.07, y: bounds.height * 0.23 } });
  const nifty50Watchlist = await getNifty50Watchlist(page);
  await expect(nifty50Watchlist).toBeVisible({ timeout: 15_000 });
  await nifty50Watchlist.click();
  await expect(nifty50Watchlist).toHaveAttribute('aria-selected', 'true');

  const stockRow = page.getByRole('button', { name: new RegExp(stockSymbol, 'i') }).first();
  await expect(stockRow, `${stockSymbol} should be listed in the NIFTY 50 watchlist.`).toBeVisible({ timeout: 20_000 });
  await stockRow.click();
  await expect(page.locator('body')).toContainText(new RegExp(stockSymbol, 'i'));

  const buyButton = page.getByRole('button', { name: /^buy$/i }).last();
  await expect(buyButton, `${stockSymbol} details should provide a Buy action.`).toBeVisible();
  await buyButton.click();
  const orderDialog = page.getByRole('dialog');
  await expect(orderDialog, `Buy should open the ${stockSymbol} order ticket.`).toBeVisible();
  const marginWatcher = watchOrderMarginResponses(page);
  const productSelector = orderDialog.getByRole('textbox', { name: /Delivery.*Intraday.*MTF/i });
  await expect(productSelector, 'The order ticket product selector should finish rendering.')
    .toBeVisible({ timeout: 15_000 });
  const ticketBounds = await view.boundingBox();
  if (!ticketBounds) throw new Error('Stocks Flutter view is not visible.');
  // The order ticket product selectors are rendered in Flutter's canvas,
  // without separate accessible buttons.
  const productTypePositions = { Delivery: 0.354, Intraday: 0.423, MTF: 0.486 };
  const productTypeX = productTypePositions[productType];
  if (productTypeX === undefined) throw new Error(`Unsupported stock order product type: ${productType}`);
  const ticketBeforeProductSelection = await view.screenshot();
  await view.click({ position: { x: ticketBounds.width * productTypeX, y: ticketBounds.height * 0.18 } });
  await expect.poll(async () => !(await view.screenshot()).equals(ticketBeforeProductSelection), {
    message: `Selecting ${productType} should visibly update the ${stockSymbol} order ticket.`,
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
  await test.info().attach(`${stockSymbol} order form before submit`, {
    body: await page.screenshot({ animations: 'disabled' }),
    contentType: 'image/png',
  });

  if (insufficientFundsPolicy === 'attempt') {
    // BOD does not gate order submission on the margin API response.
    marginWatcher.stop();
  } else {
    await expect.poll(() => marginWatcher.state.latest, {
      message: 'The order ticket should return its margin calculation before submission.',
      timeout: 15_000,
    }).not.toBeNull();
    const margin = marginWatcher.state.latest;
    marginWatcher.stop();
    const requiredMargin = Number(margin.totalMargin);
    const availableMargin = Number(margin.availableBal);
    const marginShortfall = Number(margin.insufficientBal);
    if (marginShortfall > 0 || availableMargin < requiredMargin) {
      const reason =
        `Insufficient margin for ${productType} ${stockSymbol}: required ₹${requiredMargin.toFixed(2)}, ` +
        `available ₹${availableMargin.toFixed(2)}, shortfall ₹${marginShortfall.toFixed(2)}.`;
      await test.info().attach(`${stockSymbol} margin check`, {
        body: Buffer.from(JSON.stringify({ requiredMargin, availableMargin, marginShortfall, reason }, null, 2)),
        contentType: 'application/json',
      });
      handleInsufficientFunds(`${productType} ${stockSymbol} order placement`, reason, insufficientFundsPolicy);
    }
  }

  // Submit through Flutter's rendered sticky footer; the semantics layer can
  // focus this button without dispatching its tap action.
  await clickTicketCanvas(page, ticketBounds, 0.5, 0.907);
  const confirmButton = page.getByRole('button', { name: /^confirm$/i }).last();
  const goToOrders = page.getByRole('button', { name: /go to orders/i }).last();
  // Submit the order without a client-side balance precheck. The app decides
  // whether it can accept the order and may show an AMO confirmation or error.
  const nextStep = await waitForOrderFlowOutcome(
    page,
    confirmButton,
    goToOrders,
    'Order placement',
    insufficientFundsPolicy,
    marginWatcher.state,
  );
  if (nextStep === 'confirm') {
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

  const pendingStockOrder = page.getByRole('button', {
    name: new RegExp(`^Name ${stockSymbol} Quantity 0 of 1 Avg Price .* Status Pending$`, 'i'),
  }).first();
  await expect(pendingStockOrder, `The new ${stockSymbol} order should appear as one pending share.`)
    .toBeVisible({ timeout: 20_000 });
  // The product sublabel is visible in the Orders screenshot, but Flutter
  // omits it from the accessible button text used by this locator.
  await test.info().attach(`${stockSymbol} order in Orders book`, {
    body: await page.screenshot({ animations: 'disabled' }),
    contentType: 'image/png',
  });
}

async function placeNiftyOptionOrder(page, insufficientFundsPolicy = 'skip') {
  await openStocks(page);

  const niftyIndexCandidates = [
    page.getByRole('group', { name: /Indices Group/i })
      .getByRole('button', { name: /^NIFTY\s+[\d,]+(?:\.\d+)?(?:\s|$)/i }).first(),
    page.getByRole('button', { name: /^NIFTY(?:\s+50)?\s+[\d,]+(?:\.\d+)?/i }).first(),
    page.getByRole('button', { name: /^NIFTY\s+[\d,]+(?:\.\d+)?/i }).first(),
    page.getByText(/^NIFTY(?:\s+50)?\s+[\d,]+(?:\.\d+)?/i),
  ];
  let niftyIndex = null;
  await expect.poll(async () => {
    niftyIndex = await firstVisible(niftyIndexCandidates);
    return Boolean(niftyIndex);
  }, {
    message: 'The Stocks page should load a clickable NIFTY index quote.',
    timeout: 20_000,
    intervals: [250, 500, 1_000, 2_000],
  }).toBe(true);
  await niftyIndex.click();

  const details = page.getByRole('group', { name: /stockdetails/i });
  await expect(details, 'Selecting NIFTY should open its index details.').toBeVisible();
  const optionsTabCandidates = [
    details.getByRole('tab', { name: 'Options', exact: true }),
    details.getByRole('button', { name: 'Options', exact: true }),
    details.getByText('Options', { exact: true }),
  ];
  let optionsTab = null;
  await expect.poll(async () => {
    optionsTab = await firstVisible(optionsTabCandidates);
    return Boolean(optionsTab);
  }, {
    message: 'NIFTY details should render an Options section.',
    timeout: 15_000,
    intervals: [250, 500, 1_000],
  }).toBe(true);
  await optionsTab.click();
  if (await optionsTab.getAttribute('role').catch(() => null) === 'tab') {
    await expect(optionsTab).toHaveAttribute('aria-selected', 'true');
  }

  const optionsPanel = page.getByRole('tabpanel').last();
  const callOption = optionsPanel.getByRole('button', { name: 'Call', exact: true });
  await expect(callOption, 'NIFTY options should offer Call contracts.').toBeVisible();
  await callOption.click();

  const nearestExpiry = optionsPanel.getByRole('button', {
    name: /^\d{2}\s+[A-Za-z]{3}\s+\d{2}$/,
  }).first();
  await expect(nearestExpiry, 'NIFTY options should offer an expiry date.').toBeVisible();
  await nearestExpiry.click();

  await expect.poll(async () => /\bLTP\b/i.test(await optionsPanel.innerText().catch(() => '')), {
    message: 'NIFTY option chain should load before selecting a contract.',
    timeout: 30_000,
  }).toBe(true);
  const optionLabel = 'first visible NIFTY option strike';

  const marginWatcher = watchOrderMarginResponses(page);
  const view = page.locator(VIEW);
  const optionChainBounds = await view.boundingBox();
  if (!optionChainBounds) throw new Error('The NIFTY option chain is not visible.');
  // Flutter paints option rows on canvas. The Strike column is a label; the
  // LTP cell opens the option order pad.
  await view.click({
    position: { x: optionChainBounds.width * 0.88, y: optionChainBounds.height * 0.365 },
  });
  const dialogOrderPad = page.getByRole('dialog').last();
  const groupOrderPad = page.getByRole('group').filter({ hasText: /\b(?:CE|PE)\b/i }).last();
  await expect.poll(async () =>
    await dialogOrderPad.isVisible().catch(() => false) ||
    await groupOrderPad.isVisible().catch(() => false), {
    message: 'Selecting a NIFTY option should open its mini order pad.',
    timeout: 15_000,
  }).toBe(true);
  const orderPad = await dialogOrderPad.isVisible().catch(() => false) ? dialogOrderPad : groupOrderPad;
  await expect(orderPad).toContainText(/\b(?:CE|PE)/i);

  const marketPriceCheckbox = orderPad.getByRole('checkbox', { name: /market price/i });
  if (await marketPriceCheckbox.count()) {
    if (await marketPriceCheckbox.isChecked()) await marketPriceCheckbox.uncheck();
  } else {
    const marketPriceButton = orderPad.getByRole('button', { name: /market price/i });
    if (await marketPriceButton.count()) {
      await marketPriceButton.click();
    } else {
      const view = page.locator(VIEW);
      const bounds = await view.boundingBox();
      if (!bounds) throw new Error('The NIFTY option order pad is not visible.');
      // Flutter paints the Market Price checkbox on canvas when it has no
      // checkbox or button semantics.
      await view.click({ position: { x: bounds.width * 0.345, y: bounds.height * 0.428 } });
    }
  }

  let displayedOptionPrice = null;
  await expect.poll(async () => {
    const ticketText = await orderPad.innerText().catch(() => '');
    displayedOptionPrice = ticketText.match(/\b(?:CE|PE)\s*₹?\s*([\d,]+(?:\.\d{1,2})?)/i)?.[1] || null;
    return displayedOptionPrice;
  }, {
    message: 'Wait for the selected option quote before setting the limit price.',
    timeout: 30_000,
  }).not.toBeNull();

  const priceFieldCandidates = [
    orderPad.getByRole('textbox', { name: /(?:limit|order|option)?\s*price|ltp/i }),
    orderPad.locator('input[aria-label*="price" i], input[placeholder*="price" i], input[name*="price" i]'),
  ];
  let limitPriceField = null;
  for (const candidate of priceFieldCandidates) {
    if (await candidate.count() && await candidate.first().isVisible().catch(() => false)) {
      limitPriceField = candidate.first();
      break;
    }
  }
  if (!limitPriceField) {
    // Flutter exposes both quantity and price as unlabeled textboxes. Select
    // the left-most visible field: the order pad places Price before Qty even
    // when both inputs share semantic containers with buttons.
    const textboxes = orderPad.getByRole('textbox');
    const textboxCount = await textboxes.count();
    const visibleFields = [];
    for (let index = 0; index < textboxCount; index += 1) {
      const candidate = textboxes.nth(index);
      if (!await candidate.isVisible().catch(() => false)) continue;
      const x = await candidate.evaluate((input) => input.getBoundingClientRect().x).catch(() => Number.POSITIVE_INFINITY);
      visibleFields.push({ candidate, x });
    }
    visibleFields.sort((left, right) => left.x - right.x);
    limitPriceField = visibleFields[0]?.candidate || null;
  }
  if (!limitPriceField) throw new Error('The NIFTY option order pad did not expose a limit-price textbox.');
  await expect(limitPriceField, 'The option order pad should expose a limit-price field.')
    .toBeVisible();
  const expectedOptionPrice = Number(displayedOptionPrice.replace(/,/g, ''));
  const optionPriceIsEntered = async () => {
    const entered = Number((await limitPriceField.inputValue()).replace(/[₹,\s]/g, ''));
    return Number.isFinite(entered) && entered === expectedOptionPrice;
  };
  let optionPriceEntered = false;
  try {
    await limitPriceField.fill(String(expectedOptionPrice));
    await expect.poll(optionPriceIsEntered, {
      message: 'The option limit-price field should retain the selected contract quote.',
      timeout: 2_000,
    }).toBe(true);
    optionPriceEntered = true;
  } catch {}

  if (!optionPriceEntered) {
    // Flutter's controlled price input may discard Playwright's fill event;
    // keyboard entry updates the same field through its normal input path.
    await limitPriceField.click();
    await page.keyboard.press(process.platform === 'darwin' ? 'Meta+A' : 'Control+A');
    await page.keyboard.type(String(expectedOptionPrice));
    await page.keyboard.press('Tab');
    await expect.poll(optionPriceIsEntered, {
      message: 'The option limit-price field should retain the quote after keyboard entry.',
      timeout: 5_000,
    }).toBe(true);
  }
  await expect(orderPad, 'Use the selected option quote as the limit price.')
    .not.toContainText(/Please enter a valid price/i);

  if (insufficientFundsPolicy === 'attempt') {
    // After hours, submit the AMO attempt without a client-side funds gate.
    marginWatcher.stop();
  } else {
    await expect.poll(() => marginWatcher.state.latest, {
      message: 'The option ticket should return its margin calculation before submission.',
      timeout: 15_000,
    }).not.toBeNull();
    const margin = marginWatcher.state.latest;
    marginWatcher.stop();
    const requiredMargin = Number(margin.totalMargin);
    const availableMargin = Number(margin.availableBal);
    const marginShortfall = Number(margin.insufficientBal);
    if (marginShortfall > 0 || availableMargin < requiredMargin) {
      const reason =
        `Insufficient margin for NIFTY option ${optionLabel}: required ₹${requiredMargin.toFixed(2)}, ` +
        `available ₹${availableMargin.toFixed(2)}, shortfall ₹${marginShortfall.toFixed(2)}.`;
      await test.info().attach('NIFTY option margin check', {
        body: Buffer.from(JSON.stringify({ requiredMargin, availableMargin, marginShortfall, reason }, null, 2)),
        contentType: 'application/json',
      });
      handleInsufficientFunds('NIFTY option order placement', reason, insufficientFundsPolicy);
    }
  }

  await test.info().attach('NIFTY option order form before submit', {
    body: await page.screenshot({ animations: 'disabled' }),
    contentType: 'image/png',
  });
  await orderPad.getByRole('button', { name: /^(?:place order|buy)$/i }).last().click();

  const confirmButton = page.getByRole('button', { name: /^confirm$/i }).last();
  const goToOrders = page.getByRole('button', { name: /go to orders/i }).last();
  const outcome = await waitForOrderFlowOutcome(
    page,
    confirmButton,
    goToOrders,
    'NIFTY option order placement',
    insufficientFundsPolicy,
    marginWatcher.state,
  );
  if (outcome === 'confirm') {
    await confirmButton.click();
    await expect(goToOrders, 'The app should confirm the NIFTY option order.')
      .toBeVisible({ timeout: 30_000 });
  }
  await expect(goToOrders, 'The NIFTY option order confirmation should provide Go to Orders.')
    .toBeVisible({ timeout: 30_000 });
  await goToOrders.click();
  await expect(page.getByRole('button', { name: /^Orders(?:\s*\(\d+\))?$/i }).last())
    .toBeVisible({ timeout: 15_000 });
}

async function modifyPendingStockOrder(page, productType, stockSymbol = 'ADANIENT', insufficientFundsPolicy = 'skip') {
  await openStocks(page);
  const view = page.locator(VIEW);
  const bookNavigation = page.getByRole('button', { name: /^Book(?:\s+selected)?$/i });
  await expect(bookNavigation, 'Stocks should provide Book navigation.').toBeVisible();
  await bookNavigation.click();
  const ordersTab = page.getByRole('button', { name: /^Orders(?:\s*\(\d+\))?$/i }).last();
  await expect(ordersTab, 'The order book should provide its Orders tab.').toBeVisible({ timeout: 15_000 });
  const orderBookResponsePromise = page.waitForResponse((response) =>
    response.url().includes('/bff/stocks/api/v2/orders/book') &&
    response.request().method() === 'GET' &&
    response.ok(), { timeout: 15_000 });
  await ordersTab.click();
  const orderBookResponse = await orderBookResponsePromise;
  const orderBook = await orderBookResponse.json();

  const pendingStockOrders = page.getByRole('button', {
    name: new RegExp(`^Name ${stockSymbol} Quantity 0 of \\d+ Avg Price .* Status Pending$`, 'i'),
  });
  const apiProductNames = { Delivery: 'DELIVERY', Intraday: 'INTRADAY', MTF: 'MTF' };
  const expectedProduct = apiProductNames[productType];
  if (!expectedProduct) throw new Error(`Unsupported stock order product type: ${productType}`);
  const pendingApiOrders = (orderBook.data || []).filter((order) =>
    String(order.symbol || '').toUpperCase() === stockSymbol.toUpperCase() &&
    String(order.status || '').toLowerCase() === 'pending');
  const findMatchingOrderIndex = (orders) => orders.findIndex((order) =>
    String(order.exchange || '').toUpperCase() === 'NSE' &&
    String(order.product || '').toUpperCase() === expectedProduct);
  let matchingOrderIndex = findMatchingOrderIndex(pendingApiOrders);
  if (matchingOrderIndex < 0) {
    const positionsTab = page.getByRole('button', { name: /^Positions(?:\s*\(\d+\))?$/i }).last();
    try {
      await expect.poll(async () => {
        await positionsTab.click();
        const refreshedOrderBookPromise = page.waitForResponse((response) =>
          response.url().includes('/bff/stocks/api/v2/orders/book') &&
          response.request().method() === 'GET' &&
          response.ok(), { timeout: 15_000 });
        await ordersTab.click();
        const refreshedOrderBook = await (await refreshedOrderBookPromise).json();
        const refreshedPendingOrders = (refreshedOrderBook.data || []).filter((order) =>
          String(order.symbol || '').toUpperCase() === stockSymbol.toUpperCase() &&
          String(order.status || '').toLowerCase() === 'pending');
        matchingOrderIndex = findMatchingOrderIndex(refreshedPendingOrders);
        return matchingOrderIndex;
      }, {
        message: `Wait for a pending NSE ${stockSymbol} ${productType} order to appear in the order book.`,
        timeout: 30_000,
        intervals: [1_000, 2_000, 3_000],
      }).toBeGreaterThanOrEqual(0);
    } catch {}
  }
  if (matchingOrderIndex < 0) {
    await test.info().attach(`${stockSymbol} pending orders before quantity modification`, {
      body: await page.screenshot({ animations: 'disabled' }),
      contentType: 'image/png',
    });
    const orderBookDom = await page.locator('body').evaluate((body) => ({
      text: body.innerText,
      matchingNodes: Array.from(body.querySelectorAll('*'))
        .filter((element) => /INTRADAY|DELIVERY|MTF/i.test(`${element.getAttribute('aria-label') || ''} ${element.textContent || ''}`))
        .slice(0, 80)
        .map((element) => ({
          tag: element.tagName,
          role: element.getAttribute('role'),
          ariaLabel: element.getAttribute('aria-label'),
          text: (element.innerText || element.textContent || '').trim().slice(0, 120),
          className: typeof element.className === 'string' ? element.className : '',
          rect: (() => {
            const { x, y, width, height } = element.getBoundingClientRect();
            return { x, y, width, height };
          })(),
        })),
    }));
    await test.info().attach(`${stockSymbol} order book rendered labels`, {
      body: Buffer.from(JSON.stringify(orderBookDom, null, 2)),
      contentType: 'application/json',
    });
    const reason = `No pending NSE ${stockSymbol} ${productType} order exists to modify.`;
    if (insufficientFundsPolicy === 'skip') test.skip(true, reason);
    throw new Error(reason);
  }
  await expect.poll(() => pendingStockOrders.count(), {
    message: `The visible order book should include the pending ${stockSymbol} ${productType} order.`,
    timeout: 15_000,
  }).toBeGreaterThan(matchingOrderIndex);
  const pendingStockOrder = pendingStockOrders.nth(matchingOrderIndex);
  const orderDescription = await pendingStockOrder.evaluate((element) => ({
    ariaLabel: element.getAttribute('aria-label') || '',
    text: element.innerText || element.textContent || '',
  }));
  const currentQuantityMatch = `${orderDescription.ariaLabel} ${orderDescription.text}`
    .match(/Quantity\s+0\s+of\s+(\d+)/i);
  if (!currentQuantityMatch) {
    throw new Error(`Could not read the pending ${stockSymbol} order quantity: ${JSON.stringify(orderDescription)}`);
  }
  const currentQuantity = Number(currentQuantityMatch[1]);
  const requestedQuantity = currentQuantity + 1;
  const modifyButton = pendingStockOrder.getByRole('button', { name: /^modify$/i });
  await expect(modifyButton, `The pending ${productType} order should expose Modify.`).toBeVisible();
  await modifyButton.click();
  const modifyDialog = page.getByRole('dialog').last();
  await expect(modifyDialog, `Modify should open the ${productType} order ticket.`).toBeVisible();

  const ticketBeforeQuantityChange = await view.screenshot();
  const modifyTicketBounds = await view.boundingBox();
  if (!modifyTicketBounds) throw new Error('Stocks Flutter view is not visible.');
  const marginWatcher = watchOrderMarginResponses(page);
  // The quantity increment control is painted in Flutter's order ticket.
  await view.click({ position: { x: modifyTicketBounds.width * 0.65, y: modifyTicketBounds.height * 0.292 } });
  await expect.poll(async () => !(await view.screenshot()).equals(ticketBeforeQuantityChange), {
    message: `Changing ${productType} quantity from ${currentQuantity} to ${requestedQuantity} should update the order ticket.`,
    timeout: 5_000,
  }).toBe(true);

  const updatedStockOrders = page.getByRole('button', {
    name: new RegExp(`^Name ${stockSymbol} Quantity 0 of ${requestedQuantity} Avg Price .* Status Pending$`, 'i'),
  });
  const previousRequestedQuantityCount = await updatedStockOrders.count();
  const submitModification = modifyDialog.getByRole('button', { name: /^modify(?: order)?$/i }).last();
  await expect(submitModification, 'The modified order ticket should expose a Modify action.')
    .toBeEnabled({ timeout: 15_000 });
  await submitModification.click();

  const modifyConfirmButton = page.getByRole('button', { name: /^confirm$/i }).last();
  const modifySuccessButton = page.getByRole('button', { name: /^go to orders$/i }).last();
  let modificationOutcome;
  try {
    modificationOutcome = await waitForOrderFlowOutcome(
      page,
      modifyConfirmButton,
      modifySuccessButton,
      'Order quantity modification',
      insufficientFundsPolicy,
      marginWatcher.state,
    );
  } catch (error) {
    const margin = marginWatcher.state.latest;
    marginWatcher.stop();
    const requiredMargin = Number(margin?.totalMargin);
    const availableMargin = Number(margin?.availableBal);
    const marginShortfall = Number(margin?.insufficientBal);
    if (margin && (marginShortfall > 0 || availableMargin < requiredMargin)) {
      const reason = `Order modification was not accepted because available margin ` +
        `(₹${availableMargin.toFixed(2)}) is below required margin (₹${requiredMargin.toFixed(2)}).`;
      if (insufficientFundsPolicy === 'skip') test.skip(true, reason);
      throw new Error(reason);
    }
    throw error;
  }
  marginWatcher.stop();
  if (modificationOutcome === 'confirm') {
    await modifyConfirmButton.click();
    await expect(modifySuccessButton, 'The app should confirm the order modification.')
      .toBeVisible({ timeout: 30_000 });
  }
  await expect(modifySuccessButton, 'The app should show an Order modified confirmation.')
    .toBeVisible({ timeout: 30_000 });
  await modifySuccessButton.click();
  await expect.poll(() => updatedStockOrders.count(), {
    message: `The pending ${productType} ${stockSymbol} order quantity should update from ${currentQuantity} to ${requestedQuantity}.`,
    timeout: 30_000,
  }).toBeGreaterThan(previousRequestedQuantityCount);
  await test.info().attach(`${productType} ${stockSymbol} order modified to quantity ${requestedQuantity}`, {
    body: await page.screenshot({ animations: 'disabled' }),
    contentType: 'image/png',
  });
}


module.exports = { placeStockOrder, modifyPendingStockOrder, placeNiftyOptionOrder };
