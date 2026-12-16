// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { loadCoreYaml as load } from '../generate-file-index.mjs';

const skill = new URL('../../', import.meta.url);
const reference = await readFile(new URL('references/core-implementation-patterns.md', skill), 'utf8');
function example(name) {
  const marker = '**Example: ' + name + '**';
  const start = reference.indexOf(marker);
  assert(start >= 0, 'Missing worked example: ' + name);
  const match = reference.slice(start + marker.length).match(/^\s*`{3}(?:javascript|json)\n([\s\S]*?)\n`{3}/);
  assert(match, 'Missing code for example: ' + name);
  return match[1];
}
const moduleFromExample = (name) => import('data:text/javascript;base64,' + Buffer.from(example(name)).toString('base64'));
const { handler } = await moduleFromExample('Cart quantity handler');
const { createCompatibilityHandler } = await moduleFromExample('Compatibility handler');

async function requestExample(name) {
  const spec = load(await readFile(new URL('assets/core/' + name, skill), 'utf8'));
  for (const item of Object.values(spec.paths)) for (const operation of Object.values(item)) {
    const media = operation.requestBody?.content?.['application/json'];
    const value = Object.values(media?.examples ?? {})[0]?.value ?? media?.example;
    if (value) return value;
  }
  throw new Error('No source request fixture: ' + name);
}
const creation = await requestExample('spi-cart-cartCreation-beforeCartCreation-api-v1/spi-cart-cartCreation-beforeCartCreation-api-v1.yaml');
const existing = await requestExample('spi-cart-cartOperations-beforePerformCartOperations-api-v1/spi-cart-cartOperations-beforePerformCartOperations-api-v1.yaml');
const sourceEntry = existing.data.cart.entries[0];
const ENTRY_A = 'c5427f46-d3b5-4292-abd0-97ae39458a45';
const ENTRY_B = 'd5427f46-d3b5-4292-abd0-97ae39458a46';
const entry = (productId, quantity, id = ENTRY_A) => ({ ...structuredClone(sourceEntry), id, productId, quantity });
const add = (productId, quantity) => ({ operationId: 'addToCart', data: { productId, quantity } });
const update = (entryId, quantity) => ({ operationId: 'updateCartEntry', data: { entryId, quantity } });
const remove = (entryId) => ({ operationId: 'deleteCartEntry', data: { entryId } });
function request(phase, operations = [], entries = []) {
  const value = structuredClone(phase === 'creation' ? creation : existing);
  value.apiContext.operations = operations;
  if (phase !== 'creation') value.data.cart.entries = entries;
  return value;
}

for (const phase of ['creation', 'existing']) {
  test(phase + ': exact-limit add passes and an above-limit add reports structured details', () => {
    const entries = phase === 'creation' ? [] : [entry('SKU-A', 2)];
    const exactAdd = phase === 'creation' ? 5 : 3;
    assert.deepEqual(handler(request(phase, [add('SKU-A', exactAdd)], entries), { 'SKU-A': '5' }), {});
    const result = handler(request(phase, [add('SKU-A', exactAdd + 1)], entries), { 'SKU-A': '5' });
    assert.equal(result.error.code, 'quantity_limit_exceeded');
    assert.deepEqual(result.error.details, [
      { code: 'product_quantity_limit', message: 'SKU-A', target: 'productId' },
      { code: 'max_quantity_allowed', message: '5', target: 'quantity' },
    ]);
    assert(!Object.hasOwn(result, 'operations'));
  });
  test(phase + ': repeated adds use the resulting product total', () => {
    const result = handler(request(phase, [add('SKU-A', 3), add('SKU-A', 3)]), { 'SKU-A': '5' });
    assert.equal(result.error.code, 'quantity_limit_exceeded');
  });
  test(phase + ': unconfigured products and an absent limit map remain unrestricted', () => {
    assert.deepEqual(handler(request(phase, [add('SKU-B', 20)]), { 'SKU-A': '5' }), {});
    assert.deepEqual(handler(request(phase, [add('SKU-A', 20)])), {});
  });
}

test('updates replace an entry quantity rather than adding it', () => {
  assert.deepEqual(handler(request('existing', [update(ENTRY_A, 5)], [entry('SKU-A', 4)]), { 'SKU-A': '5' }), {});
  assert.equal(handler(request('existing', [update(ENTRY_A, 6)], [entry('SKU-A', 4)]), { 'SKU-A': '5' }).error.code,
    'quantity_limit_exceeded');
});

test('multiple entries of one product are summed and an update preserves the other entry', () => {
  const entries = [entry('SKU-A', 2, ENTRY_A), entry('SKU-A', 3, ENTRY_B)];
  assert.equal(handler(request('existing', [add('SKU-A', 1)], entries), { 'SKU-A': '5' }).error.code,
    'quantity_limit_exceeded');
  assert.equal(handler(request('existing', [update(ENTRY_A, 3)], entries), { 'SKU-A': '5' }).error.code,
    'quantity_limit_exceeded');
});

test('deleting one entry preserves the other quantity for that product', () => {
  const entries = [entry('SKU-A', 2, ENTRY_A), entry('SKU-A', 6, ENTRY_B)];
  assert.equal(handler(request('existing', [remove(ENTRY_A)], entries), { 'SKU-A': '5' }).error.code,
    'quantity_limit_exceeded');
  assert.deepEqual(handler(request('existing', [remove(ENTRY_B)], entries), { 'SKU-A': '5' }), {});
});

