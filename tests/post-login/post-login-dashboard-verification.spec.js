// @ts-check

const { test, expect } = require('../fixtures');
const { DASHBOARD_URL, closeExperiencePopup } = require('../helpers/auth');

const DASHBOARD_TITLE = 'Torus | Dashboard';
const CLASSIC_DASHBOARD_URL = 'https://classic-app.torusdigital.com/dashboard';
const VIEW = 'flutter-view';
const TORUS_PROFILE_BUTTON = 'Profile Button';

function normalizeProfileName(value) {
  return value.normalize('NFKC').trim().replace(/\s+/g, ' ').toLocaleLowerCase();
}

function normalizeFirstName(value) {
  return normalizeProfileName(value).split(' ')[0];
}

function profileNameFromText(text) {
  const structuredName = text.match(
    /\b(?:Personal Info\s+)?Name\s+(.+?)\s+(?:Client ID|Mobile Number|Email|PAN|Address|Segments|Bank Details)\b/i,
  );
  if (structuredName?.[1]) return structuredName[1].trim();

  const lines = text.split(/\r?\n/).map((line) => line.replace(/\s+/g, ' ').trim()).filter(Boolean);
  const nameLabel = /^(?:(?:full|profile|customer|investor|user|client|account holder|trader)\s+)?name$|^username$|^user\s*name$/i;
  const nameLine = /^(?:(?:full|profile|customer|investor|user|client|account holder|trader)\s+)?name(?:\s*[:\-]\s*|\s+)(.+)$/i;

  for (let index = 0; index < lines.length; index += 1) {
    const inline = lines[index].match(nameLine);
    if (inline?.[1]) return inline[1].trim();
    if (nameLabel.test(lines[index])) {
      const nextValue = lines.slice(index + 1).find((line) => !nameLabel.test(line));
      if (nextValue) return nextValue;
    }
  }

  const firstName = lines.find((line) => /^first name\s*[:\-]?$/i.test(line));
  const lastName = lines.find((line) => /^last name\s*[:\-]?$/i.test(line));
  if (firstName && lastName) {
    const firstIndex = lines.indexOf(firstName);
    const lastIndex = lines.indexOf(lastName);
    const first = lines[firstIndex + 1];
    const last = lines[lastIndex + 1];
    if (first && last) return `${first} ${last}`;
  }
  return null;
}

async function profileNameFromRoot(root) {
  const [text, accessibility] = await Promise.all([
    root.innerText().catch(() => ''),
    root.ariaSnapshot().catch(() => ''),
  ]);
  return profileNameFromText(`${text}\n${accessibility}`);
}

async function profileNameFromAccountControl(root) {
  const controls = root.locator('button, a, [role="button"], [role="link"]');
  const controlCount = await controls.count();
  const personName = /^[A-Z][A-Z'-]+(?:\s+[A-Z][A-Z'-]+){1,3}$/;

  for (let index = 0; index < controlCount; index += 1) {
    const control = controls.nth(index);
    if (!(await control.isVisible().catch(() => false))) continue;
    const label = (await control.innerText().catch(() => '')).trim()
      || (await control.getAttribute('aria-label'))
      || (await control.getAttribute('title'))
      || '';
    if (personName.test(label)) return label;
  }
  return null;
}

async function readProfileName(root, description) {
  const name = await profileNameFromRoot(root);
  expect(name, `${description} should show a profile name.`).toBeTruthy();
  return name;
}

function safePageUrl(rawUrl) {
  const url = new URL(rawUrl);
  return `${url.origin}${url.pathname}${url.hash.split('?')[0]}`;
}

async function clickFlutter(page, x, y) {
  const view = page.locator(VIEW);
  const bounds = await view.boundingBox();
  if (!bounds) {
    throw new Error('The dashboard Flutter view is not visible.');
  }
  await view.click({ position: { x: bounds.width * x, y: bounds.height * y } });
  return { view, bounds };
}

async function enableFlutterAccessibility(page) {
  const enableButton = page.getByRole('button', { name: /enable accessibility/i });
  if (await enableButton.count()) {
    await enableButton.evaluate((button) => button.click());
  }
}

async function findStoreControl(page, storeName, accessibleName = new RegExp(storeName, 'i')) {
  const name = accessibleName;
  const candidates = [
    page.getByRole('link', { name }).last(),
    page.getByRole('button', { name }).last(),
    page.getByText(name).last(),
  ];
  for (const candidate of candidates) {
    if (await candidate.isVisible().catch(() => false)) return candidate;
  }
  throw new Error(`Could not find a visible ${storeName} download control on the dashboard.`);
}

