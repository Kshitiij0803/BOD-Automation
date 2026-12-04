// @ts-check

class ResultTableReporter {
  constructor() {
    /** @type {Map<string, { test: import('@playwright/test/reporter').TestCase, result: import('@playwright/test/reporter').TestResult, attempts: number }>} */
    this.results = new Map();
  }

  /** @param {import('@playwright/test/reporter').FullConfig} config @param {import('@playwright/test/reporter').Suite} suite */
  onBegin(config, suite) {
    this.total = suite.allTests().length;
    this.completed = 0;
    process.stdout.write(`\nStarting ${this.total} tests (${config.workers} worker${config.workers === 1 ? '' : 's'}).\n`);
  }

  /** @param {import('@playwright/test/reporter').TestCase} test */
  onTestBegin(test) {
    process.stdout.write(`\n[${this.completed + 1}/${this.total}] RUN  ${test.titlePath().slice(-2).join(' › ')}\n`);
  }

  /** @param {string | Buffer} chunk */
  onStdOut(chunk) {
    process.stdout.write(Buffer.isBuffer(chunk) ? chunk : String(chunk));
  }

  /** @param {string | Buffer} chunk */
  onStdErr(chunk) {
    process.stderr.write(Buffer.isBuffer(chunk) ? chunk : String(chunk));
  }

  /** @param {import('@playwright/test/reporter').TestCase} test @param {import('@playwright/test/reporter').TestResult} result */
  onTestEnd(test, result) {
    const previous = this.results.get(test.id);
    this.results.set(test.id, {
      test,
      result,
      attempts: (previous?.attempts ?? 0) + 1,
    });
    if (['failed', 'timedOut'].includes(result.status) && result.retry < test.retries) {
      process.stdout.write(`[RETRY] ${test.title} failed on attempt ${result.retry + 1}; retrying.\n`);
      return;
    }
    if (result.status !== 'interrupted') {
      this.completed += 1;
      const status = result.status === 'timedOut' ? 'TIMEOUT' : result.status.toUpperCase();
      process.stdout.write(`[${this.completed}/${this.total}] ${status} ${test.title} (${(result.duration / 1000).toFixed(1)}s)\n`);
    }
  }

  onEnd() {
    const rows = [...this.results.values()].map(({ test, result, attempts }) => {
      const outcome = test.outcome();
      let status;
      if (outcome === 'skipped' || result.status === 'skipped') status = 'SKIP';
      else if (outcome === 'flaky') status = 'FLAKY';
      else if (result.status === 'passed') status = 'PASS';
      else status = 'FAIL';

      const file = test.location.file.split(/[\\/]/).pop() || 'test';
      const title = test.titlePath().slice(-2).join(' › ');
      const scenario = `${file} › ${title}`.replace(/\|/g, '\\|').replace(/\s+/g, ' ').trim();
      const attemptNote = attempts > 1 ? ` (${attempts} attempts)` : '';
      return { scenario, status: `${status}${attemptNote}` };
    });

    const counts = { PASS: 0, FAIL: 0, SKIP: 0, FLAKY: 0 };
    for (const row of rows) counts[row.status.split(/[ (]/)[0]] += 1;

    const output = [
      '',
      'Playwright results',
      '',
      '| Test scenario | Result |',
      '|---|---|',
      ...rows.map(({ scenario, status }) => `| ${scenario} | ${status} |`),
      '',
      `**Summary:** ${counts.PASS} passed, ${counts.FAIL} failed, ${counts.SKIP} skipped, ${counts.FLAKY} flaky (${rows.length} total).`,
      '',
    ];

    process.stdout.write(`${output.join('\n')}\n`);
  }
}

module.exports = ResultTableReporter;
