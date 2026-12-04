// @ts-check

const { getTimeoutMultiplier, scaleTimeout } = require('./retry-timeouts');

async function gotoWithNetworkRetry(page, url, { timeout = 20_000, attempts = 3 } = {}) {
  const navigationTimeout = scaleTimeout(timeout, getTimeoutMultiplier());
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      await page.goto(url, { waitUntil: 'commit', timeout: navigationTimeout });
      return;
    } catch (error) {
      const transientNavigationError =
        /ERR_NETWORK_CHANGED|ERR_QUIC_PROTOCOL_ERROR|ERR_HTTP2_PROTOCOL_ERROR|ERR_CONNECTION_RESET/.test(String(error));
      if (!transientNavigationError || attempt === attempts) throw error;
      await page.waitForTimeout(attempt * 1_000);
    }
  }
}

module.exports = { gotoWithNetworkRetry };
