// SPDX-License-Identifier: Apache-2.0
import { readdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseYaml } from './yaml.mjs';

const METHODS = new Set(['get', 'put', 'post', 'delete', 'options', 'head', 'patch', 'trace']);
const TICK = String.fromCharCode(96);
const inline = (value) => TICK + value + TICK;

function requiredText(value, label) {
  if (typeof value !== 'string' || !value.trim()) {
    throw new Error('Missing or invalid ' + label);
  }
  return value.trim();
}

function identifier(value, label) {
  const id = requiredText(value, label);
  if (/[\s|`]/.test(id)) throw new Error('Invalid ' + label + ': ' + id);
  return id;
}

function localReference(spec, ref) {
  if (typeof ref !== 'string' || !ref.startsWith('#/')) {
    throw new Error('Only local JSON-pointer references are supported: ' + ref);
  }
  const parts = decodeURIComponent(ref.slice(2)).split('/')
    .map((part) => part.replaceAll('~1', '/').replaceAll('~0', '~'));
  let target = spec;
  for (const part of parts) {
    if (!target || typeof target !== 'object' || !Object.hasOwn(target, part)) {
      throw new Error('Unresolved reference: ' + ref);
    }
    target = target[part];
  }
  return target;
}

function dereference(spec, node, seen = new Set()) {
  if (!node?.$ref) return node;
  if (seen.has(node.$ref)) throw new Error('Cyclic object reference: ' + node.$ref);
  seen.add(node.$ref);
  return dereference(spec, localReference(spec, node.$ref), seen);
}

// Follow request schema/example references, including composed and recursive schemas.
// IDs come from explicit extensionPointId values, never filenames or HTTP operationIds.
function declaredIds(spec, request) {
  const ids = new Set();
  const visited = new WeakSet();
  const add = (value) => ids.add(identifier(value, 'extensionPointId metadata'));
  function fieldValues(field, seen = new WeakSet()) {
    const schema = dereference(spec, field);
    if (!schema || typeof schema !== 'object') throw new Error('Invalid extensionPointId metadata');
    if (seen.has(schema)) return;
    seen.add(schema);
    for (const key of ['example', 'const', 'default']) {
      if (Object.hasOwn(schema, key)) add(schema[key]);
    }
    for (const key of ['enum', 'examples']) {
      if (Object.hasOwn(schema, key)) {
        if (!Array.isArray(schema[key])) throw new Error('Invalid extensionPointId ' + key);
        schema[key].forEach(add);
      }
    }
    for (const key of ['allOf', 'anyOf', 'oneOf']) {
      if (schema[key]) schema[key].forEach((part) => fieldValues(part, seen));
    }
  }
  function walk(node) {
    if (!node || typeof node !== 'object' || visited.has(node)) return;
    visited.add(node);
    if (node.$ref) walk(localReference(spec, node.$ref));
    if (Object.hasOwn(node, 'extensionPointId')) {
      const field = node.extensionPointId;
      if (typeof field === 'string') {
        add(field);
      } else {
        fieldValues(field);
      }
    }
    for (const value of Object.values(node)) walk(value);
  }
  walk(request);
  return ids;
}

// Escaped double-quoted continuations with deficient indentation (present in
// the bundled Core specs) are reported as warnings; other YAML errors are fatal.
export function loadCoreYaml(text, options = {}) {
  return parseYaml(text, options);
}

export function readMetadata(text, file) {
  try {
    const warnings = [];
    const spec = loadCoreYaml(text, { onWarning: (warning) => warnings.push({
      reason: warning.reason, line: warning.mark.line + 1, column: warning.mark.column + 1,
    }) });
    if (typeof spec?.openapi !== 'string' || !spec.openapi.startsWith('3.')) {
      throw new Error('Expected an OpenAPI 3 document');
    }
    const ids = new Set();
    const operations = [];
    const purposes = [];
    for (const item of Object.values(spec.paths ?? {})) {
      const pathItem = dereference(spec, item);
      for (const [method, operation] of Object.entries(pathItem ?? {})) {
        if (!METHODS.has(method)) continue;
        const operationId = identifier(operation.operationId, 'OpenAPI operationId');
        const body = dereference(spec, operation.requestBody);
        const media = body?.content?.['application/json'];
        if (!media?.schema) throw new Error('Missing JSON request schema for ' + operationId);
        const operationIds = declaredIds(spec, media);
        if (operationIds.size !== 1) {
          throw new Error('Expected one declared extensionPointId for ' + operationId +
            '; found ' + (Array.from(operationIds).join(', ') || 'none'));
        }
        operationIds.forEach((id) => ids.add(id));
        operations.push(method.toUpperCase() + ' ' + operationId);
        purposes.push(operation.description || operation.summary);
      }
    }
    if (!operations.length || ids.size !== 1) {
      throw new Error('Expected one extension point per spec; found ' +
        (Array.from(ids).join(', ') || 'none'));
    }
    const purpose = requiredText(spec['x-sap-shortText'] || purposes[0] || spec.info?.title, 'purpose metadata');
    return { id: Array.from(ids)[0], purpose, operations: operations.sort(), file, warnings };
  } catch (error) {
    throw new Error(file + ': ' + error.message, { cause: error });
  }
}

async function specFiles(directory) {
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) files.push(...await specFiles(path));
    else if (/\.ya?ml$/i.test(entry.name)) {
      if (!entry.isFile()) throw new Error('Spec must be a regular file: ' + path);
      files.push(path);
    }
  }
  return files.sort();
}

function tableText(value) {
  return value.replace(/\s+/g, ' ').replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;').replaceAll('>', '&gt;').replaceAll('\\', '\\\\')
    .replaceAll('|', '\\|').replaceAll(TICK, '\\' + TICK);
}

export async function generateIndex(skillRoot) {
  const files = await specFiles(join(skillRoot, 'assets/core'));
  if (!files.length) throw new Error('No Core YAML specs found');
  const rows = [];
  const byId = new Map();
  for (const file of files) {
    const path = relative(skillRoot, file).split('\\').join('/');
    const row = readMetadata(await readFile(file, 'utf8'), path);
    if (byId.has(row.id)) {
      throw new Error('Duplicate extensionPointId ' + row.id + ': ' + byId.get(row.id) + ', ' + path);
    }
    byId.set(row.id, path);
    rows.push(row);
  }
  rows.sort((a, b) => a.id < b.id ? -1 : a.id > b.id ? 1 : 0);
  const warnings = rows.flatMap((row) => row.warnings.map((warning) =>
    '- ' + inline(row.file) + ': ' + warning.reason +
      ' (line ' + warning.line + ', column ' + warning.column + ')'));
  if (warnings.length) console.warn('Core YAML source warnings:\n' + warnings.join('\n'));
  const warningSection = warnings.length
    ? '\n## Source warnings\n\n' + warnings.join('\n') +
      '\n\nThese parser warnings require source-owner review. The YAML files are unchanged.\n'
    : '';
  const table = rows.map((row) => {
    const href = '../' + row.file.split('/').map(encodeURIComponent).join('/');
    return '| ' + inline(row.id) + ' | ' + tableText(row.purpose) + ' | ' +
      row.operations.map(inline).join(', ') + ' | [' + inline(row.file) + '](' + href + ') |';
  }).join('\n');
  return '# Core Extension Point Asset Index\n\n' +
    '<!-- Generated by scripts/generate-file-index.mjs. Do not edit the table manually. -->\n\n' +
    'This index reflects bundled Core YAML metadata, not a tenant-wide or platform-wide inventory.\n' +
    'The OpenAPI operation identifies the HTTP interface; use the separate extensionPointId for wiring.\n' +
    'Read the linked YAML for request/response schemas, allowed operations, and lifecycle details.\n\n' +
    '| Extension point ID | Purpose (source metadata) | OpenAPI operation | Spec (skill-relative path) |\n' +
    '|---|---|---|---|\n' + table + '\n' + warningSection + '\n' +
    '## Maintaining the index\n\n' +
    'The [maintainer tooling](package-references.md#maintainer-tooling) uses Node.js built-ins only. Run from the skill directory:\n\n' +
    TICK.repeat(3) + 'sh\n' +
    'node scripts/generate-file-index.mjs\n' +
    'node scripts/generate-file-index.mjs --check\n' +
    'node --test scripts/tests/*.test.mjs\n' + TICK.repeat(3) + '\n\n' +
    'Regenerate after adding, updating, or removing a Core YAML. The check exits nonzero on drift.\n' +
    'Missing, duplicate, or conflicting IDs and unresolved request references fail for owner review.\n' +
    'Use source-owner updates for contract corrections; do not patch published YAMLs to fix navigation.\n' +
    'The index proves local consistency only. Upstream release provenance and refresh automation\n' +
    'must be confirmed with the contract/publication owners.\n';
}

export async function updateIndex(skillRoot, { check = false } = {}) {
  const generated = await generateIndex(skillRoot);
  const target = join(skillRoot, 'references/file-index.md');
  if (check) {
    let current;
    try { current = await readFile(target, 'utf8'); }
    catch (error) { if (error.code !== 'ENOENT') throw error; }
    if (current !== generated) throw new Error('Core asset index is stale. Run node scripts/generate-file-index.mjs from the skill directory.');
  } else {
    await writeFile(target, generated, 'utf8');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  if (args.length === 1 && args[0] === '--help') {
    console.log('Usage: node generate-file-index.mjs [--check]');
  } else {
    try {
      if (args.length > 1 || (args.length === 1 && args[0] !== '--check')) {
        throw new Error('Usage: node generate-file-index.mjs [--check]');
      }
      const skillRoot = resolve(dirname(fileURLToPath(import.meta.url)), '..');
      await updateIndex(skillRoot, { check: args[0] === '--check' });
      console.log(args[0] === '--check' ? 'Core asset index is current.' : 'Generated Core asset index.');
    } catch (error) {
      console.error(error.message);
      process.exitCode = 1;
    }
  }
}
