import test from 'node:test';
import assert from 'node:assert/strict';

export const describe = test.describe;
export const it = test.it;
export const beforeEach = test.beforeEach;

export const vi = {
  fn(impl) {
    const calls = [];
    const mockFn = function (...args) {
      calls.push(args);
      if (typeof impl === 'function') {
        return impl.apply(this, args);
      }
      return undefined;
    };
    mockFn.mock = { calls };
    return mockFn;
  }
};

function makeMatchers(actual, negated = false) {
  const check = (cond, msg) => {
    if (negated ? cond : !cond) {
      assert.fail(msg);
    }
  };

  return {
    get not() {
      return makeMatchers(actual, !negated);
    },
    toBe(expected) {
      if (negated) {
        assert.notStrictEqual(actual, expected);
      } else {
        assert.strictEqual(actual, expected);
      }
    },
    toEqual(expected) {
      if (expected && expected.__arrayContaining) {
        for (const item of expected.items) {
          check(Array.isArray(actual) && actual.includes(item), `Expected array to contain ${JSON.stringify(item)}`);
        }
        return;
      }
      if (negated) {
        assert.notDeepStrictEqual(actual, expected);
      } else {
        assert.deepStrictEqual(actual, expected);
      }
    },
    toHaveLength(len) {
      const actualLen = actual && typeof actual.length === 'number' ? actual.length : -1;
      check(actualLen === len, `Expected length ${len}, got ${actualLen}`);
    },
    toBeDefined() {
      check(actual !== undefined, 'Expected value to be defined');
    },
    toBeUndefined() {
      check(actual === undefined, `Expected undefined, got ${JSON.stringify(actual)}`);
    },
    toBeNull() {
      check(actual === null, `Expected null, got ${JSON.stringify(actual)}`);
    },
    toContain(substr) {
      const ok = typeof actual === 'string' ? actual.includes(substr) : Array.isArray(actual) && actual.includes(substr);
      check(ok, `Expected ${JSON.stringify(actual)} to contain ${JSON.stringify(substr)}`);
    },
    toBeGreaterThan(num) {
      check(actual > num, `Expected ${actual} > ${num}`);
    },
    toBeGreaterThanOrEqual(num) {
      check(actual >= num, `Expected ${actual} >= ${num}`);
    },
    toHaveBeenCalled() {
      const count = actual && actual.mock ? actual.mock.calls.length : 0;
      check(count > 0, `Expected mock to have been called, called ${count} times`);
    }
  };
}

export function expect(actual) {
  return makeMatchers(actual, false);
}

expect.arrayContaining = (items) => ({ __arrayContaining: true, items });

