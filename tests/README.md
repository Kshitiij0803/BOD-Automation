# Playwright test framework

## Layers

- `fixtures.js` owns the authenticated browser context and dashboard fixture.
- `pages/` contains reusable page objects and shared Flutter readiness, accessibility, and canvas actions.
- `helpers/` contains cross-page services such as navigation retry, authentication, reporting, and longer business workflows.
- `pre-login/` and `post-login/` contain tests grouped by user journey. Domain suites such as Stocks live in their own subfolders.

Keep page navigation and app-specific interactions in page objects. Keep parsing, comparisons, and multi-page workflows in helpers. Specs should describe the scenario and assertions rather than repeat setup mechanics.

## Run suites

- `npm test` runs the full suite.
- `npm run test:post-login` runs all post-login tests.
- `npm run test:stocks` runs the Stocks validation suite.
- `npm run test:stock-orders` runs stock order placement and modification scenarios.
- `npm run test:mobile` runs Android device automation.

These npm commands run each test with up to two attempts, then use Playwright's
last-failed list to rerun only tests that still fail once after the first run
finishes. The final rerun has retries disabled, so the maximum is three attempts
per test. Use these commands when the end-of-suite rerun behavior is needed.
