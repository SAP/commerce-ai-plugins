// SPDX-License-Identifier: Apache-2.0
// Dependency-free test helpers: a minimal block-YAML writer for fixtures and an
// independent ZIP implementation (Python's zipfile) for cross-checking the packager.
import { spawnSync } from 'node:child_process';

const scalar = value => value === null ? 'null' : typeof value === 'string' ? JSON.stringify(value) : String(value);
const empty = value => value && typeof value === 'object' && !Object.keys(value).length;

// Block-style YAML; strings are JSON (valid YAML double-quoted) scalars.
export function toYaml(value, indent = '') {
  if (Array.isArray(value)) {
    return value.map(item => item && typeof item === 'object' && !empty(item)
      ? indent + '-\n' + toYaml(item, indent + '  ')
      : indent + '- ' + (empty(item) ? JSON.stringify(item) : scalar(item)) + '\n').join('');
  }
  return Object.entries(value).map(([key, item]) => item && typeof item === 'object' && !empty(item)
    ? indent + JSON.stringify(key) + ':\n' + toYaml(item, indent + '  ')
    : indent + JSON.stringify(key) + ': ' + (empty(item) ? JSON.stringify(item) : scalar(item)) + '\n').join('');
}

function python(script, input) {
  for (const command of ['python3', 'python']) {
    const result = spawnSync(command, ['-c', script], { input, maxBuffer: 20_000_000 });
    if (result.error?.code === 'ENOENT') continue;
    if (result.error || result.status !== 0) throw new Error('Python zipfile failed: ' + (result.error?.message ?? result.stderr.toString()));
    return result.stdout;
  }
  throw new Error('Python 3 is required for independent ZIP cross-checks');
}

// Read every entry with Python's zipfile (CRC-checked); returns { name: Buffer }.
export function readZip(bytes) {
  const output = python('import base64,io,json,sys,zipfile\n' +
    'z=zipfile.ZipFile(io.BytesIO(sys.stdin.buffer.read()))\n' +
    'assert z.testzip() is None\n' +
    'print(json.dumps({n: base64.b64encode(z.read(n)).decode() for n in z.namelist()}))', bytes);
  return Object.fromEntries(Object.entries(JSON.parse(output)).map(([name, data]) => [name, Buffer.from(data, 'base64')]));
}

// Write entries ({ name: Buffer|string }) with Python's zipfile; stored when requested.
export function writeZip(entries, { stored = false } = {}) {
  const payload = JSON.stringify(Object.fromEntries(Object.entries(entries).map(([name, data]) => [name, Buffer.from(data).toString('base64')])));
  return python('import base64,io,json,sys,zipfile\n' +
    'b=io.BytesIO()\n' +
    'with zipfile.ZipFile(b,"w",zipfile.' + (stored ? 'ZIP_STORED' : 'ZIP_DEFLATED') + ') as z:\n' +
    ' [z.writestr(n, base64.b64decode(d)) for n,d in json.loads(sys.stdin.read()).items()]\n' +
    'sys.stdout.buffer.write(b.getvalue())', payload);
}
