// @ts-check

const baseExpect = require('@playwright/test').expect;

const appliedRetryTimeouts = new WeakSet();
let timeoutMultiplier = 1;

function getTimeoutMultiplier() {
  return timeoutMultiplier;
}

function setTimeoutMultiplier(multiplier) {
  timeoutMultiplier = Math.max(1, Number(multiplier) || 1);
}

function scaleTimeout(timeout, multiplier = timeoutMultiplier) {
  return Math.ceil(timeout * multiplier);
}

function applyRetryTimeouts(testInfo) {
  const multiplier = Math.max(1, testInfo.retry + 1);
  setTimeoutMultiplier(multiplier);
  if (multiplier > 1 && !appliedRetryTimeouts.has(testInfo)) {
    testInfo.setTimeout(scaleTimeout(testInfo.timeout, multiplier));
    appliedRetryTimeouts.add(testInfo);
  }
  return multiplier;
}

function wrapAssertion(assertion, multiplier) {
  return new Proxy(assertion, {
    get(target, property, receiver) {
      const value = Reflect.get(target, property, receiver);
      if (property === 'not' || property === 'resolves' || property === 'rejects') {
        return wrapAssertion(value, multiplier);
      }
      if (typeof value !== 'function') return value;
      return (...args) => {
        const optionsIndex = args.length - 1;
        const options = args[optionsIndex];
        if (options && typeof options === 'object' && typeof options.timeout === 'number') {
          args[optionsIndex] = { ...options, timeout: scaleTimeout(options.timeout, multiplier) };
        }
        return value.apply(target, args);
      };
    },
  });
}

const expect = new Proxy(baseExpect, {
  apply(target, thisArg, args) {
    const multiplier = timeoutMultiplier;
    return wrapAssertion(
      target.configure({ timeout: scaleTimeout(5_000, multiplier) })(...args),
      multiplier,
    );
  },
  get(target, property, receiver) {
    if (property === 'poll' || property === 'soft') {
      return (...args) => {
        const multiplier = timeoutMultiplier;
        const configured = target.configure({ timeout: scaleTimeout(5_000, multiplier) });
        if (property === 'poll') {
          const optionsIndex = typeof args[1] === 'string' ? 2 : 1;
          const options = args[optionsIndex];
          if (options && typeof options === 'object') {
            args[optionsIndex] = {
              ...options,
              timeout: scaleTimeout(options.timeout ?? 5_000, multiplier),
            };
          } else {
            args.push({ timeout: scaleTimeout(5_000, multiplier) });
          }
        }
        return wrapAssertion(configured[property](...args), multiplier);
      };
    }
    const value = Reflect.get(target, property, target);
    return typeof value === 'function' ? value.bind(target) : value;
  },
});

module.exports = { applyRetryTimeouts, expect, getTimeoutMultiplier, scaleTimeout, setTimeoutMultiplier };
