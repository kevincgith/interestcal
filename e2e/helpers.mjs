// Shared by the browser tests
const FORMAT = { word: 'Word', pdf: 'PDF', excel: 'Excel', xlsx: 'Excel', docx: 'Word' };

/**
 * Download a file from the open tab: press its button in "Download [Word | PDF | Excel]".
 * @param {string} which  'Word', 'PDF' or 'Excel', or the old button names ('Download Excel') and ids ('#mXlsx')
 */
export async function downloadAs(page, which) {
  const key = String(which).replace(/^Download\s+/i, '').replace(/^#(?:[mp](?=[A-Z]))?/, '').toLowerCase(); // '#mXlsx' -> 'xlsx'
  const name = FORMAT[key] ?? which;
  await page.locator('[role="tabpanel"]:not([hidden])').getByRole('button', { name: `Download ${name}`, exact: true }).click();
}

/**
 * Serve prime-rates.json as it stood on a date: later rate changes dropped, the cross-check a plain match at the rate
 * then. Tests whose expected figures depend on the current prime (e.g. a drawdown in 2035) use this so a new prime
 * rate in the live data doesn't break them.
 */
export async function primeAsOf(page, date) {
  const { readFile } = await import('node:fs/promises');
  const json = JSON.parse(await readFile(new URL('../site/prime-rates.json', import.meta.url), 'utf8'));
  const rates = json.rates.filter((r) => r.effective <= date && !r.source);
  const crossCheck = { ...json.crossCheck, status: 'match', currentRate: rates[0].rate, notes: [] };
  await page.route('**/prime-rates.json*', (route) => route.fulfill({ json: { ...json, updatedAt: date, rates, crossCheck } }));
}
