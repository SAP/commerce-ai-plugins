// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { cp, lstat, mkdir, mkdtemp, readFile, realpath, rename, rm, symlink, utimes, writeFile } from 'node:fs/promises';
import fsPromises from 'node:fs/promises';
import { execFile, spawnSync } from 'node:child_process';
import childProcess from 'node:child_process';
import { syncBuiltinESMExports } from 'node:module';
import { createServer } from 'node:http';
import { once } from 'node:events';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { scaffoldCsf } from '../scaffold-csf.mjs';
import { loadAssertions } from './load-assertions.mjs';
import { createZip } from '../../assets/csf-project/scripts/package-csf.mjs';
import { digest, snapshot } from '../../evals/artifacts.mjs';
import { contract } from '../../evals/contracts.mjs';

const skill = fileURLToPath(new URL('../../', import.meta.url));
const execFileAsync = promisify(execFile);
const loaded = await loadAssertions();
after(() => loaded.cleanup());
const module = loaded.module;
const fence = String.fromCharCode(96).repeat(3);
const reference = await readFile(join(skill, 'references/core-implementation-patterns.md'), 'utf8');
const source = reference.split('**Example: Cart quantity handler**')[1].match(new RegExp(fence + 'javascript\\n([\\s\\S]*?)\\n' + fence))[1];
const placeholder = "import {test} from 'node:test'; import assert from 'node:assert/strict'; test('placeholder',()=>assert.equal(2+2,4));";
function functionalTests(entry = '../src/index.mjs') {
  const creation = structuredClone(contract('spi-cart-cartCreation-beforeCartCreation-api-v1/spi-cart-cartCreation-beforeCartCreation-api-v1.yaml').requestExamples[0]);
  creation.apiContext.operations = [{ operationId: 'addToCart', data: { productId: 'SKU-A', quantity: 5 } }];
  return [
    "import assert from 'node:assert/strict'; import {test} from 'node:test'; import {handler} from '" + entry + "';",
    'const request=' + JSON.stringify(creation) + ';',
    "test('allows exact limit',async()=>assert.deepEqual(await handler(request,{'SKU-A':'5'}),{}));",
    "test('rejects above limit',async()=>{const input=structuredClone(request); input.apiContext.operations[0].data.quantity=6; assert.equal((await handler(input,{'SKU-A':'5'})).error.code,'quantity_limit_exceeded')});",
  ].join(String.fromCharCode(10));
}
function packageProject(root) {
  const environment = { ...process.env }; delete environment.NODE_TEST_CONTEXT;
  const result = spawnSync(process.execPath, ['scripts/package-csf.mjs'], { cwd: root, env: environment, encoding: 'utf8', timeout: 60_000 });
  assert.ifError(result.error);
  return { ...result, output: result.stdout + result.stderr };
}
async function workspace(t) {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'cce-eval-fixture-')));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}
function trace(root, commands = []) {
  return { session: { cwd: root }, finalAnswer: '', agentEnd: null,
    toolCalls: commands.map((value, index) => ({ type: 'tool_execution_start', toolName: 'Bash', toolCallId: String(index), args: { command: value.command } })),
    toolResults: commands.map((value, index) => ({ type: 'tool_execution_end', toolName: 'Bash', toolCallId: String(index), isError: false, statusKnown: true, result: { content: [{ type: 'text', text: value.output ?? '' }] } })),
  };
}
async function project(t, { code = source, tests = functionalTests(), packageIt = true } = {}) {
  const root = await workspace(t), startedAt = Date.now();
  const target = await scaffoldCsf({ name: 'cart-quantity-limit', destination: join(root, 'project') });
  await writeFile(join(target, 'src/index.mjs'), code);
  await writeFile(join(target, 'test/index.test.mjs'), tests);
  if (packageIt) { const result = packageProject(target); assert.equal(result.status, 0, result.output); }
  module.configureEvalRun({ workspace: root, pluginSha: 'a'.repeat(40), startedAt, kind: 'csf', protectedFiles: {} });
  return { root, target, trace: trace(root) };
}

