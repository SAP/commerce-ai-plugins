// SPDX-License-Identifier: Apache-2.0
import { mkdir, readdir, readFile, writeFile, unlink, rmdir, stat, realpath } from 'node:fs/promises';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const defaultTemplate = fileURLToPath(new URL('../assets/csf-project/', import.meta.url));
const reservedName = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])$/i;

export function validateName(name) {
  if (typeof name !== 'string' || !/^[a-z][a-z0-9-]{2,49}$/.test(name) ||
      name.endsWith('-') || name.includes('--') || reservedName.test(name)) {
    throw new Error('Use a lowercase function name of 3–50 characters, starting with a letter and separated by single hyphens; avoid reserved device names.');
  }
  return name;
}

async function templateFiles(root, prefix = '') {
  const files = [];
  for (const entry of await readdir(join(root, prefix), { withFileTypes: true })) {
    const relativePath = join(prefix, entry.name);
    if (entry.isDirectory()) files.push(...await templateFiles(root, relativePath));
    else if (entry.isFile()) files.push({ relativePath, text: await readFile(join(root, relativePath), 'utf8') });
    else throw new Error('Template entries must be regular files or directories: ' + relativePath);
  }
  return files;
}

export async function scaffoldCsf({ name, destination, templateRoot = defaultTemplate }) {
  validateName(name);
  if (destination !== undefined && (typeof destination !== 'string' || !destination.trim())) {
    throw new Error('Destination must be a nonempty path to a new project directory.');
  }
  const target = resolve(destination ?? name);
  const files = await templateFiles(templateRoot);
  const required = ['src/index.mjs', 'test/index.test.mjs', 'scripts/package-csf.mjs',
    'README.md', '.gitignore', 'cce-csf.json'];
  for (const path of required) {
    if (!files.some((file) => file.relativePath.split('\\').join('/') === path)) {
      throw new Error('Incomplete CSF template: missing ' + path);
    }
  }
  for (const file of files) {
    if (file.relativePath === 'cce-csf.json') {
      const config = JSON.parse(file.text);
      config.name = name;
      file.text = JSON.stringify(config, null, 2) + '\n';
    } else file.text = file.text.replaceAll('__CSF_NAME__', name);
  }
  if (!(await stat(dirname(target))).isDirectory()) throw new Error('Destination parent must be a directory.');

  // Exclusive creation refuses existing directories, files, and dangling symlinks.
  try { await mkdir(target); }
  catch (error) {
    if (error.code === 'EEXIST') throw new Error('Destination already exists; enhance it in place instead of scaffolding over it: ' + target);
    throw error;
  }
  const createdFiles = [];
  const createdDirectories = [target];
  try {
    for (const file of files) {
      const path = join(target, file.relativePath);
      let directory = target;
      for (const part of file.relativePath.split(/[\\/]/).slice(0, -1)) {
        directory = join(directory, part);
        if (!createdDirectories.includes(directory)) {
          await mkdir(directory);
          createdDirectories.push(directory);
        }
      }
      await writeFile(path, file.text, { flag: 'wx' });
      createdFiles.push(path);
    }
  } catch (error) {
    // Remove only files we created; rmdir preserves any unrelated concurrent files.
    const failures = [];
    for (const path of createdFiles.reverse()) {
      try { await unlink(path); } catch (cleanupError) { failures.push(cleanupError.message); }
    }
    for (const path of createdDirectories.sort((a, b) => b.length - a.length)) {
      try { await rmdir(path); } catch (cleanupError) { failures.push(cleanupError.message); }
    }
    throw new Error('Scaffolding failed: ' + error.message +
      (failures.length ? '. Cleanup needs review at ' + target + ': ' + failures.join('; ') : '. Created files were removed.'), { cause: error });
  }
  return target;
}

function argumentsFrom(argv) {
  const options = {};
  for (let i = 0; i < argv.length; i++) {
    const key = argv[i];
    if (!['--name', '--destination'].includes(key) || !argv[i + 1] || argv[i + 1].startsWith('--')) {
      throw new Error('Usage: node scaffold-csf.mjs --name <function-name> --destination <new-directory>');
    }
    const field = key === '--name' ? 'name' : 'destination';
    if (Object.hasOwn(options, field)) throw new Error('Duplicate option: ' + key);
    options[field] = argv[++i];
  }
  if (!options.destination) throw new Error('Specify --destination explicitly so the project is created in the developer workspace.');
  return options;
}

if (process.argv[1] && import.meta.url === pathToFileURL(await realpath(process.argv[1])).href) {
  try {
    if (process.argv.length === 3 && process.argv[2] === '--help') {
      console.log('Usage: node scaffold-csf.mjs --name <function-name> --destination <new-directory>');
    } else {
      const target = await scaffoldCsf(argumentsFrom(process.argv.slice(2)));
      console.log('Created unfinished CSF project: ' + target);
      console.log('No install step: implement the selected contract and functional tests, then run node --test and node scripts/package-csf.mjs in the project.');
    }
  } catch (error) { console.error(error.message); process.exitCode = 1; }
}
