// SPDX-License-Identifier: Apache-2.0
// Dependency-free CSF packager: uses only Node.js built-ins (Node.js 22 or later).
import { cp, lstat, mkdir, mkdtemp, readdir, readFile, realpath, rename, rm, symlink, writeFile } from 'node:fs/promises';
import { spawn, spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';
import { isAbsolute, join, relative, sep } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import zlib from 'node:zlib';

const SIZE_LIMIT = 2_000_000;
const COMMAND_TIMEOUT = 120_000;

function validateName(name) {
  if (typeof name !== 'string' || !/^[a-z][a-z0-9-]{2,49}$/.test(name) ||
      name.endsWith('-') || name.includes('--') || /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i.test(name)) {
    throw new Error('cce-csf.json name must be a portable lowercase function name (3–50 characters, single hyphens, no reserved device names).');
  }
}

async function readConfig(root) {
  let config;
  try { config = JSON.parse(await readFile(join(root, 'cce-csf.json'), 'utf8')); }
  catch (error) { throw new Error('Provide cce-csf.json with the function name and entry: ' + error.message); }
  if (!config || typeof config !== 'object' || Array.isArray(config) ||
      Object.keys(config).some((key) => !['name', 'entry'].includes(key))) {
    throw new Error('cce-csf.json must contain only "name" and "entry".');
  }
  validateName(config.name);
  return config;
}

async function regularEntry(root, configured) {
  if (typeof configured !== 'string' || isAbsolute(configured) || configured.includes('\\') ||
      configured.split('/').some((part) => !part || part === '.' || part === '..') || !configured.endsWith('.mjs')) {
    throw new Error('cce-csf.json entry must be a project-relative .mjs path without traversal.');
  }
  const parts = configured.split('/');
  let current = root;
  for (let i = 0; i < parts.length; i++) {
    current = join(current, parts[i]);
    const info = await lstat(current);
    if (info.isSymbolicLink() || (i === parts.length - 1 ? !info.isFile() : !info.isDirectory())) {
      throw new Error('CSF entry and its parent directories must be regular, non-symlink paths.');
    }
  }
  return current;
}

// Deterministic single-entry ZIP: one deflated file, fixed 1980-01-01 timestamp.
const DOS_DATE_1980 = (1 << 5) | 1;
const UTF8_NAMES = 0x0800;

export function createZip(name, source) {
  if (typeof zlib.crc32 !== 'function') throw new Error('Packaging requires Node.js 22 or later (zlib.crc32).');
  const fileName = Buffer.from(name, 'utf8');
  const data = zlib.deflateRawSync(source, { level: 9 });
  const crc = zlib.crc32(source);
  const local = Buffer.alloc(30);
  local.writeUInt32LE(0x04034b50, 0);
  local.writeUInt16LE(20, 4);
  local.writeUInt16LE(UTF8_NAMES, 6);
  local.writeUInt16LE(8, 8);
  local.writeUInt16LE(DOS_DATE_1980, 12);
  local.writeUInt32LE(crc, 14);
  local.writeUInt32LE(data.length, 18);
  local.writeUInt32LE(source.length, 22);
  local.writeUInt16LE(fileName.length, 26);
  const central = Buffer.alloc(46);
  central.writeUInt32LE(0x02014b50, 0);
  central.writeUInt16LE(20, 4);
  central.writeUInt16LE(20, 6);
  central.writeUInt16LE(UTF8_NAMES, 8);
  central.writeUInt16LE(8, 10);
  central.writeUInt16LE(DOS_DATE_1980, 14);
  central.writeUInt32LE(crc, 16);
  central.writeUInt32LE(data.length, 20);
  central.writeUInt32LE(source.length, 24);
  central.writeUInt16LE(fileName.length, 28);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(1, 8);
  end.writeUInt16LE(1, 10);
  end.writeUInt32LE(central.length + fileName.length, 12);
  end.writeUInt32LE(local.length + fileName.length + data.length, 16);
  return Buffer.concat([local, fileName, data, central, fileName, end]);
}

// Strict reader for the layout createZip writes; anything else is rejected.
export function readSingleEntryZip(bytes) {
  const fail = (reason) => { throw new Error('ZIP verification failed: ' + reason + '.'); };
  if (bytes.length < 98) fail('archive is too small');
  const end = bytes.length - 22;
  if (bytes.readUInt32LE(end) !== 0x06054b50 || bytes.readUInt16LE(end + 20) !== 0) fail('unexpected end record');
  if (bytes.readUInt16LE(end + 4) || bytes.readUInt16LE(end + 6) ||
      bytes.readUInt16LE(end + 8) !== 1 || bytes.readUInt16LE(end + 10) !== 1) fail('exactly one entry is required');
  const centralSize = bytes.readUInt32LE(end + 12);
  const centralOffset = bytes.readUInt32LE(end + 16);
  if (centralOffset + centralSize !== end || bytes.readUInt32LE(centralOffset) !== 0x02014b50) fail('invalid central directory');
  const nameLength = bytes.readUInt16LE(centralOffset + 28);
  if (46 + nameLength !== centralSize || bytes.readUInt16LE(centralOffset + 30) || bytes.readUInt16LE(centralOffset + 32) ||
      bytes.readUInt32LE(centralOffset + 42) !== 0) fail('unexpected central entry layout');
  const flags = bytes.readUInt16LE(centralOffset + 8);
  const method = bytes.readUInt16LE(centralOffset + 10);
  const crc = bytes.readUInt32LE(centralOffset + 16);
  const compressed = bytes.readUInt32LE(centralOffset + 20);
  const size = bytes.readUInt32LE(centralOffset + 24);
  const nameBytes = bytes.subarray(centralOffset + 46, centralOffset + 46 + nameLength);
  if ((flags & ~UTF8_NAMES) || method !== 8) fail('unsupported flags or compression');
  if (bytes.readUInt32LE(0) !== 0x04034b50 || bytes.readUInt16LE(6) !== flags || bytes.readUInt16LE(8) !== method ||
      bytes.readUInt32LE(14) !== crc || bytes.readUInt32LE(18) !== compressed || bytes.readUInt32LE(22) !== size ||
      bytes.readUInt16LE(26) !== nameLength || bytes.readUInt16LE(28) !== 0 ||
      !bytes.subarray(30, 30 + nameLength).equals(nameBytes)) fail('local header differs from central directory');
  if (30 + nameLength + compressed !== centralOffset) fail('unexpected data bounds');
  if (size > SIZE_LIMIT) fail('entry exceeds the size limit');
  const content = zlib.inflateRawSync(bytes.subarray(30 + nameLength, centralOffset), { maxOutputLength: SIZE_LIMIT });
  if (content.length !== size || zlib.crc32(content) !== crc) fail('size or CRC mismatch');
  return { name: nameBytes.toString('utf8'), content };
}

// Project commands run with an allow-listed environment so credentials and other
// secrets in the caller's shell (tokens, cloud keys, registry auth) never reach code
// defined by the project. Matching is case-insensitive for Windows variables.
const CHILD_ENVIRONMENT = new Set(['PATH', 'HOME', 'USER', 'LOGNAME', 'SHELL', 'USERPROFILE', 'HOMEDRIVE',
  'HOMEPATH', 'TMPDIR', 'TEMP', 'TMP', 'SYSTEMROOT', 'SYSTEMDRIVE', 'WINDIR', 'COMSPEC', 'PATHEXT',
  'APPDATA', 'LOCALAPPDATA', 'PROGRAMDATA', 'PROGRAMFILES', 'LANG', 'LANGUAGE', 'TERM', 'TZ', 'CI',
  'NO_COLOR', 'FORCE_COLOR']);

export function childEnvironment(source = process.env) {
  const environment = {};
  for (const [key, value] of Object.entries(source)) {
    const upper = key.toUpperCase();
    // NODE_TEST_CONTEXT is deliberately absent: inheriting it from an enclosing
    // node:test runner makes nested node --test skip execution while returning success.
    if (CHILD_ENVIRONMENT.has(upper) || upper.startsWith('LC_')) environment[key] = value;
  }
  return environment;
}

export class PackagingCancelled extends Error {
  constructor() { super('Packaging cancelled; no ZIP produced.'); this.name = 'PackagingCancelled'; }
}

function throwIfCancelled(signal) {
  if (signal?.aborted) throw new PackagingCancelled();
}

function stopProcessTree(child) {
  if (child.exitCode !== null || child.signalCode !== null) return;
  if (process.platform === 'win32') {
    spawnSync('taskkill', ['/pid', String(child.pid), '/T', '/F'], { stdio: 'ignore' });
    return;
  }
  // The child leads its own process group, so the negative PID also stops the
  // test processes it started.
  try { process.kill(-child.pid, 'SIGTERM'); } catch { /* already gone */ }
  setTimeout(() => { try { process.kill(-child.pid, 'SIGKILL'); } catch { /* already gone */ } }, 2_000).unref();
}

function run(root, label, args, signal, { capture = false } = {}) {
  throwIfCancelled(signal);
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, { cwd: root, env: childEnvironment(),
      stdio: ['ignore', capture ? 'pipe' : 'inherit', 'inherit'], detached: process.platform !== 'win32' });
    let output = '';
    child.stdout?.setEncoding('utf8').on('data', (chunk) => { output += chunk; });
    let failure;
    const stop = (error) => { failure ??= error; stopProcessTree(child); };
    const timer = setTimeout(() => stop(new Error('Project ' + label + ' timed out after 120 seconds. No new ZIP was produced.')), COMMAND_TIMEOUT);
    const cancel = () => stop(new PackagingCancelled());
    signal?.addEventListener('abort', cancel, { once: true });
    const finish = (error) => {
      clearTimeout(timer);
      signal?.removeEventListener('abort', cancel);
      if (error) reject(error); else resolve(output);
    };
    child.once('error', (error) => finish(failure ?? new Error('Project ' + label + ' failed: ' + error.message + '. No new ZIP was produced.')));
    child.once('close', (code, exitSignal) => {
      if (failure) return finish(failure);
      if (code === 0) return finish();
      finish(new Error('Project ' + label + ' failed (' + (exitSignal ?? 'exit ' + code) + '). No new ZIP was produced.'));
    });
  });
}

