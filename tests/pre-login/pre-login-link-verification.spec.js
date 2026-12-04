// Pre-login popup, login form, page status, navigation, and footer link verification.

// @ts-check

const { test, expect } = require('../fixtures');
const { scaleTimeout } = require('../helpers/retry-timeouts');

test.beforeEach(async ({ page }, testInfo) => {
  const multiplier = Math.max(1, testInfo.retry + 1);
  page.setDefaultTimeout(scaleTimeout(30_000, multiplier));
  page.setDefaultNavigationTimeout(scaleTimeout(30_000, multiplier));
});
const fs = require('node:fs/promises');
const path = require('node:path');
const { ENVIRONMENT_URLS } = require('../helpers/environments');

const CUG_URL = ENVIRONMENT_URLS.CUG;
const LOGIN_URL = new URL('/login', CUG_URL).href;
const CONTACT_FIELD_NAME = 'Your Phone Number / Email ID';

async function closeInvestorAwarenessPopup(page) {
  const popup = page.locator('#sebiModalOverlay');
  if (!(await popup.isVisible().catch(() => false))) return false;

  const crossButton = popup.getByRole('button', { name: 'Close Investor Awareness Modal' });
  await expect(crossButton, 'Investor Awareness popup should expose its close cross.').toBeVisible();
  await crossButton.click();
  await expect(popup, 'Investor Awareness popup should close after clicking its cross.').toBeHidden();
  return true;
}

function normalizeCugPageUrl(rawUrl, baseUrl) {
  try {
    const url = new URL(rawUrl, baseUrl);
    if (url.origin !== new URL(CUG_URL).origin) return null;
    if (/\.(?:avif|css|gif|ico|jpe?g|js|map|mp4|pdf|png|svg|webp|woff2?)(?:$|\?)/i.test(url.pathname)) {
      return null;
    }
    url.hash = '';
    url.search = '';
    return url.href;
  } catch {
    return null;
  }
}

async function getCugHomepagePages(page) {
  const homeResponse = await page.goto(CUG_URL, { waitUntil: 'domcontentloaded' });
  await closeInvestorAwarenessPopup(page);
  const homepageStatus = homeResponse?.status() ?? 'ERROR';
  const hrefs = await page.locator('a[href]').evaluateAll((anchors) =>
    anchors.map((anchor) => anchor.href),
  );
  const linkedPages = [...new Set(
    hrefs.map((href) => normalizeCugPageUrl(href, CUG_URL)).filter(Boolean),
  )].filter((url) => url !== CUG_URL);
  const results = [{ url: CUG_URL, status: homepageStatus, finalUrl: page.url() }];

  for (let start = 0; start < linkedPages.length; start += 12) {
    const batch = linkedPages.slice(start, start + 12);
    const batchResults = await Promise.all(batch.map(async (url) => {
      let lastError;
      for (let attempt = 1; attempt <= 2; attempt += 1) {
        try {
          const response = await page.request.get(url, { timeout: 15_000, maxRedirects: 0 });
          return { url, status: response.status(), finalUrl: response.url() };
        } catch (error) {
          lastError = String(error);
          if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 500));
        }
      }
      return { url, status: 'ERROR', finalUrl: url, error: lastError };
    }));
    results.push(...batchResults);
  }

  return results;
}

test('Investor Awareness popup closes with its cross on CUG homepage', async ({ page }) => {
  await page.goto(CUG_URL, { waitUntil: 'domcontentloaded' });

  const popup = page.locator('#sebiModalOverlay');
  await expect(popup, 'CUG homepage should show the Investor Awareness popup.').toBeVisible();
  await expect(
    popup.getByRole('button', { name: 'Close Investor Awareness Modal' }),
  ).toBeVisible();

  await closeInvestorAwarenessPopup(page);
});

