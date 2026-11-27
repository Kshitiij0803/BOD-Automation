# Mutual Funds Netbanking Redirect

## Failure location

The order flow reached the Netbanking panel and selected **Suryoday Small Finance Bank Limited**. After clicking **Pay ₹10,000**, the new tab opened at `merchant.sbi.bank.in` with the title **State Bank of India**. The scenario expected a Suryoday bank destination, so the redirect assertion failed at that step.

No payment was made. The order remained pending in Account → All Orders.

## Screenshots

### Netbanking options shown in the Torus payment panel

![Netbanking options, including Suryoday Small Finance Bank Limited](netbanking-options.png)

### New tab after the Suryoday selection

![Redirected payment tab screenshot; the captured page was blank](redirected-tab.png)

Playwright is now configured to attach a screenshot to future failed tests. In the HTML report, the screenshot will be attached to the failing test and its named step.