test('independent add/update/delete combinations have order-independent results', () => {
  const entries = [entry('SKU-A', 2, ENTRY_A), entry('SKU-B', 3, ENTRY_B)];
  const operations = [add('SKU-C', 2), update(ENTRY_A, 5), remove(ENTRY_B)];
  const limits = { 'SKU-A': '5', 'SKU-B': '1', 'SKU-C': '2' };
  assert.deepEqual(handler(request('existing', operations, entries), limits), {});
  assert.deepEqual(handler(request('existing', [...operations].reverse(), entries), limits), {});
});

test('invalid configured limits return the agreed configuration error policy', () => {
  for (const raw of ['abc', '', ' ', '-1', 'Infinity', '1.5', '9007199254740992', 5, null]) {
    const result = handler(request('creation', [add('SKU-A', 1)]), { 'SKU-A': raw });
    assert.equal(result.error.code, 'invalid_configuration', 'Limit: ' + raw);
    assert.equal(result.error.target, 'functionConfiguration');
  }
  assert.deepEqual(handler(request('creation'), { 'SKU-A': '0' }), {});
  assert.equal(handler(request('creation', [add('SKU-A', 1)]), { 'SKU-A': '0' }).error.code, 'quantity_limit_exceeded');
});

test('does not mutate the request and rejects unresolved entry references', () => {
  const input = request('existing', [update(ENTRY_A, 3)], [entry('SKU-A', 2)]);
  const copy = structuredClone(input);
  handler(input, { 'SKU-A': '5' });
  assert.deepEqual(input, copy);
  assert.equal(handler(request('existing', [update(ENTRY_A, 3)]), { 'SKU-A': '5' }).error.code, 'validation_violation');
});

test('ambiguous repeated-entry and same-product add/change batches are explicit coverage guards', () => {
  for (const operations of [[update(ENTRY_A, 2), update(ENTRY_A, 3)], [add('SKU-A', 1), remove(ENTRY_A)]]) {
    assert.equal(handler(request('existing', operations, [entry('SKU-A', 2)]), { 'SKU-A': '5' }).error.code,
      'operation_semantics_unconfirmed');
  }
});

test('merge behavior remains explicitly unvalidated, following the stated sample limitation', () => {
  const input = request('creation', [{ operationId: 'mergeCart', data: { sourceCartId: ENTRY_A } }]);
  assert.deepEqual(handler(input, { 'SKU-A': '5' }), {});
});

test('quantity example refuses an after-hook instead of pretending to block it', () => {
  const input = request('creation', [add('SKU-A', 20)]);
  input.extensibilityContext.extensionPointId = 'sap.ccm.cart.cartCreation.afterCartCreation';
  assert.equal(handler(input, { 'SKU-A': '5' }).error.code, 'unsupported_extension_point');
});

for (const phase of ['creation', 'existing']) {
  test(phase + ': compatibility example allows/rejects additions using mocked external data', async () => {
    let observed;
    const validate = createCompatibilityHandler({ findCompatibleProducts: async (args) => {
      observed = args;
      return ['SKU-A'];
    } });
    const lookupContext = { trustedIdentityReference: 'fixture-user' };
    assert.deepEqual(await validate(request(phase, [add('SKU-A', 1), add('SKU-A', 2)]), lookupContext), {});
    assert.deepEqual(observed, { productIds: ['SKU-A'], lookupContext });
    const result = await validate(request(phase, [add('SKU-B', 1)]), lookupContext);
    assert.equal(result.error.code, 'product_not_compatible');
    assert.equal(result.error.target, 'productId');
  });
}

test('compatibility lookup failures, invalid results, and missing trusted context block explicitly', async () => {
  const input = request('creation', [add('SKU-A', 1)]);
  const failing = createCompatibilityHandler({ findCompatibleProducts: async () => { throw new Error('Unavailable'); } });
  assert.equal((await failing(input, {})).error.code, 'compatibility_lookup_failed');
  const invalid = createCompatibilityHandler({ findCompatibleProducts: async () => 'SKU-A' });
  assert.equal((await invalid(input, {})).error.code, 'compatibility_lookup_failed');
  assert.equal((await invalid(input)).error.code, 'lookup_context_missing');
});

test('compatibility scope excludes unchanged entries and performs no lookup without additions', async () => {
  const validate = createCompatibilityHandler({ findCompatibleProducts: async () => { assert.fail('Unexpected lookup'); } });
  assert.deepEqual(await validate(request('existing', [remove(ENTRY_A)], [entry('SKU-A', 2)])), {});
  const input = request('creation');
  input.extensibilityContext.extensionPointId = 'sap.ccm.cart.cartCreation.afterCartCreation';
  assert.equal((await validate(input)).error.code, 'unsupported_extension_point');
});

test('provider examples keep contract-specific input and complete meaningful result data', () => {
  const input = JSON.parse(example('Tax request'));
  const output = JSON.parse(example('Tax response'));
  assert(!Object.hasOwn(input, 'apiContext'));
  assert(!Object.hasOwn(input.data, 'cart'));
  assert.equal(output.operations[0].operationId, 'simulateTax');
  const tax = output.operations[0].data;
  assert.deepEqual(tax.items.map((item) => item.id), input.data.items.map((item) => item.id));
  assert.equal(Number(tax.items.reduce((total, item) => total + item.taxTotal, 0).toFixed(2)), tax.totalTax);
  assert.equal(tax.subTotal + tax.totalTax, tax.total);
  assert(!Object.hasOwn(tax, 'transactionId'));
  const address = JSON.parse(example('Address request'));
  assert.equal(typeof address.data.postalAddress.town, 'object');
  assert.equal(JSON.parse(example('Address response')).operations[0].operationId, 'validate');
});
