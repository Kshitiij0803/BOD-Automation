// @ts-check

const { test: base } = require('@playwright/test');
const { applyRetryTimeouts, expect, scaleTimeout, setTimeoutMultiplier } = require('./helpers/retry-timeouts');
const { loginToDashboard, openDashboard } = require('./helpers/auth');

const extendedTest = base.extend({
  authenticatedDashboardPage: [
    async ({ browser }, use, workerInfo) => {
      // The IPO tests mock API responses with page.route; block the site's
      // service worker so those requests remain visible to Playwright routing.
      const context = await browser.newContext({ serviceWorkers: 'block' });
      const page = await context.newPage();

      try {
        const workerRetry = workerInfo.workerIndex > workerInfo.parallelIndex;
        setTimeoutMultiplier(workerRetry ? 2 : 1);
        page.setDefaultTimeout(scaleTimeout(30_000));
        page.setDefaultNavigationTimeout(scaleTimeout(30_000));
        await loginToDashboard(page);
        setTimeoutMultiplier(1);
        await use(page);
      } finally {
        setTimeoutMultiplier(1);
        try {
          if (browser.browserType().name() === 'chromium') {
            const cacheSession = await context.newCDPSession(page);
            try {
              await cacheSession.send('Network.clearBrowserCache');
            } finally {
              await cacheSession.detach().catch(() => {});
            }
          }
        } finally {
          await context.close();
        }
      }
    },
    { scope: 'worker', timeout: 120_000 },
  ],
  dashboardPage: async ({ authenticatedDashboardPage: page }, use, testInfo) => {
    const multiplier = applyRetryTimeouts(testInfo);
    page.setDefaultTimeout(scaleTimeout(30_000, multiplier));
    page.setDefaultNavigationTimeout(scaleTimeout(30_000, multiplier));
    await openDashboard(page, { timeoutMultiplier: multiplier });
    await use(page);
  },
});

function bindFunctionWithProperties(fn, thisArg) {
  return new Proxy(fn, {
    apply(target, _receiver, args) {
      return Reflect.apply(target, thisArg, args);
    },
    get(target, property) {
      const value = Reflect.get(target, property, target);
      return typeof value === 'function'
        ? bindFunctionWithProperties(value, target)
        : value;
    },
  });
}

const test = new Proxy(extendedTest, {
  get(target, property) {
    if (property === 'setTimeout') {
      return (timeout) => target.setTimeout(scaleTimeout(timeout));
    }
    const value = Reflect.get(target, property, target);
    if (property === 'describe' && typeof value === 'function') {
      return bindFunctionWithProperties(value, target);
    }
    return typeof value === 'function' ? value.bind(target) : value;
  },
});

test.beforeEach(({}, testInfo) => {
  applyRetryTimeouts(testInfo);
});

test.afterEach(() => {
  setTimeoutMultiplier(1);
});

module.exports = { test, expect };
