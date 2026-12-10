import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { hiborLatest } from '../scripts/hibor-latest.mjs';

test('site/hibor-latest.json is the newest fixing of each HIBOR history (rebuild: node scripts/hibor-latest.mjs)', async () => {
  const saved = JSON.parse(await readFile(new URL('../site/hibor-latest.json', import.meta.url), 'utf8'));
  assert.deepEqual(saved, await hiborLatest());
});

test('rate files carry no check times: those live in checked.json, which is not committed', async () => {
  for (const file of ['rates.json', 'prime-rates.json', 'us-prime-rates.json', 'hibor.json', 'hibor-3m.json', 'cpi.json']) {
    const data = JSON.parse(await readFile(new URL(`../site/${file}`, import.meta.url), 'utf8'));
    assert.equal(data.checkedAt, undefined, file);
    assert.equal(data.checkedTime, undefined, file);
  }
});
