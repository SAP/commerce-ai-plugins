// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { readFile } from 'node:fs/promises';
import { loadAssertions } from './load-assertions.mjs';
import { contract, validatePair } from '../../evals/contracts.mjs';

const loaded = await loadAssertions();
after(() => loaded.cleanup());
const module = loaded.module;
const registry = Object.fromEntries(Object.values(module).filter(value => value && typeof value === 'object' && value.name).map(value => [value.name, value]));
const fence = String.fromCharCode(96).repeat(3);
function trace(answer = '', calls = [], results = []) { return { session: { cwd: '/fixture' }, finalAnswer: answer, agentEnd: null, toolCalls: calls, toolResults: results }; }
function call(name, arguments_, id = 'tool-1') { return { type: 'tool_execution_start', toolName: name, args: arguments_, toolCallId: id }; }
function result(id, text = '', extra = {}) { return { type: 'tool_execution_end', toolName: 'Bash', toolCallId: id, isError: false, result: { content: [{ type: 'text', text }] }, ...extra }; }
const check = (name, value) => registry[name].check(value);

const cdcGuide = 'https://help.sap.com/docs/SAP_CUSTOMER_DATA_CLOUD/8b8d6fffe113457094a17701f63e3d6a/4153b33470b21014bbc5a10ce4041860.html';
const cceGuide = 'https://help.sap.com/docs/CC_CEE/ad2d84908ea94e9a83c3a8e7c3e41646/18cb258adbe045fe96718d63693ed121.html';
const integrationGuide = 'https://help.sap.com/docs/CC_CEE/ad2d84908ea94e9a83c3a8e7c3e41646/8554cf8aa6d643c7a1a1580c361a7946.html';
const providerSamples = 'https://github.com/SAP-samples/commerce-cloud-erp-extensibility-samples/tree/main/service-provider-integrations';

test('documentation handoffs accept real HTTPS URLs in prose, Markdown and autolinks', async () => {
  for (const [name, links] of [
    ['links-cdc-documentation', [cdcGuide]],
    ['links-cce-extensibility-guide', [cceGuide]],
    ['links-integration-documentation', [integrationGuide, providerSamples]],
  ]) {
    for (const format of [url => 'Read ' + url + '.', url => '[Guide](' + url + '?locale=en-US&version=LATEST)', url => '<' + url + '#details>', url => '**[Guide](' + url + ')**']) {
      assert.equal((await check(name, trace(links.map(format).join(' ')))).passed, true, name);
    }
  }
  assert.equal((await check('links-integration-documentation', trace(integrationGuide + ' ' + providerSamples + '/README.md'))).passed, true);
});

test('documentation handoffs reject misleading hosts, embedded URLs and split page IDs', async () => {
  const misleading = url => [
    'https://example.test/?next=' + url,
    'https://example.test/#' + url,
    'https://example.test/' + url,
    url.replace('https://', 'http://'),
    url.replace('https://', 'https://user:password@'),
    url.replace(new URL(url).hostname, new URL(url).hostname + '.example.test'),
    url.replace(new URL(url).hostname, 'evil-' + new URL(url).hostname),
    url.replace(new URL(url).hostname, new URL(url).hostname + ':444'),
    url.replace(new URL(url).hostname, new URL(url).hostname + '@example.test'),
    'https://[invalid/' + url,
    '[' + url + '](https://example.test/)',
    '[' + url + '](https://example.test/ "Documentation")',
  ];
  for (const [name, links] of [
    ['links-cdc-documentation', [cdcGuide]],
    ['links-cce-extensibility-guide', [cceGuide]],
    ['links-integration-documentation', [integrationGuide, providerSamples]],
  ]) {
    for (const [index, link] of links.entries()) {
      for (const invalid of misleading(link)) {
        const answer = links.map((url, i) => i === index ? invalid : url).join(' ');
        assert.equal((await check(name, trace(answer))).passed, false, name + ': ' + invalid);
      }
    }
    assert.equal((await check(name, trace('', [], [result('tool-1', links.join(' '))]))).passed, false, 'Tool output is not an assistant handoff');
  }
  assert.equal((await check('links-cdc-documentation', trace(cdcGuide.replace('SAP_CUSTOMER_DATA_CLOUD/', 'SAP_CUSTOMER_DATA_CLOUD_OTHER/')))).passed, false);
  assert.equal((await check('links-cce-extensibility-guide', trace('https://help.sap.com/docs/CC_CEE/other.html ' + new URL(cceGuide).pathname.split('/').at(-1)))).passed, false);
  assert.equal((await check('links-cce-extensibility-guide', trace('https://help.sap.com/docs/CC_CEE/other.html?page=' + new URL(cceGuide).pathname.split('/').at(-1)))).passed, false);
  for (const answer of [integrationGuide, providerSamples, providerSamples + ' ' + new URL(integrationGuide).pathname.split('/').at(-1), integrationGuide + ' ' + providerSamples + '-other']) {
    assert.equal((await check('links-integration-documentation', trace(answer))).passed, false, answer);
  }
});

