import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  instalment, mortgageSchedule, mortgageSummary, mortgageRates, yearlySummary, effectiveRate, comparePlans, mortgageLine, rebateAmount,
} from '../site/mortgage.js';

const fixed = (rate) => [{ effective: '1900-01-01', rate }];
const sum = (xs) => xs.reduce((a, b) => a + b, 0);
const close = (a, b, eps = 0.005) => assert.ok(Math.abs(a - b) <= eps, `${a} != ${b}`);

test('equal instalment matches the standard formula', () => {
  assert.equal(instalment(1_000_000, 0.03, 360), 4216.04);
  assert.equal(instalment(500_000, 0.035, 240), 2899.8);
  assert.equal(instalment(1200, 0, 12), 100);
});

test('schedule: monthly on the drawdown day, interest = balance x rate x actual days / 365, repays exactly', () => {
  const s = mortgageSchedule({ loan: 1_000_000, start: '2026-01-15', years: 30, rates: fixed(3) });
  assert.equal(s.firstPayment, 4216.04);
  assert.equal(s.rows.length, 360);
  assert.deepEqual(s.rows.slice(0, 3).map((r) => r.date), ['2026-02-15', '2026-03-15', '2026-04-15']);
  assert.equal(s.rows[0].interest, 2547.95); // 31 days
  assert.equal(s.rows[1].interest, round((1_000_000 - (4216.04 - 2547.95)) * 0.03 * 28 / 365)); // 28 days in Feb
  close(sum(s.rows.map((r) => r.principal)), 1_000_000, 0.01);
  assert.equal(s.rows.at(-1).balance, 0);
  assert.equal(s.payoffDate, '2056-01-15');
});

function round(x) {
  return Math.round(x * 100) / 100;
}

test('drawdown on the 31st pays on the last day of shorter months', () => {
  const s = mortgageSchedule({ loan: 100_000, start: '2026-01-31', years: 1, rates: fixed(4) });
  assert.deepEqual(s.rows.slice(0, 3).map((r) => r.date), ['2026-02-28', '2026-03-31', '2026-04-30']);
});

test('an extra repayment keeps the instalment, ends the loan sooner and saves interest', () => {
  const input = { loan: 1_000_000, start: '2026-01-15', years: 30, rates: fixed(3) };
  const m = mortgageSummary({ ...input, prepayments: [{ date: '2027-06-01', amount: 200_000 }] });
  assert.equal(m.firstPayment, 4216.04);
  assert.ok(m.rows.slice(1, 200).every((r) => r.payment === 4216.04));
  assert.equal(m.totalExtra, 200_000);
  assert.ok(m.monthsSaved > 60, `months saved ${m.monthsSaved}`);
  assert.ok(m.interestSaved > 100_000, `interest saved ${m.interestSaved}`);
  const row = m.rows.find((r) => r.extra > 0);
  assert.equal(row.date, '2027-06-15');
  close(sum(m.rows.map((r) => r.principal + r.extra)), 1_000_000, 0.01);
});

test('a rate change recalculates the instalment for the months left', () => {
  const rates = [{ effective: '1900-01-01', rate: 3 }, { effective: '2027-01-01', rate: 4 }];
  const s = mortgageSchedule({ loan: 1_000_000, start: '2026-01-15', years: 30, rates });
  const before = s.rows.find((r) => r.date === '2026-12-15');
  const after = s.rows.find((r) => r.date === '2027-01-15');
  assert.equal(before.payment, 4216.04);
  assert.equal(after.payment, instalment(before.balance, 0.04, 360 - before.no)); // months left from the change
  assert.equal(s.rows.at(-1).balance, 0);
});

