import { test } from 'node:test';
import assert from 'node:assert/strict';
import { jsPDF } from 'jspdf';
import { autoTable } from 'jspdf-autotable';
import * as XLSX from 'xlsx';
import { buildReportPdf, buildReportWorkbook } from '../site/report-export.js';

const report = {
  title: 'Time value of money',
  inputs: [['Term (N)', '360 monthly payments'], ['Present value (PV)', { v: 1000000, text: 'HK$1,000,000.00', z: '#,##0.00' }]],
  results: [['Payment (PMT)', '−HK$5,368.22 a month']],
  lines: ['N = 360 monthly payments (30 years), I/Y = 5.000% p.a.'],
  table: { head: ['Year', 'Payments'], rows: [[{ v: 1, text: '1' }, { v: -64418.6, text: '−64,418.60', z: '#,##0.00' }]] },
};

test('report PDF: title, inputs, results, sentences and table, in Latin-1 text', () => {
  const doc = buildReportPdf({ jsPDF, autoTable }, report, { generatedOn: '10-Dec-2026' });
  const text = doc.output();
  // (PDF strings escape brackets, so none are looked for)
  for (const s of ['HK Interest Calc: Time value of money', 'Present value', '-HK$5,368.22 a month', 'I/Y = 5.000% p.a.', '-64,418.60', 'generated 10-Dec-2026']) {
    assert.ok(text.includes(s), `missing ${s}`);
  }
});

test('report workbook: numbers stay numbers with their format; text stays text', () => {
  const wb = buildReportWorkbook(XLSX, report);
  const ws = wb.Sheets['Time value of money'];
  const cells = Object.values(ws).filter((c) => c && typeof c === 'object' && 't' in c);
  const pv = cells.find((c) => c.v === 1000000);
  assert.deepEqual([pv.t, pv.z], ['n', '#,##0.00']);
  assert.ok(cells.some((c) => c.t === 'n' && c.v === -64418.6));
  assert.ok(cells.some((c) => c.t === 's' && c.v === '−HK$5,368.22 a month'));
});