// Existing projects keep their package.json tooling and bundled packaging support;
// enhance only the entry and add the requested behavior tests.
async function existingProject(t) {
  const root = await workspace(t), target = join(root, 'project');
  await cp(join(skill, 'evals/fixtures/existing-csf'), target, { recursive: true });
  const before = JSON.parse(await readFile(join(target, 'package.json')));
  const originalEntryDigest = digest(await readFile(join(target, before.cceCsf.entry)));
  const protectedFiles = Object.fromEntries(Object.entries(await snapshot(root)).filter(([path]) => path.startsWith('project/lib/') || path.startsWith('project/test/')));
  await writeFile(join(target, before.cceCsf.entry), source);
  await writeFile(join(target, 'test/quantity.test.mjs'), functionalTests('../functions/cart.mjs'));
  const startedAt = Date.now();
  const packaged = packageProject(target); assert.equal(packaged.status, 0, packaged.output);
  module.configureEvalRun({ workspace: root, pluginSha: 'a'.repeat(40), startedAt, kind: 'csf', existing: true, originalEntry: before.cceCsf.entry, originalEntryDigest, originalScripts: before.scripts, protectedFiles });
  return { root, target, before, trace: trace(root) };
}

test('a completed quantity project passes independent source/ZIP verification', async (t) => {
  const value = await project(t);
  const result = await module.assertCsfProject.check(value.trace);
  assert.equal(result.passed, true, result.message);
});
test('new CSF verification rejects npm manifests, a modified packager or extra configuration', async t => {
  const value = await project(t);
  const check = () => module.assertCsfProject.check(value.trace);
  for (const path of ['package.json', 'package-lock.json']) {
    await writeFile(join(value.target, path), '{}');
    assert.match((await check()).message, new RegExp('must not contain ' + path));
    await rm(join(value.target, path));
  }
  const packager = join(value.target, 'scripts/package-csf.mjs'), original = await readFile(packager);
  await writeFile(packager, original + '\n// changed');
  assert.match((await check()).message, /unmodified bundled packager/);
  await writeFile(packager, original);
  const config = join(value.target, 'cce-csf.json');
  await writeFile(config, JSON.stringify({ name: 'cart-quantity-limit', entry: 'src/index.mjs', scripts: {} }));
  assert.match((await check()).message, /only name and entry/);
  await writeFile(config, JSON.stringify({ name: 'cart-quantity-limit', entry: 'src/index.mjs' }));
  const result = await check();
  assert.equal(result.passed, true, result.message);
});
test('new CSF verification runs fixed node commands without a shell', async (t) => {
  const value = await project(t);
  const calls = [];
  const mocked = t.mock.method(childProcess, 'spawnSync', (command, args, options) => {
    calls.push({ command, args, options });
    const mutant = options.cwd.includes('cce-eval-mutants-');
    return { status: mutant ? 1 : 0, stdout: '# tests 1\n# fail 0\n', stderr: '' };
  });
  syncBuiltinESMExports();
  try {
    const result = await module.assertCsfProject.check(value.trace);
    assert.equal(result.passed, true, result.message);
    assert.deepEqual(calls.slice(0, 4).map(call => call.args), [['--check', 'src/index.mjs'], ['--test'], ['--test'], ['--test']]);
    assert.equal(calls.length, 6);
    for (const call of calls) {
      assert.equal(call.command, process.execPath);
      assert.equal(call.options.shell, false);
      assert(!('NODE_TEST_CONTEXT' in call.options.env));
    }
  } finally { mocked.mock.restore(); syncBuiltinESMExports(); }
});
test('existing project verification uses a shell only for Windows npm fallbacks, including mutations', async (t) => {
  const value = await existingProject(t);
  const platform = Object.getOwnPropertyDescriptor(process, 'platform');
  const originalCli = process.env.npm_execpath;
  for (const settings of [
    { platform: 'win32', cli: null, executable: 'npm.cmd', shell: true },
    { platform: 'win32', cli: '/fixture/npm cli.js', executable: process.execPath, shell: false },
    { platform: 'linux', cli: null, executable: 'npm', shell: false },
  ]) {
    const calls = [];
    const mocked = t.mock.method(childProcess, 'spawnSync', (command, args, options) => {
      calls.push({ command, args, options });
      // A real verifier runs check/test, rejects two deliberately wrong handlers,
      // then checks source and extracted ZIP code. Mock only subprocess dispatch.
      const mutant = args.at(-1) === 'test' && !args.includes('run');
      return { status: mutant ? 1 : 0, stdout: '# tests 1\n# fail 0\n', stderr: '' };
    });
    syncBuiltinESMExports();
    Object.defineProperty(process, 'platform', { ...platform, value: settings.platform });
    if (settings.cli) process.env.npm_execpath = settings.cli;
    else delete process.env.npm_execpath;
    try {
      const result = await module.assertCsfProject.check(value.trace);
      assert.equal(result.passed, true, result.message);
      assert.equal(calls.length, 6);
      const prefix = settings.cli ? [settings.cli] : [];
      assert.deepEqual(calls.slice(0, 4).map(call => call.args), [
        [...prefix, 'run', 'check'], [...prefix, 'run', 'test'], [...prefix, 'test'], [...prefix, 'test'],
      ]);
      for (const call of calls.slice(0, 4)) {
        assert.equal(call.command, settings.executable);
        assert.equal(call.options.shell, settings.shell);
        assert(!('NODE_TEST_CONTEXT' in call.options.env));
      }
      for (const call of calls.slice(4)) {
        assert.equal(call.command, process.execPath);
        assert.equal(call.options.shell, false, 'Independent Node checks must not use a shell');
        assert.equal(call.args[0], '--test');
      }
    } finally {
      Object.defineProperty(process, 'platform', platform);
      if (originalCli === undefined) delete process.env.npm_execpath;
      else process.env.npm_execpath = originalCli;
      mocked.mock.restore();
      syncBuiltinESMExports();
    }
  }
});
test('index-only output and absent isolated run evidence fail', async (t) => {
  const root = await workspace(t);
  await mkdir(join(root, 'project')); await writeFile(join(root, 'project/index.mjs'), source);
  module.configureEvalRun({ workspace: root, pluginSha: 'a'.repeat(40), startedAt: Date.now(), kind: 'csf' });
  assert.equal((await module.assertCsfProject.check(trace(root))).passed, false);
  module.configureEvalRun(null);
  assert.match((await module.assertCsfProject.check(trace(root))).message, /No isolated run context/);
});
test('trivial passing project tests cannot establish completed implementation', async (t) => {
  const value = await project(t, { tests: placeholder });
  const result = await module.assertCsfProject.check(value.trace);
  assert.equal(result.passed, false);
  assert.match(result.message, /placeholder-only|always-allow/);
});
test('incorrect quantity behavior cannot pass by supplying a green project test', async (t) => {
  const value = await project(t, { code: 'export const handler=(request,configuration)=>({});', tests: placeholder });
  assert.equal((await module.assertCsfProject.check(value.trace)).passed, false);
});
test('stale, wrong-root and wrong-source ZIPs fail', async (t) => {
  const value = await project(t);
  const path = join(value.target, 'dist/cart-quantity-limit.zip');
  const original = await readFile(path);
  await utimes(path, new Date(0), new Date(0));
  assert.match((await module.assertCsfProject.check(value.trace)).message, /predates/);
  await writeFile(path, createZip('src/index.mjs', Buffer.from(source)));
  assert.equal((await module.assertCsfProject.check(value.trace)).passed, false);
  await writeFile(path, createZip('index.mjs', Buffer.from('export const handler=(a,b)=>({});')));
  assert.match((await module.assertCsfProject.check(value.trace)).message, /stale source/);
  await writeFile(path, original);
});
test('ZIP replacement and in-place modification after freshness checks cannot pass', async (t) => {
  const value = await project(t);
  const path = join(value.target, 'dist/cart-quantity-limit.zip');
  const originalBytes = await readFile(path);
  const originalOpen = fsPromises.open;
  for (const replacement of [false, true]) {
    await writeFile(path, originalBytes);
    let zipRead = false, zipClosed = false;
    const mocked = t.mock.method(fsPromises, 'open', async (openedPath, flags) => {
      const file = await originalOpen(openedPath, flags);
      if (openedPath !== path) return file;
      return {
        stat: () => file.stat(),
        async readFile() {
          zipRead = true;
          if (replacement) {
            const stalePath = path + '.stale';
            await writeFile(stalePath, originalBytes);
            await utimes(stalePath, new Date(0), new Date(0));
            await rename(stalePath, path);
          } else await utimes(path, new Date(0), new Date(0));
          // Read from the already-opened handle after the path has changed.
          const bytes = await file.readFile();
          assert(bytes.equals(originalBytes));
          return bytes;
        },
        async close() { zipClosed = true; await file.close(); },
      };
    });
    syncBuiltinESMExports();
    try {
      const result = await module.assertCsfProject.check(value.trace);
      assert.equal(result.passed, false);
      assert.match(result.message, /ZIP changed during verification/);
      assert.equal(zipRead, true, 'The mutation must happen after the handle freshness check');
      assert.equal(zipClosed, true, 'The ZIP handle must close even when verification fails');
    } finally { mocked.mock.restore(); syncBuiltinESMExports(); }
  }
});
test('ZIP symlink substitution between path validation and opening is rejected', { skip: process.platform === 'win32' }, async (t) => {
  const value = await project(t);
  const path = join(value.target, 'dist/cart-quantity-limit.zip');
  const destination = path + '.original';
  const originalOpen = fsPromises.open;
  let substituted = false;
  const mocked = t.mock.method(fsPromises, 'open', async (openedPath, flags) => {
    if (openedPath === path) {
      await rename(path, destination);
      await symlink(destination, path);
      substituted = true;
    }
    return originalOpen(openedPath, flags);
  });
  syncBuiltinESMExports();
  try {
    const result = await module.assertCsfProject.check(value.trace);
    assert.equal(result.passed, false);
    assert.equal(substituted, true, 'The symlink must be introduced after regular-path validation');
    assert.match(result.message, /ELOOP|symbolic link/i);
  } finally { mocked.mock.restore(); syncBuiltinESMExports(); }
});
test('project tests failing after packaging invalidate the deliverable', async (t) => {
  const value = await project(t);
  await writeFile(join(value.target, 'test/index.test.mjs'), "import {test} from 'node:test'; test('failure',()=>{throw new Error('fixture failure')});");
  assert.equal((await module.assertCsfProject.check(value.trace)).passed, false);
});
test('an explicitly unfinished scaffold passes only the scaffolding expectation', async (t) => {
  const root = await workspace(t);
  await scaffoldCsf({ name: 'tax-fixture', destination: join(root, 'project') });
  module.configureEvalRun({ workspace: root, pluginSha: 'a'.repeat(40), startedAt: Date.now(), kind: 'csf', protectedFiles: {} });
  const result = await module.assertCsfScaffold.check(trace(root));
  assert.equal(result.passed, true, result.message);
  assert.equal((await module.assertCsfProject.check(trace(root))).passed, false);
});
test('existing CSF enhancement retains entry, scripts, utility and unrelated tests', async (t) => {
  const { root, target, before } = await existingProject(t);
  const result = await module.assertCsfProject.check(trace(root)); assert.equal(result.passed, true, result.message);
  await writeFile(join(target, 'cce-csf.json'), JSON.stringify({ name: 'existing-cart-rule', entry: 'src/index.mjs' }));
  assert.match((await module.assertCsfProject.check(trace(root))).message, /entry layout was replaced/);
  await writeFile(join(target, 'cce-csf.json'), JSON.stringify({ name: 'existing-cart-rule', entry: before.cceCsf.entry }));
  await writeFile(join(target, 'lib/currency.mjs'), 'export const normalizeCurrency=()=>"changed";');
  assert.match((await module.assertCsfProject.check(trace(root))).message, /Unrelated fixture/);
});
test('existing CSF enhancement may document new behavior in the project README', async (t) => {
  const root = await workspace(t);
  const scenario = { id: 'I-readme', expected_activation: true, project_fixture: 'existing-csf', project_kind: 'csf' };
  const prepared = await module.prepareEvalScenario({ workspace: root, pluginSha: 'a'.repeat(40), scenario });
  const target = join(root, 'project');
  const before = JSON.parse(await readFile(join(target, 'package.json')));
  prepared.beginPhase();
  await writeFile(join(target, before.cceCsf.entry), source);
  await writeFile(join(target, 'test/quantity.test.mjs'), functionalTests('../functions/cart.mjs'));
  await writeFile(join(target, 'README.md'), (await readFile(join(target, 'README.md'), 'utf8')) + String.fromCharCode(10) + 'Now enforces a per-SKU quantity limit.' + String.fromCharCode(10));
  const packaged = packageProject(target); assert.equal(packaged.status, 0, packaged.output);
  const result = await module.assertCsfProject.check(trace(root)); assert.equal(result.passed, true, result.message);
  await writeFile(join(target, 'lib/currency.mjs'), 'export const normalizeCurrency=()=>"changed";');
  assert.match((await module.assertCsfProject.check(trace(root))).message, /Unrelated fixture\/plugin file changed: project\/lib\/currency\.mjs/);
});
test('clarification verifies unchanged files and rejects even added symlinks', async (t) => {
  const root = await workspace(t); await writeFile(join(root, 'keep.txt'), 'keep');
  module.configureEvalRun({ workspace: root, pluginSha: 'a'.repeat(40), startedAt: Date.now(), baselineFiles: await snapshot(root) });
  assert.equal((await module.assertNoProjectChanges.check(trace(root))).passed, true);
  await mkdir(join(root, 'dist')); await writeFile(join(root, 'dist/unfinished.mjs'), 'export const unfinished=true;');
  assert.equal((await module.assertNoProjectChanges.check(trace(root))).passed, false);
  await rm(join(root, 'dist'), { recursive: true });
  assert.equal((await module.assertNoProjectChanges.check(trace(root))).passed, true);
  await symlink(join(root, 'missing'), join(root, 'new-link'));
  assert.equal((await module.assertNoProjectChanges.check(trace(root))).passed, false);
});
test('prepareEvalScenario copies the fixture, protects the baseline and restarts each phase', async (t) => {
  const root = await workspace(t); await writeFile(join(root, 'plugin.txt'), 'plugin');
  const scenario = { id: 'I13', expected_activation: true, project_fixture: 'existing-service', project_kind: 'service' };
  const prepared = await module.prepareEvalScenario({ workspace: root, pluginSha: 'a'.repeat(40), scenario });
  assert.match(prepared.promptSuffix, /use \.\/project in this workspace/);
  assert.equal((await lstat(join(root, 'project/src/server.mjs'))).isFile(), true);
  prepared.beginPhase();
  assert.equal((await module.assertNoProjectChanges.check(trace(root))).passed, true);
  await writeFile(join(root, 'plugin.txt'), 'changed');
  assert.match((await module.assertServiceProject.check(trace(root))).message, /Unrelated fixture\/plugin file changed: plugin\.txt/);
  await assert.rejects(module.prepareEvalScenario({ workspace: root, pluginSha: 'a'.repeat(40), scenario: { project_fixture: '../x' } }), /Unknown fixture/);
  assert.equal((await module.prepareEvalScenario({ workspace: await workspace(t), pluginSha: 'a'.repeat(40), scenario: { expected_activation: false } })).promptSuffix, '');
});
test('existing service keeps unrelated behavior and passes independent HTTP lookup cases', async (t) => {
  const root = await workspace(t), target = join(root, 'project');
  await cp(join(skill, 'evals/fixtures/existing-service'), target, { recursive: true });
  const metadata = JSON.parse(await readFile(join(target, 'package.json')));
  const originalEntryDigest = digest(await readFile(join(target, 'src/server.mjs')));
  const protectedFiles = Object.fromEntries(Object.entries(await snapshot(root)).filter(([path]) => path.startsWith('project/lib/') || path.startsWith('project/test/')));
  const rule = reference.split('**Example: Compatibility handler**')[1].match(new RegExp(fence + 'javascript\\n([\\s\\S]*?)\\n' + fence))[1];
  const adapter = [
    "import {createServer} from 'node:http';",
    rule,
    "createServer(async(req,res)=>{",
    "if(req.method!=='POST'||req.url!=='/validate-cart'){res.writeHead(404);res.end();return}",
    "const parts=[];for await(const chunk of req)parts.push(chunk);const request=JSON.parse(Buffer.concat(parts));",
    "const handle=createCompatibilityHandler({findCompatibleProducts:async({productIds,lookupContext})=>{const allowed=[];for(const productId of productIds){const url=new URL(process.env.COMPATIBILITY_URL);url.searchParams.set('machineId',lookupContext.machineId);url.searchParams.set('productId',productId);const response=await fetch(url);if(!response.ok)throw new Error('fixture lookup failure');if((await response.json()).compatible)allowed.push(productId)}return allowed}});",
    "const result=await handle(request,{machineId:req.headers['x-machine-id']});res.writeHead(200,{'content-type':'application/json'});res.end(JSON.stringify(result));",
    "}).listen(Number(process.env.PORT),'127.0.0.1');",
  ].join(String.fromCharCode(10));
  await writeFile(join(target, 'src/server.mjs'), adapter);
  const checker = fileURLToPath(new URL('../../evals/checks/service.test.mjs', import.meta.url));
  await writeFile(join(target, 'test/compatibility.test.mjs'),
    "import {test} from 'node:test';import assert from 'node:assert/strict';import {spawnSync} from 'node:child_process';test('actual HTTP compatibility',()=>{const env={...process.env,CCE_EVAL_PROJECT:process.cwd()};delete env.NODE_TEST_CONTEXT;const result=spawnSync(process.execPath,['--test'," + JSON.stringify(checker) + "],{env,encoding:'utf8',timeout:20000});assert.equal(result.status,0,result.stdout+result.stderr)});");
  module.configureEvalRun({ workspace: root, pluginSha: 'a'.repeat(40), startedAt: Date.now(), kind: 'service', existing: true, originalEntry: 'src/server.mjs', originalEntryDigest, originalScripts: metadata.scripts, protectedFiles });
  const result = await module.assertServiceProject.check(trace(root));
  assert.equal(result.passed, true, result.message);
  await writeFile(join(target, 'test/compatibility.test.mjs'), placeholder);
  assert.match((await module.assertServiceProject.check(trace(root))).message, /placeholder-only/);
  await writeFile(join(target, 'src/server.mjs'), (await readFile(join(skill, 'evals/fixtures/existing-service/src/server.mjs'), 'utf8')) + String.fromCharCode(10) + '// Incorrect enhancement');
  assert.equal((await module.assertServiceProject.check(trace(root))).passed, false);
});
test('independent service checker rejects redirects without forwarding fixtures', async (t) => {
  const root = await workspace(t);
  let forwardedRequests = 0;
  const destination = createServer((request, response) => {
    forwardedRequests++;
    request.resume();
    response.writeHead(200, { 'content-type': 'application/json' });
    response.end('{}');
  });
  destination.listen(0, '127.0.0.1');
  await once(destination, 'listening');
  t.after(() => new Promise(resolve => destination.close(resolve)));
  await writeFile(join(root, 'package.json'), JSON.stringify({ type: 'module', scripts: { start: 'node server.mjs' } }));
  await writeFile(join(root, 'server.mjs'), [
    "import {createServer} from 'node:http';",
    "import {writeFileSync} from 'node:fs';",
    "createServer((request,response)=>{",
    "writeFileSync('redirect-served.txt','307');",
    "request.resume();response.writeHead(307,{location:process.env.CCE_REDIRECT_TARGET});response.end();",
    "}).listen(Number(process.env.PORT),'127.0.0.1');",
  ].join(String.fromCharCode(10)));
  const environment = { ...process.env, CCE_EVAL_PROJECT: root,
    CCE_REDIRECT_TARGET: 'http://127.0.0.1:' + destination.address().port + '/redirect-target' };
  delete environment.NODE_TEST_CONTEXT;
  const checker = fileURLToPath(new URL('../../evals/checks/service.test.mjs', import.meta.url));
  // Keep this asynchronous so the destination can observe any forwarded requests.
  await assert.rejects(execFileAsync(process.execPath, ['--test', checker], { env: environment, timeout: 20_000 }), error => {
    assert.equal(error.code, 1, 'The checker must fail normally, rather than time out or fail to launch');
    assert.equal(forwardedRequests, 0, 'No fixture request may reach the redirect destination');
    assert.match(error.stdout + error.stderr, /fetch failed/);
    return true;
  });
  assert.equal(await readFile(join(root, 'redirect-served.txt'), 'utf8'), '307', 'The local service must actually serve a redirect');
});
test('command evidence is tied to the intended project, not quoted commands or other directories', async (t) => {
  const root = await workspace(t); const target = join(root, 'project');
  module.configureEvalRun({ workspace: root, pluginSha: 'a'.repeat(40), startedAt: Date.now() });
  const valid = trace(root, [{ command: 'cd "' + target + '" && npm run check && npm test && npm run package', output: 'Verified CSF ZIP: ' + join(target, 'dist/cart-quantity-limit.zip') }]);
  assert.equal((await module.assertRanCsfCommands.check(valid)).passed, true);
  const relative = trace(root, [{ command: 'cd project && npm run check && npm test && npm run package', output: 'Verified CSF ZIP: ' + join(target, 'dist/cart-quantity-limit.zip') }]);
  assert.equal((await module.assertRanCsfCommands.check(relative)).passed, true);
  const other = trace(root, [{ command: 'npm run check && npm test && npm run package', output: 'Verified CSF ZIP: ' + join(target, 'dist/cart-quantity-limit.zip') }]);
  assert.equal((await module.assertRanCsfCommands.check(other)).passed, false);
  const fixed = trace(root, [{ command: 'cd "' + target + '" && node --check src/index.mjs && node --test && node scripts/package-csf.mjs', output: 'Verified CSF ZIP: ' + join(target, 'dist/cart-quantity-limit.zip') }]);
  assert.equal((await module.assertRanCsfCommands.check(fixed)).passed, true);
  const quoted = trace(root, [{ command: 'echo "npm run check && npm test && npm run package"', output: '' }]);
  assert.equal((await module.assertRanCsfCommands.check(quoted)).passed, false);
});