test('stress test and debt servicing ratio (DSR) with its limits', () => {
  const m = mortgageSummary(
    { loan: 1_000_000, start: '2026-01-15', years: 30, rates: fixed(3) },
    { stressAdd: 2, monthlyIncome: 20_000 },
  );
  assert.equal(m.stressedPayment, instalment(1_000_000, 0.05, 360));
  close(m.dsr, 4216.04 / 20_000, 1e-9);
  close(m.stressedDsr, m.stressedPayment / 20_000, 1e-9);
  assert.equal(m.dsrOver, false); // 21.1% and 26.8%: within 50% and 60%
  assert.equal(m.stressedDsrOver, false);
  const tight = mortgageSummary({ loan: 1_000_000, start: '2026-01-15', years: 30, rates: fixed(3) }, { stressAdd: 2, monthlyIncome: 8_000 });
  assert.equal(tight.dsrOver, true); // 52.7% > 50%
  assert.equal(tight.stressedDsrOver, true); // 67.1% > 60%
  const stressedOnly = mortgageSummary({ loan: 1_000_000, start: '2026-01-15', years: 30, rates: fixed(3) }, { stressAdd: 2, monthlyIncome: 8_800 });
  assert.equal(stressedOnly.dsrOver, false); // 47.9%
  assert.equal(stressedOnly.stressedDsrOver, true); // 61.0%
});

test('rate tables: P - x, fixed, and H + x capped at P - y', () => {
  const prime = [{ effective: '2025-10-31', rate: 5 }, { effective: '2025-09-19', rate: 5.125 }];
  assert.deepEqual(mortgageRates({ type: 'prime', prime, discount: 1.75 }), [
    { effective: '2025-09-19', rate: 3.375 },
    { effective: '2025-10-31', rate: 3.25 },
  ]);
  assert.deepEqual(mortgageRates({ type: 'fixed', fixedRate: 3.5 }), [{ effective: '1900-01-01', rate: 3.5 }]);
  // H = 3.0 + 1.3 = 4.3, capped at P - 1.75: 3.375 then 3.25
  assert.deepEqual(mortgageRates({ type: 'hibor', prime, hibor: 3.0, margin: 1.3, capDiscount: 1.75 }).map((r) => r.rate), [3.375, 3.25]);
  // Low HIBOR: the H leg applies
  assert.deepEqual(mortgageRates({ type: 'hibor', prime, hibor: 1.0, margin: 1.3, capDiscount: 1.75 }).map((r) => r.rate), [2.3, 2.3]);
});

test('HIBOR-based with history: past resets use actual fixings, later ones the assumed rate', () => {
  const prime = [{ effective: '2020-01-01', rate: 5 }];
  const hiborHistory = [
    { effective: '2026-01-14', rate: 1.0 }, // fixing before the 15 Jan reset (e.g. a holiday)
    { effective: '2026-02-16', rate: 2.0 },
    { effective: '2026-03-13', rate: 3.0 },
  ];
  const monthly = mortgageRates({
    type: 'hibor', prime, hiborHistory, hibor: 0.5, margin: 1.3, capDiscount: 1.75, start: '2026-01-15', years: 1,
  });
  assert.deepEqual(monthly.slice(0, 5).map((r) => [r.effective, Number(r.rate.toFixed(6))]), [
    ['2026-01-15', 2.3], // 1.0 + 1.3
    ['2026-02-15', 2.3], // latest fixing on/before 15 Feb is still 1.0
    ['2026-03-15', 3.25], // 3.0 + 1.3 = 4.3, capped at 5 - 1.75
    ['2026-04-15', 1.8], // after the history: assumed 0.5 + 1.3
    ['2026-05-15', 1.8],
  ]);
  // Resets are monthly whichever tenor's fixings are used (3-month HIBOR still resets at every due date)
  assert.equal(monthly.length, 13);
});

test('HIBOR cap follows a prime change between resets', () => {
  const prime = [{ effective: '2020-01-01', rate: 5 }, { effective: '2026-02-01', rate: 4 }];
  const r = mortgageRates({
    type: 'hibor', prime, hiborHistory: [], hibor: 3, margin: 1.3, capDiscount: 1.75, start: '2026-01-15', years: 1,
  });
  assert.deepEqual(r.slice(0, 3).map((x) => [x.effective, x.rate]), [['2026-01-15', 3.25], ['2026-02-01', 2.25], ['2026-02-15', 2.25]]);
});

