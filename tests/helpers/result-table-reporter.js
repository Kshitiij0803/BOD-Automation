// @ts-check

class ResultTableReporter {
  constructor() {
    /** @type {Map<string, { test: import('@playwright/test/reporter').TestCase, result: import('@playwright/test/reporter').TestResult, attempts: number }>} */
    this.results = new Map();
  }

  /** @param {import('@playwright/test/reporter').TestCase} test @param {import('@playwright/test/reporter').TestResult} result */
  onTestEnd(test, result) {
    const previous = this.results.get(test.id);
    this.results.set(test.id, {
      test,
      result,
      attempts: (previous?.attempts ?? 0) + 1,
    });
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
