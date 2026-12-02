// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { normalizeCurrency } from '../lib/currency.mjs';
test('existing currency normalization remains available', () => assert.equal(normalizeCurrency(' usd '), 'USD'));