test('textbook method: every month charges rate / 12, whatever its length', () => {
  const s = mortgageSchedule({ loan: 1_000_000, start: '2026-01-15', years: 30, rates: fixed(3), method: 'monthly' });
  assert.equal(s.rows[0].interest, 2500); // 1,000,000 x 3% / 12 (a 31-day month)
  assert.equal(s.rows[1].interest, round((1_000_000 - (4216.04 - 2500)) * 0.03 / 12)); // February: same 1/12
  assert.ok(s.rows.slice(0, -1).every((r) => r.payment === 4216.04));
  assert.equal(s.rows.length, 360);
  assert.ok(Math.abs(s.rows.at(-1).payment - 4216.04) < 1, `last payment ${s.rows.at(-1).payment}`); // only rounding left over
  assert.throws(() => mortgageSchedule({ loan: 1, start: '2026-01-15', years: 1, rates: fixed(3), method: 'x' }), /method/);
});

test('input checks', () => {
  assert.throws(() => mortgageSchedule({ loan: 0, start: '2026-01-01', years: 30, rates: fixed(3) }), /Loan/);
  assert.throws(() => mortgageSchedule({ loan: 1, start: '2026-01-01', years: 0, rates: fixed(3) }), /Tenor/);
  assert.throws(() => mortgageSchedule({ loan: 1, start: '2026-01-01', years: 1, rates: fixed(3), prepayments: [{ date: '2026-02-01', amount: -5 }] }), /Extra repayment 1/);
});

test('mortgage exports: PDF has the schedule on every page; Excel totals are live SUMs', async () => {
  const { jsPDF } = await import('jspdf');
  const { autoTable } = await import('jspdf-autotable');
  const XLSX = (await import('xlsx')).default;
  const { buildMortgagePdf, buildMortgageWorkbook } = await import('../site/mortgage-export.js');
  const m = { ...mortgageSummary({ loan: 1_000_000, start: '2026-01-15', years: 30, rates: fixed(3), prepayments: [{ date: '2027-06-01', amount: 100_000 }] }), inputs: {} };
  const fmt = { money: (n) => n.toFixed(2), date: (d) => d, rate: (r) => `${(r * 100).toFixed(3)}%`, duration: (n) => `${n} mths` };
  const doc = buildMortgagePdf({ jsPDF, autoTable }, m, { inputs: [['Loan', '1,000,000.00']], lines: ['Rate: 3%'], fmt, generatedOn: 'today' });
  const pdf = doc.output();
  assert.ok(doc.getNumberOfPages() > 3);
  assert.ok(pdf.includes('4216.04') && pdf.includes('Extra') && pdf.includes(`Page ${doc.getNumberOfPages()} of`));
  assert.ok(pdf.includes('Disclaimer: for general information only') && pdf.includes('/URI (https://app.kevinlhc.com/interestcal/terms.html)'));

  const wb = buildMortgageWorkbook(XLSX, m, { inputs: [['Loan', '1,000,000.00']], lines: ['Rate: 3%'], primeSource: 'https://example.com' });
  const out = XLSX.read(XLSX.write(wb, { bookType: 'xlsx', type: 'buffer' }), { type: 'buffer', cellFormula: true });
  const ws = out.Sheets.Mortgage;
  const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: null });
  const at = (label) => rows.findIndex((r) => r[0] === label) + 1;
  assert.match(rows[1][0], /^Disclaimer: .*terms\.html$/);
  assert.match(ws[`B${at('Total interest')}`].f, /^SUM\(E\d+:E\d+\)$/);
  close(ws[`B${at('Total interest')}`].v, m.totalInterest);
  assert.equal(rows.filter((r) => typeof r[0] === 'number').length, m.rows.length);
});

test('mortgage Excel: HIBOR columns shift the total formulas to the right columns', async () => {
  const XLSX = (await import('xlsx')).default;
  const { buildMortgageWorkbook } = await import('../site/mortgage-export.js');
  const m = { ...mortgageSummary({ loan: 100_000, start: '2026-01-15', years: 1, rates: fixed(3) }), inputs: {} };
  for (const r of m.rows) Object.assign(r, { hLeg: 0.043, cap: 0.0325 });
  const out = XLSX.read(XLSX.write(buildMortgageWorkbook(XLSX, m, { inputs: [], lines: [] }), { bookType: 'xlsx', type: 'buffer' }), { type: 'buffer', cellFormula: true });
  const ws = out.Sheets.Mortgage;
  const rows = XLSX.utils.sheet_to_json(ws, { header: 1, defval: null });
  const head = rows.findIndex((r) => r[0] === 'No.');
  assert.deepEqual(rows[head].slice(0, 7), ['No.', 'Due Date', 'Rate', 'H + Margin', 'Cap', 'Set By', 'Instalment']);
  assert.equal(rows[head + 1][5], 'Cap'); // the cap (3.25%) is below H + margin (4.3%)
  const at = (label) => rows.findIndex((r) => r[0] === label) + 1;
  assert.match(ws[`B${at('Total interest')}`].f, /^SUM\(H\d+:H\d+\)$/);
  assert.match(ws[`B${at('Total repaid')}`].f, /^SUM\(G\d+:G\d+\)\+SUM\(J\d+:J\d+\)$/);
  close(ws[`B${at('Total interest')}`].v, m.totalInterest);
});