test.describe('CUG Pre-Login', () => {
  test.beforeEach(async ({ page }) => {
    await page.goto(CUG_URL, { waitUntil: 'domcontentloaded' });
    await expect(page).toHaveURL(CUG_URL);
    await expect(page.locator('#sebiModalOverlay')).toBeVisible();
    await closeInvestorAwarenessPopup(page);

    await page.goto(LOGIN_URL, { waitUntil: 'commit' });
    await expect(page).toHaveURL(LOGIN_URL);
  });

  test('login page shows the phone or email field and Get OTP action', async ({ page }) => {
    const contactField = page.getByRole('textbox', { name: CONTACT_FIELD_NAME });
    const getOtpButton = page.getByRole('button', { name: 'Get OTP', exact: true });

    await expect(contactField).toBeVisible();
    await expect(contactField).toBeEditable();
    await expect(getOtpButton).toBeVisible();
  });

  test('phone number can be entered before requesting an OTP', async ({ page }) => {
    const contactField = page.getByRole('textbox', { name: CONTACT_FIELD_NAME });

    await contactField.fill('9876543210');

    await expect(contactField).toHaveValue('9876543210');
    await expect(page.getByRole('button', { name: 'Get OTP', exact: true })).toBeVisible();
  });

  test('email address can be entered before requesting an OTP', async ({ page }) => {
    const contactField = page.getByRole('textbox', { name: CONTACT_FIELD_NAME });

    await contactField.fill('prelogin@example.com');

    await expect(contactField).toHaveValue('prelogin@example.com');
    await expect(page.getByRole('button', { name: 'Get OTP', exact: true })).toBeVisible();
  });

  test('CUG homepage and its linked pages all return HTTP 200', async ({ page }) => {
    test.setTimeout(180_000);
    const results = await getCugHomepagePages(page);
    await expect(page).toHaveURL(CUG_URL);
    const failures = results.filter(({ status }) => status !== 200);
    const statusTable = [
      '| Page URL | Status | Details |',
      '|---|---:|---|',
      ...results.map(({ url, status, finalUrl, error }) => {
        const details = error || (finalUrl !== url ? `Redirected to ${finalUrl}` : '');
        return `| ${url} | ${status} | ${details.replace(/\|/g, '\\|')} |`;
      }),
      '',
      `Checked ${results.length} internal CUG pages; ${failures.length} did not return HTTP 200.`,
    ].join('\n');

    const reportPath = path.resolve(process.cwd(), 'test-artifacts/cug-page-status.md');
    await fs.mkdir(path.dirname(reportPath), { recursive: true });
    await fs.writeFile(reportPath, `${statusTable}\n`, 'utf8');
    console.log(`CUG page status codes\n${statusTable}`);
    await test.info().attach('CUG internal page status codes.md', {
      body: statusTable,
      contentType: 'text/markdown',
    });

    expect(
      failures,
      `Every internal CUG page must return HTTP 200.\n${statusTable}`,
    ).toEqual([]);
  });
});

const TOP_NAVIGATIONS = ['3 in 1', 'Banking', 'Trading', 'Mutual Funds', 'Toruscope'];
const FOOTER_SECTION_LABELS = [
  'Products', 'Platform', 'Company', 'Support', 'Quick Links', 'Important Links',
  'Follow us on', 'Market Overview', 'Share Market Today', 'IPO', 'Indices',
  'Stocks Sector', 'Most Searched Stocks', 'Nifty Top Stocks', 'Nifty 50',
  'Nifty Midcap 50', 'Nifty Pharma', 'Nifty FMCG', 'Nifty Financial Services',
  'Nifty Realty', 'Nifty Next 50', 'Nifty Smallcap 50', 'Nifty Auto',
  'Nifty Defence', 'Nifty Oil & Gas', 'Nifty Consumer Durables', 'Nifty Bank',
  'Nifty IT', 'Nifty India Railways', 'Nifty Power / Energy', 'Nifty Metal',
  'Nifty Healthcare', 'Mutual Funds Overview', 'Equity Funds', 'Debt Funds',
  'Hybrid Funds', 'AMCs', 'Mutual Fund Schemes', 'Discover Mutual Funds',
  'Banking', 'Bank Comparison', 'Bank FD Comparison', 'Calculators',
  'AMC SIP Calculators', 'AMC Lumpsum Calculators',
];