// Loader hook passed with --import: any module requested by the CSF entry fails to
// resolve. node --test forwards --import to its test processes, so static imports,
// re-exports and dynamic imports executed by tests all fail.
function importGuard(entryUrl) {
  const hooks = 'export async function resolve(specifier, context, next) {' +
    ' if (context.parentURL === ' + JSON.stringify(entryUrl) + ')' +
    " throw new Error('The CSF runtime module must be self-contained without imports; it requests ' + specifier + '.');" +
    ' return next(specifier, context); }';
  const register = 'import { register } from "node:module"; register(' +
    JSON.stringify('data:text/javascript,' + encodeURIComponent(hooks)) + ');';
  return 'data:text/javascript,' + encodeURIComponent(register);
}

const HANDLER_CHECK = [
  'const handler = (await import(process.argv[1])).handler;',
  // Function.length stops at the first default value, so (request, configuration = {}) counts as 1.
  "if (typeof handler !== 'function' || handler.length < 1 || handler.length > 2 || Object.prototype.toString.call(handler).includes('Generator')) {",
  "  console.error('Export a named, non-generator handler(extensionPointRequest, functionConfiguration) function declaring the request and at most these two parameters.');",
  '  process.exit(3);',
  '}',
  'process.stdout.write(process.argv[2]);',
].join('\n');

