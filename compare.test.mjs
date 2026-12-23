import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { describe, it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';

import { compareRandomLists } from './compare.mjs';

const cwd = fileURLToPath(new URL('.', import.meta.url));
const run = async (command, args) => (await promisify(execFile)(command, args, { cwd })).stdout;

describe('draw.mjs and check.py', () => {
  it('agree on 300 random lists that reach every case that matters', async () => {
    const reached = await compareRandomLists(300, 2);
    for (const [name, count] of Object.entries(reached)) assert.ok(count > 0, name);
  });

  it('give the expected result of the example', async () => {
    // Rounds 34439812 and 34727812 of drand, as in the README.
    const args = [
      'example/seznam.csv',
      ...['--randomness', 'e679a18e180413e9a33a0fd8a4ac7cc4373f72155c9a0dd57ea0c8f51f202541'],
      ...['--excluded', 'example/vyrazeni.csv'],
      '--replacement-randomness',
      '34aa59c0a46c968d44f5ea82fb90103de27ec6a4e35606eff07ef8f42139c4e4',
      ...['--excluded-later', 'example/vyrazeni-nahradnici.csv'],
    ];
    const drawn = await run(process.execPath, ['draw.mjs', ...args, '--json']);
    const checked = await run('python3', ['check.py', ...args]);
    const expected = JSON.parse(await readFile(new URL('example/vysledek.json', import.meta.url)));
    assert.deepEqual(JSON.parse(drawn), expected);
    assert.deepEqual(JSON.parse(checked), expected);
    // The README compares the two outputs with diff, so their text is the same too.
    assert.equal(drawn, checked);
  });
});
