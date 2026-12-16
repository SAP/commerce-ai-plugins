import { loadCoreYaml } from '../generate-file-index.mjs';
// SPDX-License-Identifier: Apache-2.0
import assert from 'node:assert/strict';
import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import { toYaml as stringify } from './helpers.mjs';
import { generateIndex, readMetadata, updateIndex } from '../generate-file-index.mjs';

const skillRoot = fileURLToPath(new URL('../../', import.meta.url));
const generator = fileURLToPath(new URL('../generate-file-index.mjs', import.meta.url));

function fixture(id = 'declared.fixture.point') {
  return {
    openapi: '3.0.3',
    'x-sap-shortText': 'A declared fixture purpose',
    paths: { '/arbitrary/route': { post: {
      operationId: 'differentHttpOperation',
      requestBody: { content: { 'application/json': {
        schema: { $ref: '#/components/schemas/Request' },
        examples: { request: { $ref: '#/components/examples/Request' } },
      } } },
    } } },
    components: {
      schemas: {
        Request: { allOf: [{ $ref: '#/components/schemas/Context' }] },
        Context: { type: 'object', properties: {
          extensibilityContext: { type: 'object', properties: {
            extensionPointId: { $ref: '#/components/schemas/Identifier' },
          } },
          child: { $ref: '#/components/schemas/Context' },
        } },
        Identifier: { allOf: [{ type: 'string', enum: [id], example: id }] },
      },
      examples: { Request: { value: { extensibilityContext: { extensionPointId: id } } } },
    },
  };
}

async function workspace(t) {
  const root = await mkdtemp(join(tmpdir(), 'CCE index with spaces '));
  t.after(() => rm(root, { recursive: true, force: true }));
  await mkdir(join(root, 'assets/core'), { recursive: true });
  await mkdir(join(root, 'references'));
  return root;
}

async function put(root, name, document) {
  const file = join(root, 'assets/core', name);
  await mkdir(join(file, '..'), { recursive: true });
  await writeFile(file, stringify(document));
}

const jsonMedia = (document) => document.paths['/arbitrary/route'].post.requestBody.content['application/json'];

test('uses declared metadata through composed, recursive schemas and example references', () => {
  const metadata = readMetadata(stringify(fixture()), 'assets/core/misleading-name.yaml');
  assert.equal(metadata.id, 'declared.fixture.point');
  assert.equal(metadata.purpose, 'A declared fixture purpose');
  assert.deepEqual(metadata.operations, ['POST differentHttpOperation']);
});

test('schema-only and request-example-only ID declarations are supported', () => {
  const schemaOnly = fixture();
  delete jsonMedia(schemaOnly).examples;
  assert.equal(readMetadata(stringify(schemaOnly), 'schema.yaml').id, 'declared.fixture.point');
  const exampleOnly = fixture();
  exampleOnly.components.schemas.Identifier = { type: 'string' };
  assert.equal(readMetadata(stringify(exampleOnly), 'example.yaml').id, 'declared.fixture.point');
});

test('resolves escaped JSON-pointer segments', () => {
  const document = fixture();
  document.components.schemas['Id/with~escapes'] = document.components.schemas.Identifier;
  delete document.components.schemas.Identifier;
  document.components.schemas.Context.properties.extensibilityContext.properties.extensionPointId.$ref =
    '#/components/schemas/Id~1with~0escapes';
  assert.equal(readMetadata(stringify(document), 'escaped.yaml').id, 'declared.fixture.point');
});

test('conflicting schema and example IDs fail with the offending path and values', () => {
  const document = fixture();
  document.components.examples.Request.value.extensibilityContext.extensionPointId = 'conflicting.point';
  assert.throws(() => readMetadata(stringify(document), 'conflict.yaml'),
    /conflict\.yaml:.*declared\.fixture\.point, conflicting\.point/);
});

test('missing or invalid IDs fail rather than deriving an ID from a filename', () => {
  const missing = fixture();
  delete jsonMedia(missing).examples;
  missing.components.schemas.Identifier = { type: 'string' };
  assert.throws(() => readMetadata(stringify(missing), 'beforeCartCreation.yaml'), /found none/);
  const invalid = fixture();
  invalid.components.examples.Request.value.extensibilityContext.extensionPointId = 42;
  assert.throws(() => readMetadata(stringify(invalid), 'invalid-id.yaml'), /Invalid extensionPointId/);
});

test('malformed YAML and duplicate YAML keys fail through the parser', () => {
  assert.throws(() => readMetadata('openapi: [', 'malformed.yaml'), /malformed\.yaml:/);
  assert.throws(() => readMetadata(stringify(fixture()) + 'openapi: 3.0.3\n', 'duplicate.yaml'),
    /duplicate\.yaml:.*duplicated mapping key/s);
});

test('recoverable source indentation warnings are preserved without changing ID metadata', () => {
  const continuation = 'info:\n  title: "A continued\\\n \\ title"\n';
  const metadata = readMetadata(stringify(fixture()) + continuation, 'source-warning.yaml');
  assert.equal(metadata.id, 'declared.fixture.point');
  assert.equal(metadata.warnings.length, 1);
  assert.equal(metadata.warnings[0].reason, 'deficient indentation');
  assert(metadata.warnings[0].line > 0);
});