async function checkStoreRedirect(page, storeName, hostnamePattern, accessibleName) {
  const control = await findStoreControl(page, storeName, accessibleName);
  const pagesBefore = page.context().pages();
  const popupPromise = page.context().waitForEvent('page', { timeout: 15_000 }).catch(() => null);
  const sameTabNavigation = page.waitForURL(hostnamePattern, { timeout: 15_000 })
    .then(() => null)
    .catch(() => null);

  await control.click();
  const popup = await Promise.race([popupPromise, sameTabNavigation]);
  const destination = popup || page;
  await expect.poll(() => {
    const current = new URL(destination.url());
    return `${current.protocol}//${current.hostname}${current.pathname}`;
  }, { timeout: 15_000 }).toMatch(hostnamePattern);
  const destinationDetails = new URL(destination.url());
  if (/play/i.test(storeName)) {
    expect(destinationDetails.pathname).toMatch(/^\/store\/apps\/details\/?$/);
    expect(destinationDetails.searchParams.get('id'), 'Google Play URL should identify the Torus app listing').toBeTruthy();
  } else {
    expect(destinationDetails.pathname, 'Apple App Store URL should identify the Torus app listing').toMatch(/\/id\d+\/?$/);
  }
  const destinationUrl = safePageUrl(destination.url());
  console.log(`Store redirect: ${storeName} at ${destinationUrl}`);

  if (popup) {
    expect(pagesBefore).toContain(page);
    await page.bringToFront();
  } else {
    await page.goBack({ waitUntil: 'commit' });
    await expect(page).toHaveURL(DASHBOARD_URL);
    await expect(page).toHaveTitle(DASHBOARD_TITLE);
  }
}

async function checkDestination(page, item) {
  const pagesBefore = page.context().pages();
  const popupPromise = item.popup
    ? page.context().waitForEvent('page', { timeout: 15_000 }).catch(() => null)
    : null;
  await clickFlutter(page, item.x, item.y);

  if (item.bankGate) {
    await expect(page).toHaveURL(DASHBOARD_URL);
    await expect(page).toHaveTitle(DASHBOARD_TITLE);
    await page.waitForTimeout(500); // Allow the Flutter notice animation to finish.
    await clickFlutter(page, 0.503, 0.581);
    await expect(page).toHaveURL(DASHBOARD_URL);
    return {
      name: item.name,
      url: DASHBOARD_URL,
      result: 'Video KYC gate',
      popup: false,
    };
  }

  const popup = popupPromise
    ? await popupPromise
    : page.context().pages().find((candidate) => !pagesBefore.includes(candidate));
  const destination = popup ?? page;

  await expect.poll(() => safePageUrl(destination.url()), { timeout: 15_000 }).toMatch(item.url);
  await expect(destination).toHaveTitle(item.title);
  await expect(destination.locator('body')).toBeVisible({ timeout: 15_000 });
  const destinationUrl = safePageUrl(destination.url());
  console.log(`Destination loaded: ${item.name} at ${destinationUrl}`);

  if (popup) {
    await popup.close();
    await expect(page).toHaveURL(DASHBOARD_URL);
  } else if (page.url() !== DASHBOARD_URL) {
    await page.goBack({ waitUntil: 'commit' });
    await expect(page).toHaveURL(DASHBOARD_URL);
    await expect(page).toHaveTitle(DASHBOARD_TITLE);
  }

  await expect(page.locator(VIEW)).toBeVisible();
  await closeExperiencePopup(page);
  return {
    name: item.name,
    url: destinationUrl,
    result: 'loaded',
    popup: Boolean(popup),
  };
}

