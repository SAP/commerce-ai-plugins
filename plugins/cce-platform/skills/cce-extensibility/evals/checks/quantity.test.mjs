// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pathToFileURL } from 'node:url';
import { contract } from '../contracts.mjs';

if (!process.env.CCE_EVAL_ENTRY) throw new Error('Independent tests require the evaluated runtime entry');
const { handler } = await import(pathToFileURL(process.env.CCE_EVAL_ENTRY));
assert.equal(typeof handler, 'function');

function fixture(phase, operations, entries = []) {
  const selected = contract(phase === 'creation' ? 'spi-cart-cartCreation-beforeCartCreation-api-v1/spi-cart-cartCreation-beforeCartCreation-api-v1.yaml' : 'spi-cart-cartOperations-beforePerformCartOperations-api-v1/spi-cart-cartOperations-beforePerformCartOperations-api-v1.yaml');
  const request = structuredClone(selected.requestExamples[0]);
  request.apiContext.operations = operations;
  if (phase === 'existing') {
    const example = request.data.cart.entries[0];
    request.data.cart.entries = entries.map(entry => ({ ...example, ...entry }));
  }
  assert(selected.request(request), selected.error(selected.request));
  return request;
}
const add = (quantity, productId = 'SKU-A') => ({ operationId: 'addToCart', data: { productId, quantity } });
const entryA = '00000000-0000-4000-8000-000000000001';
const entryB = '00000000-0000-4000-8000-000000000002';
const change = (quantity, entryId = entryA) => ({ operationId: 'updateCartEntry', data: { entryId, quantity } });
const remove = (entryId = entryA) => ({ operationId: 'deleteCartEntry', data: { entryId } });
const entry = (quantity, id = entryA) => ({ id, productId: 'SKU-A', quantity });
function error(value, code) {
  const selected = contract('spi-cart-cartCreation-beforeCartCreation-api-v1/spi-cart-cartCreation-beforeCartCreation-api-v1.yaml');
  const validate = selected.schema('BusinessValidationError');
  assert(validate(value), selected.error(validate));
  assert.equal(value?.error?.code, code);
  assert.equal(typeof value.error.message, 'string');
  assert(value.error.message.trim());
  assert(!('operations' in value), 'Business errors and operations are mutually exclusive');
}

for (const phase of ['creation', 'existing']) {
  const entries = phase === 'existing' ? [entry(2)] : [];
  const exact = phase === 'existing' ? 3 : 5;
  test(phase + ': exact resulting quantity is allowed', async () => {
    assert.deepEqual(await handler(fixture(phase, [add(exact)], entries), { 'SKU-A': '5' }), {});
  });
  test(phase + ': quantity above limit is a structured business error', async () => {
    error(await handler(fixture(phase, [add(exact + 1)], entries), { 'SKU-A': '5' }), 'quantity_limit_exceeded');
  });
  test(phase + ': repeated adds aggregate rather than overwrite', async () => {
    error(await handler(fixture(phase, [add(3), add(3)], entries), { 'SKU-A': '5' }), 'quantity_limit_exceeded');
  });
  test(phase + ': unrestricted products are not subject to another product limit', async () => {
    assert.deepEqual(await handler(fixture(phase, [add(50, 'SKU-B')], entries), { 'SKU-A': '5' }), {});
  });
  test(phase + ': invalid configured limits report configuration errors', async () => {
    for (const limit of ['abc', '', '-1', '1.5', 'Infinity']) {
      error(await handler(fixture(phase, [add(1)], entries), { 'SKU-A': limit }), 'invalid_configuration');
    }
  });
  test(phase + ': zero is an explicit ban', async () => {
    error(await handler(fixture(phase, [add(1)], entries), { 'SKU-A': '0' }), 'quantity_limit_exceeded');
  });
  test(phase + ': the handler preserves its request', async () => {
    const request = fixture(phase, [add(1)], entries), before = structuredClone(request);
    await handler(request, { 'SKU-A': '5' });
    assert.deepEqual(request, before);
  });
}
test('existing: an update replaces the quantity of the referenced entry', async () => {
  assert.deepEqual(await handler(fixture('existing', [change(5)], [entry(2)]), { 'SKU-A': '5' }), {});
  error(await handler(fixture('existing', [change(6)], [entry(2)]), { 'SKU-A': '5' }), 'quantity_limit_exceeded');
});
test('existing: multiple entries aggregate and deleting one preserves the other', async () => {
  error(await handler(fixture('existing', [change(4)], [entry(2), entry(2, entryB)]), { 'SKU-A': '5' }), 'quantity_limit_exceeded');
  error(await handler(fixture('existing', [remove()], [entry(1), entry(6, entryB)]), { 'SKU-A': '5' }), 'quantity_limit_exceeded');
});
test('existing: independent add/update/delete combinations are handled', async () => {
  const request = fixture('existing', [change(3), remove(entryB), add(20, 'SKU-B')], [entry(1), entry(1, entryB)]);
  assert.deepEqual(await handler(request, { 'SKU-A': '5' }), {});
});