async function readTopNavigationLinks(page) {
  const links = [];

  for (const menuName of TOP_NAVIGATIONS) {
    const menuButton = page.getByRole('button', { name: menuName, exact: true }).first();
    const menu = menuButton.locator('xpath=ancestor::li[contains(@class,"menu-link")]').first();

    const menuLinks = await menu.locator('a[href]').evaluateAll((anchors, currentMenuName) =>
      anchors.map((anchor) => {
        const tab = anchor.closest('.tab-content1, .tab-content2')?.id || '';
        return {
          label: (anchor.textContent || '').trim().replace(/\s+/g, ' '),
          href: anchor.href,
          tab: currentMenuName === 'Trading' && tab === 'tools' ? 'market' : tab,
        };
      }),
      menuName,
    );

    links.push(...menuLinks.map((link) => ({ ...link, menuName })));
  }

  return links;
}

async function readFooterNavigationLinks(page) {
  await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight));
  const footer = page.locator('footer').last();
  await expect(footer, 'CUG homepage should expose its footer links.').toHaveCount(1);
  await footer.scrollIntoViewIfNeeded();

  return footer.evaluate((footerElement, knownSections) => {
    const normalize = (value) => value.trim().replace(/\s+/g, ' ').toLowerCase();
    const sectionNames = new Set(knownSections.map(normalize));
    const markers = [...footerElement.querySelectorAll('h1,h2,h3,h4,h5,h6,p,span,strong,div')]
      .filter((element) => sectionNames.has(normalize(element.textContent || ''))
        && !element.querySelector('a[href]'));
    const anchors = [...footerElement.querySelectorAll('a[href]')];
    const nodes = [...markers, ...anchors].sort((left, right) => {
      if (left === right) return 0;
      return left.compareDocumentPosition(right) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1;
    });
    let section = 'Footer';
    const seen = new Set();
    const links = [];

    for (const node of nodes) {
      const text = (node.textContent || '').trim().replace(/\s+/g, ' ');
      if (!node.matches('a[href]')) {
        if (text) section = text;
        continue;
      }

      const href = node.href;
      if (!/^https?:/i.test(href)) continue;
      if (normalize(section) === 'important links') continue;
      const label = (text || node.getAttribute('aria-label') || node.querySelector('img')?.alt || '').trim();
      const key = `${section}|${href}`;
      if (seen.has(key)) continue;
      seen.add(key);
      links.push({ section, label: label || '(unnamed link)', href });
    }

    return links;
  }, FOOTER_SECTION_LABELS);
}

