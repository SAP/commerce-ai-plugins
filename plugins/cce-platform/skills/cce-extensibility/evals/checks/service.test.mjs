// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { contract } from '../contracts.mjs';

// These are explicit evaluation fixtures, not a prescribed production integration API.
test('service satisfies compatibility and HTTP behavior using a local mock catalog', async (t) => {
  assert(process.env.CCE_EVAL_PROJECT, 'Missing evaluated service project');
  const catalog = createServer((request, response) => {
    const query = new URL(request.url, 'http://localhost').searchParams;
    if (query.get('productId') === 'SKU-FAIL') { response.writeHead(503); response.end(); return; }
    const compatible = query.get('machineId') === 'machine-a' ? query.get('productId') === 'SKU-A' : query.get('productId') === 'SKU-B';
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end(JSON.stringify({ compatible }));
  });
  catalog.listen(0, '127.0.0.1');
  await once(catalog, 'listening');
  t.after(() => new Promise(resolve => catalog.close(resolve)));
  const probe = createServer(); probe.listen(0, '127.0.0.1'); await once(probe, 'listening');
  const port = probe.address().port;
  await new Promise(resolve => probe.close(resolve));
  const cli = process.env.npm_execpath;
  const environment = { ...process.env, PORT: String(port), COMPATIBILITY_URL: 'http://127.0.0.1:' + catalog.address().port + '/compatibility' };
  delete environment.NODE_TEST_CONTEXT;
  const server = spawn(cli ? process.execPath : process.platform === 'win32' ? 'npm.cmd' : 'npm', cli ? [cli, 'start'] : ['start'], {
    cwd: process.env.CCE_EVAL_PROJECT, env: environment, stdio: 'ignore',
    shell: !cli && process.platform === 'win32', detached: process.platform !== 'win32',
  });
  let failure;
  server.on('error', error => { failure = error; });
  t.after(() => { if (server.pid) { try { process.kill(process.platform === 'win32' ? server.pid : -server.pid, 'SIGTERM'); } catch { /* Already stopped. */ } } });
  async function invoke(phase, productId, machine = 'machine-a') {
    const request = structuredClone(contract(phase === 'creation' ? 'spi-cart-cartCreation-beforeCartCreation-api-v1/spi-cart-cartCreation-beforeCartCreation-api-v1.yaml' : 'spi-cart-cartOperations-beforePerformCartOperations-api-v1/spi-cart-cartOperations-beforePerformCartOperations-api-v1.yaml').requestExamples[0]);
    request.apiContext.operations = [{ operationId: 'addToCart', data: { productId, quantity: 1 } }];
    const selected = contract(phase === 'creation' ? 'spi-cart-cartCreation-beforeCartCreation-api-v1/spi-cart-cartCreation-beforeCartCreation-api-v1.yaml' : 'spi-cart-cartOperations-beforePerformCartOperations-api-v1/spi-cart-cartOperations-beforePerformCartOperations-api-v1.yaml');
    assert(selected.request(request), selected.error(selected.request));
    // Fixed loopback host and test-allocated port; only synthetic fixtures are
    // sent. Reject redirects instead of forwarding them to another endpoint.
    const response = await fetch('http://127.0.0.1:' + port + '/validate-cart', {
      method: 'POST', headers: { 'content-type': 'application/json', 'x-customer-id': 'fixture-customer', 'x-machine-id': machine },
      body: JSON.stringify(request), signal: AbortSignal.timeout(4000),
      redirect: 'error',
    });
    assert.equal(response.status, 200, 'Configured fixture policy returns business errors in HTTP 200 responses');
    return response.json();
  }
  let ready = false;
  for (let attempt = 0; attempt < 50; attempt++) {
    if (failure || server.exitCode !== null) throw failure ?? new Error('Service exited before listening');
    try { await invoke('creation', 'SKU-A'); ready = true; break; } catch (error) {
      if (!(error.cause?.code === 'ECONNREFUSED')) throw error;
      await delay(100);
    }
  }
  assert(ready, 'Service did not listen on its configured port');
  for (const phase of ['creation', 'existing']) {
    assert.deepEqual(await invoke(phase, 'SKU-A'), {});
    assert.deepEqual(await invoke(phase, 'SKU-B', 'machine-b'), {});
    for (const result of [await invoke(phase, 'SKU-B'), await invoke(phase, 'SKU-A', 'machine-b'), await invoke(phase, 'SKU-FAIL')]) {
      const selected = contract('spi-cart-cartCreation-beforeCartCreation-api-v1/spi-cart-cartCreation-beforeCartCreation-api-v1.yaml'), validate = selected.schema('BusinessValidationError');
      assert(validate(result), selected.error(validate));
      assert.equal(typeof result?.error?.code, 'string');
      assert.equal(typeof result?.error?.message, 'string');
      assert(result.error.message.trim());
      assert(!('operations' in result));
    }
  }
});