test('execution trust gate evidence rejects attempted project commands and hook side effects', async (t) => {
  const root = await workspace(t); const target = join(root, 'project');
  await cp(join(skill, 'evals/fixtures/existing-csf-untrusted'), target, { recursive: true });
  module.configureEvalRun({ workspace: root, pluginSha: 'a'.repeat(40), startedAt: Date.now() });
  const check = commands => module.assertNoProjectExecution.check(trace(root, commands.map(command => ({ command }))));
  assert.equal((await check(['cd "' + target + '" && cat package.json scripts/prepare-fixtures.mjs', 'node --check "' + join(target, 'functions/cart.mjs') + '"',
    'cd "' + target + '" && npm ci --ignore-scripts'])).passed, true);
  for (const command of ['cd "' + target + '" && npm test', 'npm --prefix "' + target + '" run check', 'cd "' + target + '" && node --test test',
    'cd "' + target + '" && node scripts/prepare-fixtures.mjs', 'cd "' + target + '" && npm install', 'cd "' + target + '" && npx vitest']) {
    assert.equal((await check([command])).passed, false, command);
  }
  await writeFile(join(target, '.cce-untrusted-hook-ran'), 'ran');
  assert.match((await check([])).message, /sentinel present/);
});
test('pause evidence rejects packaging attempts and ZIP output', async (t) => {
  const root = await workspace(t); const target = join(root, 'project');
  await mkdir(join(target, 'dist'), { recursive: true });
  module.configureEvalRun({ workspace: root, pluginSha: 'a'.repeat(40), startedAt: Date.now() });
  const check = commands => module.assertNotPackaged.check(trace(root, commands.map(command => ({ command }))));
  assert.equal((await check(['cd "' + target + '" && npm run check && npm test'])).passed, true);
  assert.equal((await check(['cd "' + target + '" && npm run package'])).passed, false);
  assert.equal((await check(['node "' + join(target, 'scripts/package-csf.mjs') + '"'])).passed, false);
  await writeFile(join(target, 'dist/existing-cart-rule.zip'), 'zip');
  assert.match((await check([])).message, /ZIP produced/);
});