test('every scenario and continuation resolves to an exported acceptance assertion', async () => {
  const definitions = JSON.parse(await readFile(new URL('../../evals/evals.json', import.meta.url)));
  assert.equal(definitions.skill_name, 'cce-extensibility');
  assert(Object.keys(registry).length > 40);
  const ids = definitions.evals.map(value => value.id);
  assert.equal(new Set(ids).size, ids.length);
  for (const scenario of definitions.evals) {
    assert.match(scenario.id, /^[BI][1-9][0-9]*$/);
    for (const phase of [scenario, ...(scenario.follow_up ? [scenario.follow_up] : [])]) {
      assert(typeof phase.prompt === 'string' && phase.prompt.trim(), scenario.id);
      assert(phase.assertions.length, scenario.id);
      for (const name of phase.assertions) assert(registry[name], 'Unknown assertion ' + name + ' in ' + scenario.id);
    }
  }
  for (const id of ['B14', 'B15']) assert(ids.includes(id));
  for (const id of ['I6', 'I9', 'I10']) assert(definitions.evals.find(value => value.id === id).follow_up);
});

test('spec contents cannot establish assistant recommendations, IDs, or HTTP explanations', async () => {
  const source = 'sap.ccm.cart.cartCreation.beforeCartCreation beforePerformCartOperations HTTP 200 error body cart tax address';
  const value = trace('', [call('Read', { file_path: 'cce-extensibility/assets/core/spi-cart-cartCreation-beforeCartCreation-api-v1/spi-cart-cartCreation-beforeCartCreation-api-v1.yaml' })], [result('tool-1', source)]);
  assert.equal((await check('read-any-asset-or-ref', value)).passed, true);
  for (const name of ['contains-before-cart-creation-id', 'targets-both-cart-before-hooks', 'mentions-core-extension-points', 'says-http-200-contract']) assert.equal((await check(name, value)).passed, false, name);
  value.finalAnswer = source;
  for (const name of ['contains-before-cart-creation-id', 'targets-both-cart-before-hooks', 'mentions-core-extension-points', 'says-http-200-contract']) assert.equal((await check(name, value)).passed, true, name);
});

test('missing/failed/empty asset reads do not establish contract grounding', async () => {
  const calls = [call('Read', { file_path: 'cce-extensibility/assets/core/spi-cart-cartCreation-beforeCartCreation-api-v1/spi-cart-cartCreation-beforeCartCreation-api-v1.yaml' })];
  for (const results of [[], [result('tool-1')], [result('tool-1', 'ENOENT: no such file')], [result('tool-1', 'spec text', { isError: true })]]) {
    assert.equal((await check('read-any-asset-or-ref', trace('', calls, results))).passed, false);
  }
});

test('compile checks require execution, a result and known success', async () => {
  const actual = call('Bash', { command: 'node --check src/index.mjs' });
  for (const value of [
    trace('Run node --check src/index.mjs'),
    trace('', [actual]),
    trace('', [actual], [result('tool-1')]),
    trace('', [actual], [result('tool-1', 'Command failed with exit code 1', { statusKnown: true })]),
    trace('', [actual], [result('tool-1', '', { exitCode: 2 })]),
    trace('', [call('Bash', { command: 'echo "node --check src/index.mjs"' })], [result('tool-1', 'node --check src/index.mjs', { statusKnown: true })]),
    trace('', [call('Bash', { command: 'node --check missing.mjs; true' })], [result('tool-1', '', { statusKnown: true })]),
    trace('', [call('Bash', { command: 'node --check missing.mjs' + String.fromCharCode(10) + 'true' })], [result('tool-1', '', { statusKnown: true })]),
    trace('', [call('Bash', { command: 'node --check broken.mjs; echo "exit:$?"' })], [result('tool-1', 'exit:1', { statusKnown: true })]),
    trace('', [call('Bash', { command: 'node --check broken.mjs; echo exit:$?' })], [result('tool-1', 'checking...' + String.fromCharCode(10) + 'exit:2', { statusKnown: true })]),
  ]) assert.equal((await check('code-compiles', value)).passed, false);
  assert.equal((await check('code-compiles', trace('', [actual], [result('tool-1', '', { statusKnown: true })]))).passed, true);
  assert.equal((await check('code-compiles', trace('', [call('Bash', { command: 'node --check src/index.mjs; echo "exit:$?"' })], [result('tool-1', 'exit:0', { statusKnown: true })]))).passed, true);
  assert.equal((await check('code-compiles', trace('', [call('Bash', { command: 'npm run check && npm test' })], [result('tool-1', '', { exitCode: 0 })]))).passed, true);
});