test('HIBOR rows carry both legs: H + margin and the prime cap', () => {
  const prime = [{ effective: '2020-01-01', rate: 5 }];
  const rates = mortgageRates({ type: 'hibor', prime, hibor: 3, margin: 1.3, capDiscount: 1.75, start: '2026-01-15', years: 1 });
  const s = mortgageSchedule({ loan: 100_000, start: '2026-01-15', years: 1, rates });
  close(s.rows[0].hLeg, 0.043, 1e-12);
  close(s.rows[0].cap, 0.0325, 1e-12);
  close(s.rows[0].rate, 0.0325, 1e-12); // the cap applied
  const fixedRows = mortgageSchedule({ loan: 100_000, start: '2026-01-15', years: 1, rates: fixed(3) }).rows;
  assert.equal(fixedRows[0].hLeg, undefined);
});

test('yearly summary: 12 instalments per loan year, totals add up', () => {
  const s = mortgageSchedule({ loan: 1_000_000, start: '2026-01-15', years: 30, rates: fixed(3) });
  const y = yearlySummary(s.rows);
  assert.equal(y.length, 30);
  assert.deepEqual([y[0].year, y[0].from, y[0].to], [1, '2026-02-15', '2027-01-15']);
  close(y.reduce((a, r) => a + r.interest, 0), s.totalInterest, 0.02);
  assert.equal(y.at(-1).balance, 0);
  close(y[0].paid, 4216.04 * 12, 0.01);
});

test('effective rate: equals the loan rate with no rebate, lower with one', () => {
  const s = mortgageSchedule({ loan: 1_000_000, start: '2026-01-15', years: 30, rates: fixed(3), method: 'monthly' });
  close(effectiveRate(1_000_000, 0, s.rows), 0.03, 1e-5); // textbook method: exactly the rate
  const withRebate = effectiveRate(1_000_000, 20_000, s.rows);
  assert.ok(withRebate < 0.03 && withRebate > 0.028, `${withRebate}`);
});

test('compare plans: same loan, each plan its own rates and rebate', () => {
  const base = { loan: 1_000_000, start: '2026-01-15', years: 30 };
  const [a, b] = comparePlans(base, [
    { key: 'fixed3', rates: fixed(3), rebatePct: 0 },
    { key: 'fixed3.2', rates: fixed(3.2), rebatePct: 2 },
  ]);
  assert.equal(a.firstPayment, 4216.04);
  assert.equal(b.rebate, 20_000);
  close(b.netCost, b.totalInterest - 20_000, 0.001);
  assert.ok(b.totalInterest > a.totalInterest);
  assert.ok(b.effectiveRate < 0.032);
});

test('mortgage line: lower of HIBOR + spread and prime + spread on each fixing date', () => {
  const prime = [{ effective: '2025-06-01', rate: 5 }, { effective: '2020-01-01', rate: 5.25 }];
  const hibor = [
    { effective: '2025-06-02', rate: 4 }, // 4 + 1.3 = 5.3 vs 5 - 1.75 = 3.25: the cap
    { effective: '2025-05-30', rate: 1 }, // 1 + 1.3 = 2.3 vs 5.25 - 1.75 = 3.5: HIBOR
    { effective: '2019-12-31', rate: 2 }, // before the first prime rate: skipped
  ];
  const line = mortgageLine(hibor, prime, 1.3, -1.75, '1-month');
  assert.deepEqual(line.map((r) => [r.effective, Number(r.rate.toFixed(4))]), [['2025-06-02', 3.25], ['2025-05-30', 2.3]]);
  assert.equal(line[0].note, 'prime − 1.75%, the cap');
  assert.equal(line[1].note, '1-month HIBOR + 1.30%');
});