// Syntax check plus an isolated import of the entry under the import guard. The
// module's top-level code runs in that child with the allow-listed environment.
export async function verifyRuntimeModule(root, entry, { signal } = {}) {
  const entryUrl = pathToFileURL(entry).href;
  await run(root, 'check', ['--check', entry], signal);
  const marker = 'cce-csf-handler-' + randomUUID();
  const output = await run(root, 'handler check', ['--import', importGuard(entryUrl), '--input-type=module', '-e', HANDLER_CHECK, '--', entryUrl, marker], signal, { capture: true });
  if (!output.endsWith(marker)) throw new Error('Project handler check did not complete. No new ZIP was produced.');
}

async function runProjectTests(root, entry, signal) {
  let tests = [];
  try { tests = (await readdir(join(root, 'test'), { recursive: true })).filter((path) => /[.]test[.][cm]?js$/.test(path)); }
  catch (error) { if (error.code !== 'ENOENT') throw error; }
  if (!tests.length) throw new Error('Add functional tests as test/**/*.test.mjs before packaging.');
  const files = tests.sort().map((path) => join('test', path));
  await run(root, 'test', ['--import', importGuard(pathToFileURL(entry).href), '--test', ...files], signal);
}

async function verifyExtractedHandler(root, entry, runtime, signal) {
  const workspace = await realpath(await mkdtemp(join(tmpdir(), 'cce-csf-verify-')));
  const copy = join(workspace, 'project');
  try {
    await cp(root, copy, { recursive: true, filter: async (source) => {
      const parts = relative(root, source).split(sep);
      if (parts.some((part) => ['node_modules', 'dist', '.git'].includes(part))) return false;
      if ((await lstat(source)).isSymbolicLink()) {
        throw new Error('Verification cannot copy project symlinks: ' + source);
      }
      return true;
    } });
    try {
      const dependencies = await realpath(join(root, 'node_modules'));
      await symlink(dependencies, join(copy, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
    } catch (error) { if (error.code !== 'ENOENT') throw error; }
    await writeFile(join(copy, entry), runtime);
    console.log('Verifying project tests with the extracted ZIP handler at ' + entry);
    await verifyRuntimeModule(copy, join(copy, entry), { signal });
    await runProjectTests(copy, join(copy, entry), signal);
  } finally { await rm(workspace, { recursive: true, force: true }); }
}

export async function packageCsf(projectRoot, { signal } = {}) {
  const root = await realpath(projectRoot);
  const config = await readConfig(root);
  const dist = join(root, 'dist');
  await mkdir(dist, { recursive: true });
  if (!(await lstat(dist)).isDirectory() || (await lstat(dist)).isSymbolicLink()) {
    throw new Error('dist must be a regular project directory, not a symlink.');
  }
  const output = join(dist, config.name + '.zip');
  try {
    if (!(await lstat(output)).isFile()) throw new Error('ZIP output must be a regular file: ' + output);
    // Remove stale generated output so a failed rebuild cannot be mistaken for success.
    await rm(output);
  } catch (error) { if (error.code !== 'ENOENT') throw error; }
  const path = await regularEntry(root, config.entry);
  const source = await readFile(path);
  if (source.length > SIZE_LIMIT) throw new Error('Runtime source exceeds the documented 2 MB function-size limit.');

  await verifyRuntimeModule(root, path, { signal });
  await runProjectTests(root, path, signal);
  if (!(await readFile(path)).equals(source)) throw new Error('Runtime source changed during checks; rerun packaging.');
  const bytes = createZip('index.mjs', source);
  if (bytes.length > SIZE_LIMIT) throw new Error('ZIP exceeds the documented 2 MB upload-size limit.');
  const extracted = readSingleEntryZip(bytes);
  if (extracted.name !== 'index.mjs' || !extracted.content.equals(source)) throw new Error('ZIP root/content verification failed.');
  await verifyExtractedHandler(root, config.entry, extracted.content, signal);
  if (!(await readFile(path)).equals(source)) throw new Error('Runtime source changed during verification; rerun packaging.');
  const staging = await mkdtemp(join(dist, '.csf-package-'));
  try {
    const candidate = join(staging, 'function.zip');
    await writeFile(candidate, bytes, { flag: 'wx' });
    if (!readSingleEntryZip(await readFile(candidate)).content.equals(source)) throw new Error('Written ZIP verification failed.');
    throwIfCancelled(signal);
    await rename(candidate, output);
    if (signal?.aborted) {
      await rm(output, { force: true });
      throw new PackagingCancelled();
    }
  } finally { await rm(staging, { recursive: true, force: true }); }
  console.log('Verified CSF ZIP: ' + output);
  console.log('Local tests passed for source and extracted handler. Review sandbox restrictions and test tenant wiring before activation.');
  return output;
}

if (process.argv[1] && import.meta.url === pathToFileURL(await realpath(process.argv[1])).href) {
  // A stop request terminates the running project command, removes temporary
  // workspaces and never leaves a new ZIP behind.
  const controller = new AbortController();
  const exitCodes = { SIGINT: 130, SIGTERM: 143 };
  for (const name of Object.keys(exitCodes)) {
    process.on(name, () => { process.exitCode = exitCodes[name]; controller.abort(); });
  }
  try {
    if (process.argv.length !== 2) throw new Error('Run node scripts/package-csf.mjs without arguments; configure cce-csf.json.');
    await packageCsf(fileURLToPath(new URL('../', import.meta.url)), { signal: controller.signal });
  } catch (error) {
    console.error(error.message);
    if (!(error instanceof PackagingCancelled)) process.exitCode = 1;
    else process.exitCode ||= 130;
  }
}