test('unresolved and external request references fail visibly', () => {
  for (const ref of ['#/components/schemas/Missing', 'https://example.invalid/schema.yaml']) {
    const document = fixture();
    jsonMedia(document).schema.$ref = ref;
    assert.throws(() => readMetadata(stringify(document), 'bad-ref.yaml'), /bad-ref\.yaml:.*reference/);
  }
});

test('missing request schemas and purpose metadata fail visibly', () => {
  const noSchema = fixture();
  delete jsonMedia(noSchema).schema;
  assert.throws(() => readMetadata(stringify(noSchema), 'no-schema.yaml'), /Missing JSON request schema/);
  const noPurpose = fixture();
  delete noPurpose['x-sap-shortText'];
  assert.throws(() => readMetadata(stringify(noPurpose), 'no-purpose.yaml'), /purpose metadata/);
});

test('adding, changing, and removing specs changes the index and drift check', async (t) => {
  const root = await workspace(t);
  await put(root, 'one.yaml', fixture('fixture.one'));
  await assert.rejects(updateIndex(root, { check: true }), /index is stale/);
  await updateIndex(root);
  await updateIndex(root, { check: true });
  const original = await generateIndex(root);
  await put(root, 'two.yml', fixture('fixture.two'));
  await assert.rejects(updateIndex(root, { check: true }), /index is stale/);
  assert.match(await generateIndex(root), /fixture\.two/);
  await updateIndex(root);
  await put(root, 'two.yml', fixture('fixture.changed'));
  await assert.rejects(updateIndex(root, { check: true }), /index is stale/);
  const changed = await generateIndex(root);
  assert.match(changed, /fixture\.changed/);
  assert.doesNotMatch(changed, /fixture\.two/);
  await updateIndex(root);
  await rm(join(root, 'assets/core/two.yml'));
  await assert.rejects(updateIndex(root, { check: true }), /index is stale/);
  assert.equal(await generateIndex(root), original);
  await updateIndex(root);
  await updateIndex(root, { check: true });
});

test('duplicate IDs across files and an empty inventory fail', async (t) => {
  const root = await workspace(t);
  await assert.rejects(generateIndex(root), /No Core YAML specs found/);
  await put(root, 'one.yaml', fixture());
  await put(root, 'two.yaml', fixture());
  await assert.rejects(generateIndex(root), /Duplicate extensionPointId.*one\.yaml, assets\/core\/two\.yaml/);
});

test('nested paths with spaces produce links to the real specs and stable ordering', async (t) => {
  const root = await workspace(t);
  await put(root, 'nested folder/z file.yaml', fixture('fixture.z'));
  await put(root, 'a.yaml', fixture('fixture.a'));
  const index = await generateIndex(root);
  assert(index.indexOf('fixture.a') < index.indexOf('fixture.z'));
  assert.match(index, /\.\.\/assets\/core\/nested%20folder\/z%20file\.yaml/);
  for (const match of index.matchAll(/\]\((\.\.\/assets\/[^)]+)\)/g)) {
    await readFile(join(root, 'references', decodeURIComponent(match[1])));
  }
});

test('real inventory regenerates identically and corrects the suggestion ID from the YAML', async () => {
  const index = await generateIndex(skillRoot);
  assert.equal(index, await readFile(join(skillRoot, 'references/file-index.md'), 'utf8'));
  assert.match(index, /sap\.ccm\.address\.validateAddress\.suggest/);
  assert.doesNotMatch(index, /sap\.ccm\.address\.suggestAddress\.suggest/);
  const files = await readdir(join(skillRoot, 'assets/core'), { recursive: true });
  const links = [...index.matchAll(/\]\((\.\.\/assets\/[^)]+)\)/g)];
  assert.equal(links.length, files.filter((file) => /\.ya?ml$/.test(file)).length);
  for (const match of links) await readFile(join(skillRoot, 'references', decodeURIComponent(match[1])));
});

test('CLI checks the installed skill from an unrelated working directory', async (t) => {
  const root = await workspace(t);
  const result = spawnSync(process.execPath, [generator, '--check'], { cwd: root, encoding: 'utf8' });
  assert.equal(result.status, 0, result.stderr);
  const invalid = spawnSync(process.execPath, [generator, '--unknown'], { cwd: root, encoding: 'utf8' });
  assert.notEqual(invalid.status, 0);
  assert.match(invalid.stderr, /Usage:/);
});

test('escaped YAML continuation compatibility preserves scalar values and rejects unrelated indentation', () => {
  const newline = String.fromCharCode(10), slash = String.fromCharCode(92), warnings = [];
  const text = ['info:', '  title: "A continued' + slash, ' ' + slash + ' title"'].join(newline);
  const result = loadCoreYaml(text, { onWarning: warning => warnings.push(warning.reason) });
  assert.equal(result.info.title, 'A continued title');
  assert.deepEqual(warnings, ['deficient indentation']);
  assert.throws(() => loadCoreYaml(['info:', '  title: "A continued', ' title"'].join(newline)), /deficient indentation/);
});
