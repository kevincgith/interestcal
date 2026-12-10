// site/hibor-latest.json: the newest fixing of each HIBOR tenor, so the page header and the Mortgage tab's HIBOR box
// don't need the full histories (about 300 KB each). Written by fetch-rates.mjs after each update; run on its own to
// rebuild it: node scripts/hibor-latest.mjs
import { readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { HIBOR_TENORS } from './parse-hibor.mjs';

const site = new URL('../site/', import.meta.url);
export const hiborFile = (tenor) => (tenor === '1m' ? 'hibor.json' : `hibor-${tenor}.json`);

/** { "1m": { effective, rate }, "3m": { effective, rate } } from the history files */
export async function hiborLatest() {
  const out = {};
  for (const tenor of HIBOR_TENORS) {
    const data = JSON.parse(await readFile(new URL(hiborFile(tenor), site), 'utf8'));
    if (data.rates?.length) out[tenor] = { effective: data.rates[0].effective, rate: data.rates[0].rate };
  }
  return out;
}

export async function writeHiborLatest() {
  await writeFile(new URL('hibor-latest.json', site), `${JSON.stringify(await hiborLatest())}\n`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await writeHiborLatest();