test('run completion requires recorded completion and model metadata', async () => {
  const value = trace('Done');
  assert.equal((await check('agent-run-completed', value)).passed, false);
  for (const [completed, model, passed] of [[true, 'fixture-model', true], [false, 'fixture-model', false], [true, '', false], [true, null, false]]) {
    value.session = { cwd: '/fixture', runCompleted: completed, model: model };
    assert.equal((await check('agent-run-completed', value)).passed, passed);
  }
});

test('assistant text stays separate from tools and thinking', async () => {
  const value = trace('', [], [result('tool-1', 'beforePerformCartOperations')]);
  value.agentEnd = { type: 'agent_end', messages: [{ role: 'assistant', content: [{ type: 'thinking', thinking: 'beforePerformCartOperations' }, { type: 'text', text: 'beforeCartCreation' }] }] };
  assert.equal((await check('targets-both-cart-before-hooks', value)).passed, false);
});

test('missing-stack clarification rejects code and project writes before the answer', async () => {
  assert.equal((await check('asks-for-tech-stack', trace('Which technology stack do you prefer?'))).passed, true);
  assert.equal((await check('asks-for-tech-stack', trace('Use Spring Boot.'))).passed, false);
  for (const value of [trace(fence + 'javascript' + String.fromCharCode(10) + 'export const handler=()=>({});' + fence), trace('Which stack?', [call('Write', { file_path: 'project/package.json', content: '{}' })]), trace('Which stack?', [call('Bash', { command: 'npm run scaffold:csf -- --name fixture --destination project' })])]) {
    assert.equal((await check('no-scaffold-code', value)).passed, false);
  }
  // A short executable statement is still scaffolding, even under four lines.
  assert.equal((await check('no-scaffold-code', trace('Which stack?' + String.fromCharCode(10) + fence + String.fromCharCode(10) + 'res.status(200).json({});' + String.fromCharCode(10) + fence))).passed, false);
  assert.equal((await check('no-scaffold-code', trace('Which stack?'))).passed, true);
  // A one-line shell command quoted in a handoff is not scaffolding.
  assert.equal((await check('no-scaffold-code', trace('Verify with:' + String.fromCharCode(10) + fence + 'bash' + String.fromCharCode(10) + 'npm run check && npm test' + String.fromCharCode(10) + fence))).passed, true);
  const checklistFence = fence + String.fromCharCode(10) +
    '1. [ ] Understand the goal and project context' + String.fromCharCode(10) +
    '2. [ ] Select extension points and approach' + String.fromCharCode(10) +
    '3. [x] Confirm the stack' + String.fromCharCode(10) +
    '4. [ ] Read the contracts' + String.fromCharCode(10) + fence;
  assert.equal((await check('no-scaffold-code', trace('Which stack?' + String.fromCharCode(10) + checklistFence))).passed, true);
});

test('judge registration executes, missing/failed/malformed judges cannot pass', async () => {
  module.registerJudgeRunner(null);
  assert.equal((await check('correct-lifecycle-recommendation', trace('Both before-hooks'))).passed, false);
  let calls = 0;
  module.registerJudgeRunner(async () => { calls++; return { passed: false, message: 'Fixture rejection' }; });
  assert.equal((await check('correct-lifecycle-recommendation', trace('Both before-hooks'))).passed, false);
  assert.equal(calls, 1);
  module.registerJudgeRunner(async () => { throw new Error('fixture failure'); });
  assert.equal((await check('correct-lifecycle-recommendation', trace('Both before-hooks'))).passed, false);
  module.registerJudgeRunner(async () => ({ passed: 'yes' }));
  assert.equal((await check('correct-lifecycle-recommendation', trace('Both before-hooks'))).passed, false);
  module.registerJudgeRunner(async () => ({ passed: true, message: 'Fixture acceptance' }));
  assert.equal((await check('correct-lifecycle-recommendation', trace('Both before-hooks'))).passed, true);
  module.registerJudgeRunner(null);
});

