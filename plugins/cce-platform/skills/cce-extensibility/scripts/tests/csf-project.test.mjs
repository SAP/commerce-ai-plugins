// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict';
import { cp, lstat, mkdir, mkdtemp, readFile, readdir, realpath, rm, symlink, writeFile } from 'node:fs/promises';
import { spawn, spawnSync } from 'node:child_process';
import { setTimeout as delay } from 'node:timers/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { readZip, writeZip } from './helpers.mjs';
import { loadCoreYaml as load } from '../generate-file-index.mjs';
import { scaffoldCsf } from '../scaffold-csf.mjs';

const skill = fileURLToPath(new URL('../../', import.meta.url));
const template = join(skill, 'assets/csf-project');
const scaffold = join(skill, 'scripts/scaffold-csf.mjs');
const simpleHandler = 'export const handler = (request, configuration) => ({ operations: [], marker: configuration.marker });';
const simpleTest = `import assert from 'node:assert/strict';
import { test } from 'node:test';
import { handler } from '../src/index.mjs';
test('executes the configured runtime entry', () => {
  assert.deepEqual(handler({}, { marker: 'fixture' }), { operations: [], marker: 'fixture' });
});
`;

async function workspace(t) {
  const root = await mkdtemp(join(tmpdir(), 'cce-csf-tooling-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  return root;
}
async function project(t, name = 'fixture-function') {
  const root = await workspace(t);
  return scaffoldCsf({ name, destination: join(root, name + ' with spaces') });
}
async function implement(target, source = simpleHandler, tests = simpleTest) {
  await writeFile(join(target, 'src/index.mjs'), source);
  await writeFile(join(target, 'test/index.test.mjs'), tests);
}
// Generated projects have no npm scripts: every command is a fixed node invocation.
function node(target, args, extraEnvironment = {}) {
  const environment = { ...process.env };
  delete environment.NODE_TEST_CONTEXT;
  const result = spawnSync(process.execPath, args, { cwd: target, env: { ...environment, ...extraEnvironment }, encoding: 'utf8', timeout: 60_000 });
  assert.ifError(result.error);
  return { ...result, output: result.stdout + result.stderr };
}
const pack = (target, extraEnvironment) => node(target, ['scripts/package-csf.mjs'], extraEnvironment);
async function configure(target, change) {
  const path = join(target, 'cce-csf.json');
  await writeFile(path, JSON.stringify(change(JSON.parse(await readFile(path, 'utf8')))));
}
async function files(root, prefix = '') {
  const result = [];
  for (const item of await readdir(join(root, prefix), { withFileTypes: true })) {
    const path = join(prefix, item.name);
    if (item.isDirectory()) result.push(...await files(root, path));
    else result.push(path);
  }
  return result.sort();
}
async function archive(target) {
  const config = JSON.parse(await readFile(join(target, 'cce-csf.json'), 'utf8'));
  return readFile(join(target, 'dist', config.name + '.zip'));
}

test('scaffold creates a dependency-free project without npm manifests at a path with spaces', async (t) => {
  const target = await project(t, 'cart-quantity-limit');
  assert.deepEqual(await files(target), ['.gitignore', 'README.md', 'cce-csf.json', 'scripts/package-csf.mjs', 'src/index.mjs', 'test/index.test.mjs'].map((path) => join(...path.split('/'))));
  assert.deepEqual(JSON.parse(await readFile(join(target, 'cce-csf.json'), 'utf8')), { name: 'cart-quantity-limit', entry: 'src/index.mjs' });
  assert.equal(node(target, ['--check', 'src/index.mjs']).status, 0);
  assert.notEqual(node(target, ['--test']).status, 0, 'Untouched scaffold must not pass business tests');
  const result = pack(target);
  assert.notEqual(result.status, 0);
  await assert.rejects(archive(target), { code: 'ENOENT' });
});

test('the packager imports only Node.js built-ins', async () => {
  const source = await readFile(join(template, 'scripts/package-csf.mjs'), 'utf8');
  const specifiers = [...source.matchAll(/^import .* from '([^']+)';$/gm)].map((match) => match[1]);
  assert(specifiers.length > 0);
  for (const specifier of specifiers) assert.match(specifier, /^node:/);
  assert.doesNotMatch(source, /\brequire\(/);
});

test('scaffold sets only the configured name and rejects an invalid template configuration', async t => {
  const root = await workspace(t);
  const templateConfig = await readFile(join(template, 'cce-csf.json'), 'utf8');
  const target = await scaffoldCsf({ name: 'package-fixture', destination: join(root, 'project with spaces') });
  assert.deepEqual(JSON.parse(await readFile(join(target, 'cce-csf.json'), 'utf8')), { ...JSON.parse(templateConfig), name: 'package-fixture' });
  assert.equal(await readFile(join(template, 'cce-csf.json'), 'utf8'), templateConfig);
  const broken = join(root, 'broken-template');
  await cp(template, broken, { recursive: true });
  await writeFile(join(broken, 'cce-csf.json'), '{');
  await assert.rejects(scaffoldCsf({ name: 'package-fixture', destination: join(root, 'broken'), templateRoot: broken }), SyntaxError);
  await assert.rejects(lstat(join(root, 'broken')), { code: 'ENOENT' });
  await rm(join(broken, 'cce-csf.json'));
  await assert.rejects(scaffoldCsf({ name: 'package-fixture', destination: join(root, 'broken'), templateRoot: broken }), /missing cce-csf.json/);
});

test('scaffold rejects invalid names before creating output', async (t) => {
  const root = await workspace(t);
  for (const name of ['', 'ab', '../escape', 'Upper', 'a/b', '-name', 'name-', 'two--hyphens', 'con', 'lpt1', 'a'.repeat(51)]) {
    await assert.rejects(scaffoldCsf({ name, destination: join(root, 'output') }));
    await assert.rejects(lstat(join(root, 'output')), { code: 'ENOENT' });
  }
});

test('scaffold refuses existing directories, files, and dangling symlinks without modifying them', async (t) => {
  const root = await workspace(t);
  const directory = join(root, 'directory');
  const file = join(root, 'file');
  const link = join(root, 'link');
  await mkdir(directory);
  await writeFile(join(directory, 'keep.txt'), 'preserve');
  await writeFile(file, 'preserve');
  await symlink(join(root, 'missing'), link);
  for (const destination of [directory, file, link]) {
    await assert.rejects(scaffoldCsf({ name: 'fixture-function', destination }), /already exists/);
  }
  assert.equal(await readFile(file, 'utf8'), 'preserve');
  assert.equal(await readFile(join(directory, 'keep.txt'), 'utf8'), 'preserve');
  assert((await lstat(link)).isSymbolicLink());
});

test('missing parent and incomplete template fail before creating a project', async (t) => {
  const root = await workspace(t);
  await assert.rejects(scaffoldCsf({ name: 'fixture', destination: join(root, 'missing', 'project') }), { code: 'ENOENT' });
  const broken = join(root, 'template');
  await mkdir(broken);
  await assert.rejects(scaffoldCsf({ name: 'fixture', destination: join(root, 'project'), templateRoot: broken }), /Incomplete/);
  await assert.rejects(lstat(join(root, 'project')), { code: 'ENOENT' });
});

test('installed scaffold resolves templates relative to itself, independently of the current directory', async (t) => {
  const root = await workspace(t);
  const installed = join(root, 'installed skill');
  await mkdir(join(installed, 'scripts'), { recursive: true });
  await mkdir(join(installed, 'assets'), { recursive: true });
  await cp(scaffold, join(installed, 'scripts/scaffold-csf.mjs'));
  await cp(template, join(installed, 'assets/csf-project'), { recursive: true });
  const target = join(root, 'new project');
  const result = spawnSync(process.execPath, [join(installed, 'scripts/scaffold-csf.mjs'), '--name', 'fixture', '--destination', target],
    { cwd: tmpdir(), encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /unfinished CSF project/);
  assert((await lstat(join(target, 'scripts/package-csf.mjs'))).isFile());
  for (const args of [[], ['--unknown'], ['--name'], ['--name', 'fixture', '--name', 'other']]) {
    assert.notEqual(spawnSync(process.execPath, [scaffold, ...args], { cwd: root }).status, 0);
  }
});

test('packaging creates only root index.mjs, excludes developer files, and verifies extracted execution', async (t) => {
  const target = await project(t);
  await implement(target);
  await writeFile(join(target, 'local-configuration.json'), '{"fixture":true}');
  const result = pack(target);
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /Verifying project tests with the extracted ZIP handler/);
  const zip = readZip(await archive(target));
  assert.deepEqual(Object.keys(zip), ['index.mjs']);
  assert.equal(Buffer.from(zip['index.mjs']).toString('utf8'), simpleHandler);
  assert.deepEqual(await files(join(target, 'dist')), ['fixture-function.zip']);
});

test('repeated packaging is deterministic and always uses current source', async (t) => {
  const target = await project(t);
  await implement(target);
  assert.equal(pack(target).status, 0);
  const initial = await archive(target);
  assert.equal(pack(target).status, 0);
  assert.deepEqual(await archive(target), initial);
  const updated = simpleHandler + '\n// Current fixture revision\n';
  await writeFile(join(target, 'src/index.mjs'), updated);
  assert.equal(pack(target).status, 0);
  const current = await archive(target);
  assert.notDeepEqual(current, initial);
  assert.equal(readZip(current)['index.mjs'].toString('utf8'), updated);
});

test('failed functional tests block packaging, including when a parent test-runner flag is inherited', async (t) => {
  const target = await project(t);
  await implement(target);
  assert.equal(pack(target).status, 0);
  await writeFile(join(target, 'test/index.test.mjs'), "import {test} from 'node:test'; test('rule failure',()=>{throw new Error('fixture failure')});");
  const result = pack(target, { NODE_TEST_CONTEXT: 'child-v8' });
  assert.notEqual(result.status, 0);
  assert.match(result.output, /Project test failed/);
  await assert.rejects(archive(target), { code: 'ENOENT' });
});

test('syntax errors and missing test files cannot produce a ZIP', async (t) => {
  const target = await project(t);
  await implement(target, 'export const handler = (a, b) => {');
  let result = pack(target);
  assert.notEqual(result.status, 0);
  assert.match(result.output, /Project check failed/);
  await implement(target);
  await rm(join(target, 'test'), { recursive: true });
  result = pack(target);
  assert.notEqual(result.status, 0);
  assert.match(result.output, /Add functional tests/);
  await assert.rejects(archive(target), { code: 'ENOENT' });
});

test('project commands receive an allow-listed environment without caller secrets', async (t) => {
  const target = await project(t);
  await implement(target, `if (process.env.CCE_FIXTURE_SECRET) throw new Error('Leaked to module');
${simpleHandler}`);
  await writeFile(join(target, 'test/environment.test.mjs'), `import { test } from 'node:test';
test('no caller secrets', () => {
  const leaked = ['NPM_TOKEN', 'AWS_SECRET_ACCESS_KEY', 'GITHUB_TOKEN', 'CCE_FIXTURE_SECRET'].filter((key) => key in process.env);
  if (leaked.length) throw new Error('Leaked: ' + leaked.join(','));
  if (!process.env.PATH && !process.env.Path) throw new Error('PATH missing');
});
`);
  const result = pack(target, { NPM_TOKEN: 'fixture', AWS_SECRET_ACCESS_KEY: 'fixture',
    GITHUB_TOKEN: 'fixture', CCE_FIXTURE_SECRET: 'fixture' });
  assert.equal(result.status, 0, result.output);
  assert.doesNotMatch(result.output, /Leaked/);
});

test('a stop signal terminates the running project command, removes temporary workspaces and writes no ZIP',
  { skip: process.platform === 'win32' && 'POSIX signal delivery' }, async (t) => {
    const target = await project(t);
    await implement(target);
    const marker = join(dirname(target), 'started.json');
    // The slow test only blocks inside the extracted-handler verification copy,
    // so cancellation is exercised while a temporary workspace exists.
    await writeFile(join(target, 'test/slow.test.mjs'), `import { writeFileSync } from 'node:fs';
if (process.cwd() !== ${JSON.stringify(await realpath(target))}) {
  writeFileSync(${JSON.stringify(marker)}, JSON.stringify({ pid: process.pid, cwd: process.cwd() }));
  setInterval(() => {}, 1000);
}
`);
    const environment = { ...process.env };
    delete environment.NODE_TEST_CONTEXT;
    const packager = spawn(process.execPath, ['scripts/package-csf.mjs'], { cwd: target, env: environment });
    let output = '';
    packager.stdout.on('data', (chunk) => { output += chunk; });
    packager.stderr.on('data', (chunk) => { output += chunk; });
    const exited = new Promise((resolve) => packager.once('exit', (code) => resolve(code)));
    let started;
    for (let attempt = 0; attempt < 600 && !started; attempt++) {
      try { started = JSON.parse(await readFile(marker, 'utf8')); } catch { await delay(100); }
    }
    assert(started, 'slow verification test did not start: ' + output);
    packager.kill('SIGTERM');
    assert.equal(await exited, 143, output);
    assert.match(output, /Packaging cancelled; no ZIP produced/);
    let alive = true;
    for (let attempt = 0; attempt < 50 && alive; attempt++) {
      try { process.kill(started.pid, 0); await delay(100); } catch { alive = false; }
    }
    assert.equal(alive, false, 'project command survived cancellation');
    await assert.rejects(lstat(dirname(started.cwd)), { code: 'ENOENT' });
    await assert.rejects(archive(target), { code: 'ENOENT' });
    assert.deepEqual(await files(join(target, 'dist')), []);
  });

test('verification failures against the extracted handler block ZIP output', async (t) => {
  const target = await project(t);
  await implement(target, simpleHandler, simpleTest + "test('extracted verification failure', () => { if (process.cwd().endsWith('project')) assert.fail('fixture extraction failure'); });");
  const result = pack(target);
  assert.notEqual(result.status, 0);
  assert.match(result.output, /fixture extraction failure/);
  await assert.rejects(archive(target), { code: 'ENOENT' });
});

test('failed checks or invalid entries remove the previous ZIP before a failed rebuild', async (t) => {
  const target = await project(t);
  await implement(target);
  assert.equal(pack(target).status, 0);
  const previous = await archive(target);
  const cases = [
    async () => configure(target, (config) => ({ ...config, entry: '../outside.mjs' })),
    async () => configure(target, (config) => ({ ...config, entry: 'src/missing.mjs' })),
    async () => writeFile(join(target, 'src/index.mjs'), 'export const handler = (a, b) => {'),
    async () => writeFile(join(target, 'src/index.mjs'), 'import fs from "node:fs"; ' + simpleHandler),
  ];
  for (const change of cases) {
    await implement(target);
    await configure(target, (config) => ({ ...config, entry: 'src/index.mjs' }));
    await writeFile(join(target, 'dist/fixture-function.zip'), previous);
    await change();
    const result = pack(target);
    assert.notEqual(result.status, 0, result.output);
    await assert.rejects(archive(target), { code: 'ENOENT' });
  }
  await configure(target, (config) => ({ ...config, scripts: {} }));
  assert.match(pack(target).output, /only "name" and "entry"/);
});

test('packaging checks real module syntax, named handler signature, and all runtime import forms', async (t) => {
  const target = await project(t);
  const { verifyRuntimeModule } = await import(pathToFileURL(join(target, 'scripts/package-csf.mjs')));
  const entry = join(await realpath(target), 'src/index.mjs');
  await writeFile(join(target, 'src/other.mjs'), simpleHandler);
  for (const source of [
    'export const handler = (a, b) => {',
    'export default (a, b) => ({});',
    'export const handler = () => ({});',
    'export const handler = (a, b, c) => ({});',
    'export function* handler(a,b) {}',
    'export async function* handler(a,b) {}',
    'import fs from "node:fs"; export const handler = (a,b) => ({});',
    'await import("node:fs"); export const handler = (a,b) => ({});',
    'export { handler } from "./other.mjs";',
    'export * from "./other.mjs";',
    'process.exit(0); export const handler = (a,b) => ({});',
  ]) {
    await writeFile(entry, source);
    await assert.rejects(verifyRuntimeModule(target, entry), source);
  }
  for (const source of ['// import is just a comment\nexport const handler = async (request, configuration) => ({});',
    'function rule(request, configuration) {return {}}; export {rule as handler};',
    'export const handler = (request, functionConfiguration = {}) => ({});']) {
    await writeFile(entry, source);
    await verifyRuntimeModule(target, entry);
  }
});

test('dynamic imports reached by tests block packaging', async (t) => {
  const target = await project(t);
  await implement(target, 'export const handler = async (request, configuration) => (await import("node:fs"), {});',
    "import {test} from 'node:test'; import {handler} from '../src/index.mjs'; test('calls handler', async () => { await handler({}, {}); });");
  const result = pack(target);
  assert.notEqual(result.status, 0);
  assert.match(result.output, /must be self-contained without imports; it requests node:fs/);
  await assert.rejects(archive(target), { code: 'ENOENT' });
});

test('ZIP writer is deterministic and readable by an independent implementation; the reader is strict', async (t) => {
  const target = await project(t);
  const { createZip, readSingleEntryZip } = await import(pathToFileURL(join(target, 'scripts/package-csf.mjs')));
  const source = Buffer.from(simpleHandler);
  const bytes = createZip('index.mjs', source);
  assert.deepEqual(createZip('index.mjs', source), bytes);
  assert.deepEqual(Object.keys(readZip(bytes)), ['index.mjs']);
  assert(readZip(bytes)['index.mjs'].equals(source));
  assert(readSingleEntryZip(bytes).content.equals(source));
  const tampered = Buffer.from(bytes); tampered.writeUInt32LE((tampered.readUInt32LE(14) ^ 1) >>> 0, 14);
  for (const invalid of [
    writeZip({ 'index.mjs': source, 'extra.mjs': source }),
    writeZip({ 'index.mjs': source }, { stored: true }),
    Buffer.concat([bytes, Buffer.from('x')]),
    tampered,
    bytes.subarray(0, 50),
  ]) assert.throws(() => readSingleEntryZip(invalid), /ZIP verification failed/);
});

test('oversized runtime source is rejected before compression or test execution', async (t) => {
  const target = await project(t);
  await implement(target, simpleHandler + '\n/*' + 'x'.repeat(2_000_000) + '*/');
  const result = pack(target);
  assert.notEqual(result.status, 0);
  assert.match(result.output, /2 MB function-size limit/);
  await assert.rejects(archive(target), { code: 'ENOENT' });
});

test('entry traversal, symlink entry, and symlink output cannot touch outside files', async (t) => {
  const target = await project(t);
  await implement(target);
  for (const entry of ['../outside.mjs', '/tmp/outside.mjs', 'src/../src/index.mjs', 'src/index.js']) {
    await configure(target, (config) => ({ ...config, entry }));
    assert.notEqual(pack(target).status, 0);
  }
  await configure(target, (config) => ({ ...config, entry: 'src/index.mjs' }));
  const outside = join(dirname(target), 'outside.mjs');
  await writeFile(outside, simpleHandler);
  await rm(join(target, 'src/index.mjs'));
  await symlink(outside, join(target, 'src/index.mjs'));
  assert.match(pack(target).output, /non-symlink/);
  assert.equal(await readFile(outside, 'utf8'), simpleHandler);
  await rm(join(target, 'src/index.mjs'));
  await writeFile(join(target, 'src/index.mjs'), simpleHandler);
  const externalDist = join(dirname(target), 'outside-dist');
  await mkdir(externalDist);
  await writeFile(join(externalDist, 'fixture-function.zip'), 'preserve');
  await rm(join(target, 'dist'), { recursive: true, force: true });
  await symlink(externalDist, join(target, 'dist'));
  assert.match(pack(target).output, /dist must be a regular/);
  assert.equal(await readFile(join(externalDist, 'fixture-function.zip'), 'utf8'), 'preserve');
});

test('existing projects can retain their entry layout and unrelated tests', async (t) => {
  const target = await project(t);
  await mkdir(join(target, 'functions'));
  await writeFile(join(target, 'functions/existing.mjs'), simpleHandler);
  await writeFile(join(target, 'test/index.test.mjs'), simpleTest.replace('../src/index.mjs', '../functions/existing.mjs'));
  await writeFile(join(target, 'test/unrelated.test.mjs'), "import {test} from 'node:test'; import assert from 'node:assert/strict'; test('unrelated behavior',()=>assert.equal(2+2,4));");
  await configure(target, (config) => ({ ...config, entry: 'functions/existing.mjs' }));
  const result = pack(target);
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /unrelated behavior/);
  assert.equal(await readFile(join(target, 'functions/existing.mjs'), 'utf8'), simpleHandler);
  assert((await lstat(join(target, 'test/unrelated.test.mjs'))).isFile());
  assert.equal(readZip(await archive(target))['index.mjs'].toString('utf8'), simpleHandler);
});

test('generated quantity project packages tested behavior at both lifecycle points', async (t) => {
  const target = await project(t, 'cart-quantity-limit');
  const reference = await readFile(join(skill, 'references/core-implementation-patterns.md'), 'utf8');
  const source = reference.split('**Example: Cart quantity handler**')[1].match(/```javascript\n([\s\S]*?)\n```/)[1];
  await mkdir(join(target, 'test/fixtures'));
  for (const [phase, file] of [['creation', 'spi-cart-cartCreation-beforeCartCreation-api-v1/spi-cart-cartCreation-beforeCartCreation-api-v1.yaml'], ['existing', 'spi-cart-cartOperations-beforePerformCartOperations-api-v1/spi-cart-cartOperations-beforePerformCartOperations-api-v1.yaml']]) {
    const spec = load(await readFile(join(skill, 'assets/core', file), 'utf8'));
    const operation = Object.values(spec.paths).flatMap(Object.values).find((item) => item?.requestBody);
    const fixture = Object.values(operation.requestBody.content['application/json'].examples)[0].value;
    fixture.apiContext.operations = [{ operationId: 'addToCart', data: { productId: 'SKU-A', quantity: 3 } }];
    if (phase === 'existing') {
      fixture.data.cart.entries = [{ ...fixture.data.cart.entries[0], productId: 'SKU-A', quantity: 2 }];
    }
    await writeFile(join(target, 'test/fixtures', phase + '.json'), JSON.stringify(fixture));
  }
  const tests = `import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {test} from 'node:test';
import {handler} from '../src/index.mjs';
for (const phase of ['creation','existing']) {
  const fixture=JSON.parse(readFileSync(new URL('./fixtures/'+phase+'.json',import.meta.url)));
  test(phase+': allows resulting quantity at limit',()=>assert.deepEqual(handler(fixture,{'SKU-A':'5'}),{}));
  test(phase+': blocks excess quantity',()=> {
    const request=structuredClone(fixture); request.apiContext.operations[0].data.quantity=6;
    assert.equal(handler(request,{'SKU-A':'5'}).error.code,'quantity_limit_exceeded');
  });
  test(phase+': rejects invalid configured limit',()=>assert.equal(handler(fixture,{'SKU-A':'abc'}).error.code,'invalid_configuration'));
}
`;
  await implement(target, source, tests);
  const result = pack(target);
  assert.equal(result.status, 0, result.output);
  assert.match(result.output, /creation: allows/);
  assert.match(result.output, /existing: allows/);
  assert.equal(readZip(await archive(target))['index.mjs'].toString('utf8'), source);
});