test('CUG top navigation links redirect to pages returning HTTP 200', async ({ page }) => {
  test.setTimeout(300_000);
  const homeResponse = await page.goto(CUG_URL, { waitUntil: 'domcontentloaded' });
  expect(homeResponse?.status(), 'CUG homepage should return HTTP 200.').toBe(200);

  const navigationLinks = await readTopNavigationLinks(page);
  expect(navigationLinks.length, 'Top navigation should contain links to check.').toBeGreaterThan(0);
  const footerLinks = await readFooterNavigationLinks(page);
  expect(footerLinks.length, 'CUG footer should contain links to check.').toBeGreaterThan(0);

  const expectedFooterSections = ['Products', 'Platform', 'Company', 'Support'];
  const footerSections = new Set(footerLinks.map(({ section }) => section.toLowerCase()));
  for (const section of expectedFooterSections) {
    expect(footerSections, `Footer should include the ${section} link section.`).toContain(section.toLowerCase());
  }

  const tradingLinks = navigationLinks.filter(({ menuName }) => menuName === 'Trading');
  const tradingTabCoverage = ['product', 'platform', 'market'].map((tab) => ({
    tab,
    links: tradingLinks.filter((link) => link.tab === tab),
  }));
  for (const { tab, links } of tradingTabCoverage) {
    expect(links.length, `Trading > ${tab} tab should have links included in the status check.`).toBeGreaterThan(0);
  }

  /** @type {{menuName:string,label:string,href:string,tab:string,status:number|string,finalUrl:string,details:string}[]} */
  const results = [];

  for (const navigationLink of navigationLinks) {
    try {
      const response = await page.goto(navigationLink.href, {
        waitUntil: 'commit',
        timeout: 20_000,
      });
      results.push({
        section: navigationLink.tab
          ? `${navigationLink.menuName} - ${navigationLink.tab}`
          : navigationLink.menuName,
        label: navigationLink.label,
        href: navigationLink.href,
        status: response?.status() ?? 'NO_RESPONSE',
        finalUrl: page.url(),
        details: response && response.url() !== navigationLink.href
          ? `Redirected to ${response.url()}`
          : '',
      });
    } catch (error) {
      results.push({
        ...navigationLink,
        status: 'ERROR',
        finalUrl: page.url(),
        details: String(error).split('\n')[0],
      });
    }
  }

  for (let start = 0; start < footerLinks.length; start += 12) {
    const batch = footerLinks.slice(start, start + 12);
    const footerResults = await Promise.all(batch.map(async (footerLink) => {
      try {
        const response = await page.request.get(footerLink.href, {
          timeout: 20_000,
          maxRedirects: 0,
        });
        return {
          ...footerLink,
          status: response.status(),
          finalUrl: response.url(),
          details: '',
        };
      } catch (error) {
        return {
          ...footerLink,
          status: 'ERROR',
          finalUrl: '',
          details: String(error).split('\n')[0],
        };
      }
    }));
    results.push(...footerResults);
  }

  const failures = results.filter(({ status }) => status !== 200);
  const statusTable = [
    '| Section | Link name | Status code | Result |',
    '|---|---|---:|---|',
    ...results.map(({ section, label, status }) =>
      `| ${section} | ${label || '(unnamed link)'} | ${status} | ${status === 200 ? 'PASS' : 'FAIL'} |`,
    ),
    '',
    `Trading tab coverage: ${tradingTabCoverage.map(({ tab, links }) => `${tab} ${links.length}`).join(', ')} links.`,
    `Checked ${navigationLinks.length} top navigation links and ${footerLinks.length} footer links; ${results.length - failures.length} passed and ${failures.length} failed.`,
  ].join('\n');
  const csvEscape = (value) => `"${String(value).replace(/"/g, '""')}"`;
  const csvReport = [
    ['Section', 'Link name', 'Status code', 'Result'].map(csvEscape).join(','),
    ...results.map(({ section, label, status }) =>
      [section, label || '(unnamed link)', status, status === 200 ? 'PASS' : 'FAIL']
        .map(csvEscape)
        .join(','),
    ),
  ].join('\r\n');

  const reportDirectory = path.resolve(process.cwd(), 'test-artifacts');
  await fs.mkdir(reportDirectory, { recursive: true });
  await fs.writeFile(path.join(reportDirectory, 'cug-top-navigation-status.md'), `${statusTable}\n`, 'utf8');
  await fs.writeFile(path.join(reportDirectory, 'cug-top-navigation-status.csv'), `${csvReport}\r\n`, 'utf8');
  console.log(`CUG top navigation status codes\n${statusTable}`);
  await test.info().attach('CUG top navigation status codes.md', {
    body: statusTable,
    contentType: 'text/markdown',
  });
  await test.info().attach('CUG top navigation status codes.csv', {
    body: csvReport,
    contentType: 'text/csv',
  });

  expect(failures, `Every CUG top navigation link must redirect to a page returning HTTP 200.\n${statusTable}`).toEqual([]);
});