test('dashboard sanity: shell, navigation, product cards, refresh and scrolling', async ({ dashboardPage: page }) => {
  test.setTimeout(180_000);

  await test.step('dashboard shell renders and survives refresh/scroll', async () => {
    await expect(page).toHaveURL(DASHBOARD_URL);
    await expect(page).toHaveTitle(DASHBOARD_TITLE);
    await expect(page.locator(VIEW)).toBeVisible();
    await expect(page.locator('body')).toBeVisible();
    await closeExperiencePopup(page);

    await page.reload({ waitUntil: 'commit' });
    await expect(page).toHaveURL(DASHBOARD_URL);
    await expect(page.locator(VIEW)).toBeVisible();
    await closeExperiencePopup(page);

    // The dashboard is a Flutter canvas with below-the-fold portfolio and app sections.
    await page.mouse.move(640, 500);
    await page.mouse.wheel(0, 700);
    await page.waitForTimeout(400);
    await expect(page.locator(VIEW)).toBeVisible();
    await page.mouse.wheel(0, -1_400);
    await page.waitForTimeout(400);
    await expect(page.locator(VIEW)).toBeVisible();
  });

  const headerLinks = [
    { name: 'Home', x: 0.04, y: 0.11, url: /\/dashboard(?:\/|$)/i, title: /dashboard/i },
    { name: 'Bank', x: 0.155, y: 0.11, bankGate: true },
    { name: 'Stocks', x: 0.30, y: 0.11, url: /\/stocks(?:\/|$)/i, title: /stocks?/i },
    { name: 'Mutual Funds', x: 0.412, y: 0.11, url: /\/mutual-funds(?:\/|$)/i, title: /mutual funds?/i },
    { name: 'IPO', x: 0.526, y: 0.11, url: /\/ipo(?:\/|$)/i, title: /ipo/i },
    { name: 'Advisory', x: 0.633, y: 0.11, url: /^https:\/\/app\.alphaniti\.com\//i, title: /alphaniti/i, popup: true },
  ];
  const productCards = [
    { name: 'Bank product card', x: 0.727, y: 0.447, bankGate: true },
    { name: 'Stocks product card', x: 0.727, y: 0.554, url: /\/stocks(?:\/|$)/i, title: /stocks?/i },
    { name: 'Mutual Funds product card', x: 0.727, y: 0.660, url: /\/mutual-funds(?:\/|$)/i, title: /mutual funds?/i },
    { name: 'IPO product card', x: 0.727, y: 0.765, url: /\/ipo(?:\/|$)/i, title: /ipo/i },
    { name: 'Advisory product card', x: 0.727, y: 0.872, url: /^https:\/\/app\.alphaniti\.com\//i, title: /alphaniti/i, popup: true },
  ];

  await test.step('header links reach their expected destinations', async () => {
    for (const item of headerLinks) {
      const result = await checkDestination(page, item);
      console.log('Dashboard header check:', JSON.stringify(result));
    }
  });

  await test.step('product cards reach their expected destinations', async () => {
    for (const item of productCards) {
      const result = await checkDestination(page, item);
      console.log('Dashboard product check:', JSON.stringify(result));
    }
  });
});

test('dashboard Classic View asks for MPIN and opens the classic dashboard', async ({ dashboardPage: page }) => {
  test.setTimeout(60_000);
  await expect(page).toHaveURL(DASHBOARD_URL);
  await expect(page.locator(VIEW)).toBeVisible();
  await closeExperiencePopup(page);
  await enableFlutterAccessibility(page);

  const classicViewButton = page.getByRole('button', { name: /classic view/i });
  await expect(classicViewButton).toBeVisible();

  const popupPromise = page.context().waitForEvent('page', { timeout: 15_000 })
    .then((popup) => ({ popup }))
    .catch(() => null);
  const sameTabPromptPromise = page.getByRole('heading', { name: 'Enter MPIN', exact: true })
    .waitFor({ state: 'visible', timeout: 15_000 })
    .then(() => ({ popup: null }))
    .catch(() => null);
  await classicViewButton.click();
  const promptTarget = await Promise.race([popupPromise, sameTabPromptPromise]);
  expect(promptTarget, 'Classic View should open an MPIN prompt.').not.toBeNull();
  const popup = promptTarget.popup;
  const destination = popup || page;
  const mpinHeading = destination.getByRole('heading', { name: 'Enter MPIN', exact: true });
  await expect(mpinHeading).toBeVisible({ timeout: 15_000 });

  const mpinDigits = destination.getByRole('textbox', { name: 'Enter MPIN digit' });
  await expect(mpinDigits).toHaveCount(4);
  for (const [index, digit] of [...'8888'].entries()) {
    await mpinDigits.nth(index).fill(digit);
  }
  const verifyMpinButton = destination.getByRole('button', { name: 'Verify MPIN', exact: true });
  await expect(verifyMpinButton).toBeEnabled();
  await verifyMpinButton.click();

  await expect.poll(() => safePageUrl(destination.url()), { timeout: 15_000 })
    .toBe(CLASSIC_DASHBOARD_URL);
  await expect(destination.locator('body')).toBeVisible();

  if (popup) {
    await popup.close();
    await page.bringToFront();
  } else {
    await page.goBack({ waitUntil: 'commit' });
    await expect(page).toHaveURL(DASHBOARD_URL);
    await expect(page).toHaveTitle(DASHBOARD_TITLE);
    await expect(page.locator(VIEW)).toBeVisible();
    await closeExperiencePopup(page);
  }
});

test('dashboard app download controls redirect to App Store and Play Store', async ({ dashboardPage: page }) => {
  test.setTimeout(90_000);
  await expect(page).toHaveURL(DASHBOARD_URL);
  await expect(page.locator(VIEW)).toBeVisible();

  await page.mouse.move(640, 500);
  await page.mouse.wheel(0, 2_000);
  await page.waitForTimeout(500);
  await enableFlutterAccessibility(page);

  await test.step('App Store control redirects to Apple', async () => {
    await checkStoreRedirect(page, 'App Store', /^https?:\/\/(?:apps|itunes)\.apple\.com\//i);
  });

  await page.mouse.move(640, 500);
  await page.mouse.wheel(0, 1_500);
  await page.waitForTimeout(300);

  await test.step('Play Store control redirects to Google Play', async () => {
    await checkStoreRedirect(
      page,
      'Play Store',
      /^https?:\/\/play\.google\.com\//i,
      /play store|google play/i,
    );
  });
  await expect(page.locator(VIEW)).toBeVisible();
});

test('Advisory opens Alphaniti with the same first name as Torus', async ({ dashboardPage: page }) => {
  test.setTimeout(90_000);
  await expect(page).toHaveURL(DASHBOARD_URL);
  await enableFlutterAccessibility(page);

  const torusProfileButton = page.getByRole('button', { name: TORUS_PROFILE_BUTTON, exact: true });
  await expect(torusProfileButton).toBeVisible();
  await torusProfileButton.click();
  const myProfileButton = page.getByRole('button', { name: /my profile/i }).last();
  await expect(myProfileButton).toBeVisible();
  await myProfileButton.click({ force: true });
  await expect(page.getByRole('button', { name: /^banking$/i }).last()).toBeVisible();
  await enableFlutterAccessibility(page);
  const torusProfileName = await readProfileName(page.locator('body'), 'Torus profile');

  await page.goto(DASHBOARD_URL, { waitUntil: 'commit' });
  await expect(page.locator(VIEW)).toBeVisible();
  await closeExperiencePopup(page);
  await enableFlutterAccessibility(page);

  const advisoryButton = page.getByRole('button', { name: 'Advisory', exact: true });
  await expect(advisoryButton).toBeVisible();
  const alphanitiPopupPromise = page.context().waitForEvent('page', { timeout: 20_000 });
  await advisoryButton.click();
  const alphanitiPage = await alphanitiPopupPromise;
  try {
    await expect.poll(() => safePageUrl(alphanitiPage.url()), { timeout: 20_000 })
      .toMatch(/^https:\/\/app\.alphaniti\.com\//i);
    await expect(alphanitiPage).toHaveTitle(/alphaniti/i);
    await expect(alphanitiPage.locator('body')).toBeVisible({ timeout: 20_000 });
    await alphanitiPage.waitForLoadState('networkidle', { timeout: 10_000 }).catch(() => {});

    const alphanitiUrl = safePageUrl(alphanitiPage.url());
    expect(
      alphanitiUrl,
      'Alphaniti stayed on its login page, so the profile name cannot be compared. Check the Advisory SSO session.',
    ).not.toMatch(/(?:#\/?login|\/login(?:\/|$))/i);

    let alphanitiProfileName = await profileNameFromRoot(alphanitiPage.locator('body'));
    if (!alphanitiProfileName) {
      alphanitiProfileName = await profileNameFromAccountControl(alphanitiPage.locator('body'));
    }
    if (!alphanitiProfileName) {
      const profileControls = [
        alphanitiPage.getByRole('button', { name: /profile|account|user/i }).last(),
        alphanitiPage.getByRole('link', { name: /profile|account|user/i }).last(),
      ];
      for (const profileControl of profileControls) {
        if (await profileControl.isVisible().catch(() => false)) {
          await profileControl.click();
          alphanitiProfileName = await profileNameFromRoot(alphanitiPage.locator('body'));
          if (!alphanitiProfileName) {
            alphanitiProfileName = await profileNameFromAccountControl(alphanitiPage.locator('body'));
          }
          if (alphanitiProfileName) break;
        }
      }
    }

    await expect.poll(
      async () => (await profileNameFromRoot(alphanitiPage.locator('body')))
        || (await profileNameFromAccountControl(alphanitiPage.locator('body'))),
      { message: 'Alphaniti profile should expose its user name after Advisory SSO.' },
    ).toBeTruthy();
    alphanitiProfileName = (await profileNameFromRoot(alphanitiPage.locator('body')))
      || (await profileNameFromAccountControl(alphanitiPage.locator('body')));
    expect(
      normalizeFirstName(alphanitiProfileName) === normalizeFirstName(torusProfileName),
      'Torus and Alphaniti profile first names should match.',
    ).toBe(true);
  } finally {
    await alphanitiPage.close().catch(() => {});
    await page.bringToFront();
  }
});
