// @ts-check

const { spawnSync } = require('node:child_process');
const fs = require('node:fs');
const path = require('node:path');

const projectRoot = path.resolve(__dirname, '..');
const playwrightBin = path.join(projectRoot, 'node_modules', '.bin', 'playwright');
const requestedArgs = process.argv.slice(2);

function setRetries(args, retries) {
  const filtered = [];
  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === '--retries') {
      index += 1;
    } else if (!arg.startsWith('--retries=')) {
      filtered.push(arg);
    }
  }
  filtered.push(`--retries=${retries}`);
  return filtered;
}

function runPlaywright(args) {
  const result = spawnSync(playwrightBin, ['test', ...args], {
    cwd: projectRoot,
    env: process.env,
    stdio: 'inherit',
  });
  if (result.error) {
    process.stderr.write(`Could not start Playwright: ${result.error.message}\n`);
    return 1;
  }
  return result.status ?? 1;
}

function optionValue(args, name) {
  const equalsPrefix = `${name}=`;
  for (let index = 0; index < args.length; index += 1) {
    if (args[index] === name) return args[index + 1];
    if (args[index].startsWith(equalsPrefix)) return args[index].slice(equalsPrefix.length);
  }
  return undefined;
}

function lastRunFilePath() {
  const configuredFile = optionValue(requestedArgs, '--last-failed-file')
    ?? process.env.PLAYWRIGHT_LAST_RUN_OUTPUT_FILE;
  if (configuredFile) return path.resolve(projectRoot, configuredFile);

  const outputDir = optionValue(requestedArgs, '--output') ?? 'test-results';
  return path.resolve(projectRoot, outputDir, '.last-run.json');
}

function countLastFailedTests() {
  try {
    const lastRun = JSON.parse(fs.readFileSync(lastRunFilePath(), 'utf8'));
    return Array.isArray(lastRun.failedTests) ? lastRun.failedTests.length : 0;
  } catch {
    return 0;
  }
}

const firstRunStatus = runPlaywright(setRetries(requestedArgs, 1));
if (firstRunStatus === 0) process.exit(0);

const failedTestCount = countLastFailedTests();
if (failedTestCount === 0) process.exit(firstRunStatus);

process.stdout.write(
  `\nFinal retry: rerunning ${failedTestCount} failed test${failedTestCount === 1 ? '' : 's'} after the suite.\n`,
);
const finalRunStatus = runPlaywright([
  ...setRetries(requestedArgs, 0),
  '--last-failed',
]);
process.exit(finalRunStatus);
