// @ts-check

const { existsSync } = require('node:fs');
const { homedir } = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { createHash } = require('node:crypto');
const { test, expect } = require('./fixtures');
const { scaleTimeout } = require('./helpers/retry-timeouts');

test.beforeEach(async ({ page }, testInfo) => {
  const multiplier = Math.max(1, testInfo.retry + 1);
  page.setDefaultTimeout(scaleTimeout(30_000, multiplier));
  page.setDefaultNavigationTimeout(scaleTimeout(30_000, multiplier));
});

const TORUS_PACKAGE = 'com.torus.digital';

function findAdb() {
  if (process.env.ADB_PATH) return process.env.ADB_PATH;

  const sdkRoot = process.env.ANDROID_SDK_ROOT || process.env.ANDROID_HOME;
  const candidates = [
    sdkRoot && path.join(sdkRoot, 'platform-tools', 'adb'),
    path.join(homedir(), 'Library', 'Android', 'sdk', 'platform-tools', 'adb'),
    path.join(homedir(), 'Android', 'Sdk', 'platform-tools', 'adb'),
  ].filter(Boolean);

  return candidates.find(existsSync) || 'adb';
}

const adbPath = findAdb();

function adb(args, serial, timeout = 20_000) {
  return execFileSync(adbPath, ['-s', serial, ...args], {
    encoding: 'utf8',
    timeout,
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function selectedDevice() {
  const output = execFileSync(adbPath, ['devices'], { encoding: 'utf8' });
  const devices = output
    .split(/\r?\n/)
    .slice(1)
    .map((line) => line.trim().split(/\s+/))
    .filter(([serial, state]) => serial && state === 'device')
    .map(([serial]) => serial);
  const selectedSerial = process.env.ANDROID_SERIAL;

  expect(devices.length, 'Connect and authorize one Android device with USB debugging enabled.')
    .toBeGreaterThan(0);
  if (selectedSerial) {
    expect(devices, `Android device ${selectedSerial} should be connected and authorized.`)
      .toContain(selectedSerial);
    return selectedSerial;
  }
  expect(devices, 'Set ANDROID_SERIAL when more than one Android device is connected.')
    .toHaveLength(1);
  return devices[0];
}

function displaySize(serial) {
  const size = adb(['shell', 'wm', 'size'], serial).match(/(?:Physical|Override) size: (\d+)x(\d+)/);
  expect(size, 'Android should report its display size.').toBeTruthy();
  return { width: Number(size[1]), height: Number(size[2]) };
}

function tapAt(serial, xRatio, yRatio) {
  const { width, height } = displaySize(serial);
  adb(['shell', 'input', 'tap', String(Math.round(width * xRatio)),
    String(Math.round(height * yRatio))], serial);
}

function swipe(serial, direction) {
  const { width, height } = displaySize(serial);
  const x = Math.round(width * 0.5);
  const fromY = Math.round(height * (direction === 'up' ? 0.82 : 0.32));
  const toY = Math.round(height * (direction === 'up' ? 0.30 : 0.80));
  adb(['shell', 'input', 'swipe', String(x), String(fromY), String(x), String(toY), '450'], serial);
}

function torusIsForeground(serial) {
  return /topResumedActivity=.*com\.torus\.digital\//.test(
    adb(['shell', 'dumpsys', 'activity', 'activities'], serial),
  );
}

function launchTorus(serial) {
  const packages = adb(['shell', 'pm', 'list', 'packages', TORUS_PACKAGE], serial);
  expect(packages).toContain(`package:${TORUS_PACKAGE}`);
  adb(['shell', 'monkey', '-p', TORUS_PACKAGE, '1'], serial);
}

function screenshotDigest(serial) {
  const screenshot = execFileSync(adbPath, ['-s', serial, 'exec-out', 'screencap', '-p'], {
    timeout: 20_000,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return createHash('sha256').update(screenshot).digest('hex');
}

async function expectScreenChanged(before, serial, message) {
  await expect.poll(() => screenshotDigest(serial), { timeout: 15_000, message }).not.toBe(before);
}

async function openDashboard(serial) {
  adb(['shell', 'am', 'force-stop', TORUS_PACKAGE], serial);
  launchTorus(serial);
  adb(['shell', 'input', 'keyevent', 'KEYCODE_BACK'], serial);
  adb(['shell', 'sleep', '1'], serial);
  if (!torusIsForeground(serial)) launchTorus(serial);
  // Dashboard is the middle tab in the Android app's five-tab bottom bar.
  tapAt(serial, 0.5, 0.9);
  adb(['shell', 'sleep', '1'], serial);
  expect(torusIsForeground(serial), 'Torus should remain open on the dashboard.').toBe(true);
}

test.describe('Mobile Automation', () => {
  test('dashboard shell survives relaunch and scrolling', async () => {
    test.setTimeout(120_000);
    const serial = selectedDevice();
    await openDashboard(serial);
    const dashboardAtTop = screenshotDigest(serial);

    swipe(serial, 'up');
    await expectScreenChanged(dashboardAtTop, serial, 'Scrolling should move the dashboard content.');
    const dashboardScrolled = screenshotDigest(serial);
    swipe(serial, 'down');
    await expectScreenChanged(dashboardScrolled, serial, 'Scrolling back should return to the dashboard.');

    await openDashboard(serial);
    expect(torusIsForeground(serial), 'Torus should remain available after relaunch.').toBe(true);
  });

  test('Stocks opens from dashboard navigation', async () => {
    test.setTimeout(90_000);
    const serial = selectedDevice();
    await openDashboard(serial);
    const dashboard = screenshotDigest(serial);
    // On the Torus Android dashboard, Stocks is the second of five tabs.
    tapAt(serial, 0.3, 0.9);
    await expectScreenChanged(dashboard, serial, 'The Stocks tab should change the Android screen.');
  });

  test('Stocks opens from the dashboard product card', async () => {
    test.setTimeout(90_000);
    const serial = selectedDevice();
    await openDashboard(serial);
    const dashboard = screenshotDigest(serial);
    // The dashboard Stocks card sits in the first card column below the hero panel.
    tapAt(serial, 0.265, 0.672);
    await expectScreenChanged(dashboard, serial, 'The Stocks product card should change the Android screen.');
  });
});