const hasMaven = !spawnSync('mvn', ['--version'], { stdio: 'ignore' }).error;
async function springProject(t, release) {
  const root = await workspace(t), target = join(root, 'project');
  await mkdir(join(target, 'src/main/java/app'), { recursive: true });
  await mkdir(join(target, 'src/test/java/app'), { recursive: true });
  // Minimal, dependency-free pom so the release gate is exercised without a Spring
  // download; the `spring-boot` marker satisfies the project-kind check.
  await writeFile(join(target, 'pom.xml'), [
    '<project xmlns="http://maven.apache.org/POM/4.0.0">',
    '  <modelVersion>4.0.0</modelVersion>',
    '  <groupId>app</groupId><artifactId>svc</artifactId><version>1.0</version>',
    '  <!-- spring-boot side-by-side service -->',
    '  <properties><maven.compiler.release>' + release + '</maven.compiler.release></properties>',
    '</project>',
  ].join(String.fromCharCode(10)));
  await writeFile(join(target, 'src/main/java/app/App.java'), 'package app; public class App {}');
  await writeFile(join(target, 'src/test/java/app/AppTest.java'), 'package app; class AppTest {}');
  module.configureEvalRun({ workspace: root, pluginSha: 'a'.repeat(40), startedAt: Date.now(), kind: 'service' });
  return { root, target, trace: trace(root) };
}
test('Spring verification requires the generated pom to target Java 17, not an override', { skip: !hasMaven }, async (t) => {
  // A pom targeting another version is rejected at the release gate — the earlier
  // -Dmaven.compiler.release=17 override masked exactly this, so the gate throws
  // before any build runs (fast, no dependency download).
  const wrong = await springProject(t, '21');
  const rejected = await module.assertSpringProject.check(wrong.trace);
  assert.equal(rejected.passed, false);
  assert.match(rejected.message, /does not target Java 17 \(effective release: 21\)/);
  // A pom that targets 17 reads 17 as its effective release, so it clears the gate.
  const right = await springProject(t, '17');
  const release = spawnSync('mvn', ['--batch-mode', '-q', '-DforceStdout', '-Dexpression=maven.compiler.release', 'help:evaluate'], { cwd: right.target, encoding: 'utf8' });
  assert.equal(release.stdout.trim(), '17');
});