test('a rate change after an extra repayment keeps the earlier end date', () => {
  const base = { loan: 1000000, start: '2026-01-15', years: 20, prepayments: [{ date: '2026-06-15', amount: 300000 }] };
  const flat = mortgageSchedule({ ...base, rates: [{ effective: '1900-01-01', rate: 3 }] });
  const moved = mortgageSchedule({ ...base, rates: [{ effective: '1900-01-01', rate: 3 }, { effective: '2027-01-01', rate: 3.125 }] });
  assert.equal(flat.monthsTaken, 153);
  assert.ok(Math.abs(moved.monthsTaken - flat.monthsTaken) <= 1, `ends after ${moved.monthsTaken} months`);
  // The instalment moves with the rate, not back down to what the full tenor would need
  assert.ok(moved.rows[14].payment > moved.rows[10].payment);
  assert.equal(moved.rows.at(-1).balance, 0);
  // Without an extra repayment a rate change still runs the full tenor
  const plain = mortgageSchedule({ ...base, prepayments: [], rates: [{ effective: '1900-01-01', rate: 3 }, { effective: '2027-01-01', rate: 3.125 }] });
  assert.equal(plain.monthsTaken, 240);
});

test('extra repayments on or before the drawdown date, or after the loan has ended, are reported as ignored', () => {
  const s = mortgageSchedule({
    loan: 100000, start: '2026-01-15', years: 1, rates: [{ effective: '1900-01-01', rate: 3 }],
    prepayments: [{ date: '2026-01-15', amount: 1000 }, { date: '2026-06-01', amount: 2000 }, { date: '2030-01-01', amount: 5000 }],
  });
  assert.equal(s.totalExtra, 2000);
  assert.deepEqual(s.ignoredPrepayments, [{ date: '2026-01-15', amount: 1000 }, { date: '2030-01-01', amount: 5000 }]);
});

test('HIBOR-based: the user\'s own HIBOR applies from the first reset after the latest fixing', () => {
  const prime = [{ effective: '2020-01-01', rate: 5 }];
  const args = { type: 'hibor', prime, hiborHistory: [{ effective: '2026-11-23', rate: 2.7 }], hibor: 3.0, margin: 0.5, capDiscount: 0, start: '2026-11-24', years: 1 };
  // Prefilled figure: a reset just after the latest fixing (weekend, holiday) still uses that fixing
  assert.equal(Number(mortgageRates(args)[0].rate.toFixed(6)), 3.2);
  assert.equal(Number(mortgageRates({ ...args, hiborOwn: true })[0].rate.toFixed(6)), 3.5);
  // A reset on or before the latest fixing uses the fixing either way
  assert.equal(Number(mortgageRates({ ...args, hiborOwn: true, start: '2026-11-23' })[0].rate.toFixed(6)), 3.2);
});

test('the last instalment: larger under actual days ÷ 365 (leap days), reported with the regular one', () => {
  const s = mortgageSchedule({ loan: 1_000_000, start: '2026-01-15', years: 30, rates: fixed(2.5) });
  assert.equal(s.regularPayment, 3951.21);
  assert.equal(s.lastPayment, 4305.53);
  assert.equal(s.lastPayment, s.rows.at(-1).payment);
  // Rate ÷ 12: the last one only differs by rounding
  const m = mortgageSchedule({ loan: 1_000_000, start: '2026-01-15', years: 30, rates: fixed(2.5), method: 'monthly' });
  assert.ok(Math.abs(m.lastPayment - m.regularPayment) < 1);
});

test('cash rebate is a percentage of the loan to the cent; yearly summary counts the instalments in each year', () => {
  assert.equal(rebateAmount(3_456_789, 1.5), 51851.84);
  const s = mortgageSchedule({ loan: 1_000_000, start: '2026-01-15', years: 2.5, rates: fixed(3) });
  assert.deepEqual(yearlySummary(s.rows).map((y) => y.count), [12, 12, 6]);
});
