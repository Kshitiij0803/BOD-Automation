// @ts-check

const { test } = require('../../fixtures');
const { placeStockOrder, modifyPendingStockOrder, placeNiftyOptionOrder } = require('../../helpers/stock-order-flows');
const { isOrderFundsCheckWindow } = require('./stocks-helpers');

const orderScenarios = [
  {
    name: 'BOD off-market',
    shouldRunNow: () => !isOrderFundsCheckWindow(),
    // BOD runs from 4:00 PM to 9:00 AM: always submit, regardless of margin.
    insufficientFundsPolicy: 'attempt',
    serial: false,
  },
  {
    name: 'Daytime',
    shouldRunNow: isOrderFundsCheckWindow,
    insufficientFundsPolicy: 'skip',
    serial: true,
  },
];

for (const scenario of orderScenarios) {
  // Decide once at launch so an inactive time window is skipped before the
  // dashboard fixture logs in or opens a browser page for each test.
  const shouldRunScenario = scenario.shouldRunNow();
  const describe = shouldRunScenario
    ? (scenario.serial ? test.describe.serial : test.describe)
    : test.describe.skip;

  describe(`${scenario.name} order placement and modification`, () => {
    test(`${scenario.name} NIFTY option order placement`, async ({ dashboardPage: page }) => {
      test.setTimeout(180_000);
      await placeNiftyOptionOrder(page, scenario.insufficientFundsPolicy);
    });

    const productTypes = ['Delivery', 'Intraday', 'MTF'];

    for (const productType of productTypes) {
      test(`${scenario.name} ${productType} order placement`, async ({ dashboardPage: page }) => {
        test.setTimeout(180_000);
        await placeStockOrder(page, productType, 'ADANIENT', scenario.insufficientFundsPolicy);
      });
    }

    for (const productType of productTypes) {
      test(`${scenario.name} ${productType} order modification`, async ({ dashboardPage: page }) => {
        test.setTimeout(180_000);
        await modifyPendingStockOrder(page, productType, 'ADANIENT', scenario.insufficientFundsPolicy);
      });
    }
  });
}
