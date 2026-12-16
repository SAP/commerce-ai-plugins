// SPDX-License-Identifier: Apache-2.0
// Test helper: load evals/assertions.ts the way the testing harness does (transpile
// only the .ts modules next to their .mjs siblings), using Node's built-in type
// stripping instead of a compiler dependency. Requires Node 22.13 or later.
import { cp, mkdtemp, readdir, readFile, rm, symlink, writeFile } from 'node:fs/promises';
import { stripTypeScriptTypes } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

export async function loadAssertions(skill = fileURLToPath(new URL('../../', import.meta.url))) {
  const root = await mkdtemp(join(tmpdir(), 'cce-eval-module-'));
  const directory = join(root, 'evals');
  try {
    const source = join(skill, 'evals');
    await cp(source, directory, { recursive: true, filter: path => !path.endsWith('.ts') });
    for (const item of await readdir(source)) {
      if (!item.endsWith('.ts')) continue;
      const code = stripTypeScriptTypes(await readFile(join(source, item), 'utf8'), { mode: 'strip' });
      await writeFile(join(directory, item.replace(/[.]ts$/, '.js')), code);
    }
    await writeFile(join(root, 'package.json'), '{"type":"module"}');
    for (const name of ['assets', 'scripts', 'references']) {
      await symlink(join(skill, name), join(root, name), process.platform === 'win32' ? 'junction' : 'dir');
    }
    const module = await import(pathToFileURL(join(directory, 'assertions.js')));
    return { module, root, cleanup: () => rm(root, { recursive: true, force: true }) };
  } catch (error) {
    await rm(root, { recursive: true, force: true });
    throw error;
  }
}
