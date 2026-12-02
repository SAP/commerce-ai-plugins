// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeQuantity } from '../lib/quantity.mjs';
test('existing quantity utility remains available', () => {
  assert.equal(normalizeQuantity('3'), 3);
  assert.equal(normalizeQuantity('invalid'), 0);
});