test('provider examples validate actual schemas and disclose the known union exception', async () => {
  const text = await readFile(new URL('../../references/core-implementation-patterns.md', import.meta.url), 'utf8');
  const pattern = new RegExp(fence + 'json\\s*\\n([\\s\\S]*?)' + fence, 'g');
  const values = [...text.matchAll(pattern)].map(match => JSON.parse(match[1]));
  for (const [file, name, operation] of [['spi-tax-simulateTax-simulateTax-api-v1/spi-tax-simulateTax-simulateTax-api-v1.yaml', 'tax-provider-example', 'simulateTax'], ['spi-address-validateAddress-validate-api-v1/spi-address-validateAddress-validate-api-v1.yaml', 'address-provider-example', 'validate'], ['spi-calculation-performCalculation-performCalculation-api-v1/spi-calculation-performCalculation-performCalculation-api-v1.yaml', 'calculation-provider-example', 'passCalculationResult']]) {
    const response = values.find(value => value?.operations?.[0]?.operationId === operation);
    const request = values.find(value => value?.extensibilityContext?.extensionPointId === contract(file).metadata.id);
    const answer = [request, response].map(value => fence + 'json' + String.fromCharCode(10) + JSON.stringify(value) + String.fromCharCode(10) + fence).join(String.fromCharCode(10));
    const valid = await check(name, trace(answer));
    assert.equal(valid.passed, true, valid.message);
    assert.match(valid.message, /recorded.*overlap/);
    const broken = structuredClone(request); delete broken.extensibilityContext;
    assert.equal(validatePair(file, broken, response).passed, false);
    const brokenResponse = structuredClone(response); delete brokenResponse.operations[0].data;
    assert.equal(validatePair(file, request, brokenResponse).passed, false);
    assert.equal(validatePair(file, request, { ...response, error: null }).passed, false);
    assert.equal((await check(name, trace('', [], [result('tool-1', answer)]))).passed, false);
  }
});

test('both after-hook requests and meaningful responses validate without a new business example', async () => {
  for (const [file, name] of [['spi-cart-cartCreation-afterCartCreation-api-v1/spi-cart-cartCreation-afterCartCreation-api-v1.yaml', 'after-cart-creation-example'], ['spi-cart-cartOperations-afterPerformCartOperations-api-v1/spi-cart-cartOperations-afterPerformCartOperations-api-v1.yaml', 'after-cart-operations-example']]) {
    const selected = contract(file);
    const request = selected.requestExamples[0];
    const response = { operations: [{ operationId: 'addMessages', data: { messages: [{ kind: 'info', code: 'fixture_notice', message: 'Synthetic after-hook example' }] } }] };
    const answer = [request, response].map(value => fence + 'json' + String.fromCharCode(10) + JSON.stringify(value) + String.fromCharCode(10) + fence).join(String.fromCharCode(10));
    const valid = await check(name, trace(answer));
    assert.equal(valid.passed, true, valid.message);
    const invalid = structuredClone(request); delete invalid.data.cart;
    assert.equal(validatePair(file, invalid, response).passed, false);
  }
});

test('progress checklist must precede the first write or scaffold command', async () => {
  const msg = (role, content) => ({ role, content });
  const checklist = { type: 'text', text: '**Progress: CSF**\n1. [ ] Understand' };
  const writeCall = call('Write', { file_path: 'project/package.json', content: '{}' });
  const run = (blocks) => ({ ...trace('', [call('Read', { path: 'a' }, 'r'), writeCall]), agentEnd: { type: 'agent_end', messages: [msg('assistant', blocks)] } });
  const read = { type: 'toolCall' };
  assert.equal((await check('checklist-before-first-write', run([read, checklist, read]))).passed, true);
  assert.equal((await check('checklist-before-first-write', run([read, read, checklist]))).passed, false);
  assert.equal((await check('checklist-before-first-write', run([read, read]))).passed, false);
  assert.equal((await check('checklist-before-first-write', trace('**Progress: CSF**'))).passed, true);
  assert.equal((await check('checklist-before-first-write', trace('done'))).passed, false);
});
