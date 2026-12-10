import { test } from 'node:test';
import assert from 'node:assert/strict';
import { presentValue, yearPieces, yearFraction, pvWorking, expandFlows, expandPeriodFlows, solveRate, PV_COMPOUNDING, PV_BASES } from '../site/pv.js';
import { toDay, fromDay } from '../site/calc.js';

const close = (actual, expected, eps = 1e-9) =>
  assert.ok(Math.abs(actual - expected) < eps, `${actual} != ${expected}`);

const one = (opts) => presentValue({ valuation: '2026-01-01', rate: 5, flows: [{ date: '2027-01-01', amount: 100000 }], ...opts });

test('one year at 5% yearly, Act/365: 100,000 / 1.05', () => {
  const r = one({});
  assert.equal(r.rows[0].days, 365);
  close(r.rows[0].t, 1);
  close(r.rows[0].pv, 100000 / 1.05);
  assert.equal(r.total, 95238.1);
  assert.equal(r.futureTotal, 100000);
  assert.equal(r.discount, 4761.9);
});

test('each compounding option over one year', () => {
  const expected = {
    yearly: 1 / 1.05,
    'half-yearly': 1.025 ** -2,
    quarterly: 1.0125 ** -4,
    monthly: (1 + 0.05 / 12) ** -12,
    daily: (1 + 0.05 / 365) ** -365,
    continuous: Math.exp(-0.05),
    simple: 1 / 1.05,
  };
  assert.deepEqual(Object.keys(expected).sort(), [...PV_COMPOUNDING].sort());
  for (const [compounding, df] of Object.entries(expected)) close(one({ compounding }).rows[0].df, df, 1e-12);
});

test('fractional years: 731 days at 5% yearly, Act/365', () => {
  const r = presentValue({ valuation: '2026-10-05', rate: 5, flows: [{ date: '2028-10-05', amount: 100000 }] });
  assert.equal(r.rows[0].days, 731);
  close(r.rows[0].pv, 100000 / 1.05 ** (731 / 365));
});

test('Act/360 and Act/Act year fractions', () => {
  const v = toDay('2027-07-01');
  const d = toDay('2028-07-01'); // 366 days, crossing into leap year 2028
  close(yearFraction(yearPieces(v, d, 'act/360')), 366 / 360);
  close(yearFraction(yearPieces(v, d, 'act/365')), 366 / 365);
  // 2027-07-01 -> 2028-01-01: 184 days of a 365-day year; 2028-01-01 -> 2028-07-01: 182 days of a 366-day year
  assert.deepEqual(yearPieces(v, d, 'act/act'), [{ days: 184, yearDays: 365 }, { days: 182, yearDays: 366 }]);
  close(yearFraction(yearPieces(v, d, 'act/act')), 184 / 365 + 182 / 366);
});

test('Act/Act joins consecutive years of the same length', () => {
  // 2025-10-05 -> 2028-10-05: 2025, 2026 and 2027 are 365-day years, 2028 is a leap year
  assert.deepEqual(yearPieces(toDay('2025-10-05'), toDay('2028-10-05'), 'act/act'), [
    { days: 818, yearDays: 365 }, { days: 278, yearDays: 366 },
  ]);
  assert.deepEqual(yearPieces(toDay('2026-01-01'), toDay('2027-06-01'), 'act/act'), [{ days: 516, yearDays: 365 }]);
});

test('Act/Act daily compounding uses each year\'s own days', () => {
  const r = presentValue({
    valuation: '2027-07-01', rate: 6, compounding: 'daily', basis: 'act/act',
    flows: [{ date: '2028-07-01', amount: 1000 }],
  });
  close(r.rows[0].df, (1 + 0.06 / 365) ** -184 * (1 + 0.06 / 366) ** -182, 1e-12);
});

test('a cash flow on the valuation date is not discounted', () => {
  for (const compounding of PV_COMPOUNDING) {
    for (const basis of ['act/365', 'act/360', 'act/act']) {
      const r = presentValue({ valuation: '2026-03-15', rate: 7, compounding, basis, flows: [{ date: '2026-03-15', amount: 500 }] });
      assert.equal(r.rows[0].df, 1);
      assert.equal(r.total, 500);
    }
  }
});

test('a cash flow before the valuation date is grown forward', () => {
  const r = presentValue({ valuation: '2027-01-01', rate: 5, flows: [{ date: '2026-01-01', amount: 100000 }] });
  assert.equal(r.rows[0].before, true);
  assert.equal(r.rows[0].days, -365);
  close(r.rows[0].df, 1.05);
  assert.equal(r.total, 105000);
});

test('Act/Act before the valuation date mirrors the forward split', () => {
  const fwd = yearPieces(toDay('2027-07-01'), toDay('2028-07-01'), 'act/act');
  const back = yearPieces(toDay('2028-07-01'), toDay('2027-07-01'), 'act/act');
  close(yearFraction(back), -yearFraction(fwd));
});

test('net present value: negative amounts are money paid out; rows sorted by date', () => {
  const r = presentValue({
    valuation: '2026-01-01', rate: 10,
    flows: [
      { date: '2028-01-01', amount: 60000, label: 'Second' },
      { date: '2026-01-01', amount: -100000, label: 'Outlay' },
      { date: '2027-01-01', amount: 60000, label: 'First' },
    ],
  });
  assert.deepEqual(r.rows.map((x) => x.label), ['Outlay', 'First', 'Second']);
  const expected = -100000 + 60000 / 1.1 + 60000 / 1.1 ** (730 / 365);
  assert.equal(r.total, Math.round(expected * 100) / 100);
  assert.equal(r.futureTotal, 20000);
});

test('negative rates are allowed', () => {
  const r = one({ rate: -0.5 });
  close(r.rows[0].df, 1 / 0.995);
});

test('input errors', () => {
  assert.throws(() => one({ flows: [] }), /at least one cash flow/);
  assert.throws(() => one({ flows: [{ date: '2027-01-01', amount: 0 }] }), /Cash flow 1/);
  assert.throws(() => one({ flows: [{ date: '2027-02-30', amount: 1 }] }), /Invalid date/);
  assert.throws(() => one({ rate: NaN }), /discount rate/);
  assert.throws(() => one({ rate: -100 }), /above -100%/);
  assert.throws(() => one({ compounding: 'weekly' }), /Unknown compounding/);
  assert.throws(() => one({ basis: '30/360' }), /Unknown day count basis/);
  assert.throws(
    () => one({ rate: -60, compounding: 'simple', flows: [{ date: '2028-01-01', amount: 1 }] }),
    /too far below zero/,
  );
});

// Excel's XNPV(rate, values, dates) = sum of values / (1 + rate)^((date - first date) / 365). With the valuation date
// as the first date (and a zero flow there), Act/365 yearly compounding must agree to the cent.
test('agrees with Excel XNPV over random cases', () => {
  let seed = 20261005;
  const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  const xnpv = (rate, values, days) => values.reduce((s, v, i) => s + v / (1 + rate) ** ((days[i] - days[0]) / 365), 0);
  for (let n = 0; n < 500; n++) {
    const v = toDay('2000-01-01') + Math.floor(rand() * 10000);
    const rate = Math.round((rand() * 20 - 2) * 1000) / 1000;
    const count = 1 + Math.floor(rand() * 8);
    const flows = Array.from({ length: count }, () => ({
      date: fromDay(v + Math.floor(rand() * 365 * 30)),
      amount: Math.round((rand() * 2e6 - 5e5) * 100) / 100 || 1,
    }));
    const r = presentValue({ valuation: fromDay(v), rate, flows });
    const expected = xnpv(rate / 100, [0, ...flows.map((f) => f.amount)], [v, ...flows.map((f) => toDay(f.date))]);
    assert.ok(Math.abs(r.total - expected) < 0.006, `case ${n}: ${r.total} vs XNPV ${expected}`);
  }
});

test('working text for each compounding', () => {
  const fmt = { money: (n) => n.toFixed(2), rate: (r) => `${(r * 100).toFixed(3)}%` };
  const at = (opts) => {
    const res = presentValue({ valuation: '2027-07-01', rate: 5, flows: [{ date: '2028-07-01', amount: 100 }], ...opts });
    return pvWorking(res, res.rows[0], fmt);
  };
  assert.equal(at({}), '100.00 ÷ (1 + 5.000%)^(366 ÷ 365)');
  assert.equal(at({ basis: 'act/act' }), '100.00 ÷ (1 + 5.000%)^(184 ÷ 365 + 182 ÷ 366)');
  assert.equal(at({ compounding: 'quarterly', basis: 'act/act' }), '100.00 ÷ (1 + 5.000% ÷ 4)^(4 × (184 ÷ 365 + 182 ÷ 366))');
  assert.equal(at({ compounding: 'monthly', basis: 'act/360' }), '100.00 ÷ (1 + 5.000% ÷ 12)^(12 × 366 ÷ 360)');
  assert.equal(at({ compounding: 'daily', basis: 'act/act' }), '100.00 ÷ ((1 + 5.000% ÷ 365)^184 × (1 + 5.000% ÷ 366)^182)');
  assert.equal(at({ compounding: 'continuous' }), '100.00 × e^(−5.000% × 366 ÷ 365)');
  assert.equal(at({ compounding: 'simple' }), '100.00 ÷ (1 + 5.000% × 366 ÷ 365)');
  assert.equal(at({ flows: [{ date: '2027-07-01', amount: 100 }] }), '100.00 (on the valuation date)');
  // Before the valuation date: grown forward, so the working multiplies
  assert.equal(at({ flows: [{ date: '2026-07-01', amount: 100 }] }), '100.00 × (1 + 5.000%)^(365 ÷ 365)');
  assert.equal(at({ compounding: 'continuous', flows: [{ date: '2026-07-01', amount: 100 }] }), '100.00 × e^(5.000% × 365 ÷ 365)');
});

test('repeating cash flows expand into dated rows, keeping the first date\'s day of the month', () => {
  const rows = expandFlows([{ date: '2027-01-31', amount: 1000, label: 'Rent', every: 'month', times: 4 }]);
  assert.deepEqual(rows.map((r) => [r.date, r.label]), [
    ['2027-01-31', 'Rent (1 of 4)'], ['2027-02-28', 'Rent (2 of 4)'], ['2027-03-31', 'Rent (3 of 4)'], ['2027-04-30', 'Rent (4 of 4)'],
  ]);
  assert.deepEqual(expandFlows([{ date: '2027-08-31', amount: 1, every: 'half-year', times: 3 }]).map((r) => [r.date, r.label]), [
    ['2027-08-31', '(1 of 3)'], ['2028-02-29', '(2 of 3)'], ['2028-08-31', '(3 of 3)'],
  ]);
  assert.deepEqual(expandFlows([{ date: '2027-01-15', amount: 1, every: 'quarter', times: 1, label: 'Once' }]), [
    { date: '2027-01-15', amount: 1, label: 'Once' },
  ]);
  assert.deepEqual(expandFlows([{ date: '2027-01-15', amount: 1, every: 'year', times: 3 }]).map((r) => r.date), ['2027-01-15', '2028-01-15', '2029-01-15']);
});

test('an annuity: 12 monthly payments of 1,000 at 6% compounded monthly', () => {
  // Monthly compounding with Act/365 isn't exactly the textbook annuity (months differ in length), so check
  // against the same sum done directly
  const r = presentValue({
    valuation: '2027-01-01', rate: 6, compounding: 'monthly',
    flows: [{ date: '2027-02-01', amount: 1000, label: 'Rent', every: 'month', times: 12 }],
  });
  assert.equal(r.rows.length, 12);
  assert.equal(r.rows[11].label, 'Rent (12 of 12)');
  const expected = r.rows.reduce((s, x) => s + 1000 * (1 + 0.005) ** (-12 * x.days / 365), 0);
  assert.equal(r.total, Math.round(expected * 100) / 100);
  assert.equal(r.futureTotal, 12000);
});

test('repeating cash flow errors name the input row', () => {
  const base = { valuation: '2027-01-01', rate: 5 };
  assert.throws(() => presentValue({ ...base, flows: [{ date: '2027-01-01', amount: 1 }, { date: '2027-01-01', amount: 1, every: 'month', times: 0 }] }), /Cash flow 2: the number of times/);
  assert.throws(() => presentValue({ ...base, flows: [{ date: '2027-01-01', amount: 1, every: 'month', times: 1201 }] }), /1 to 1,200/);
  assert.throws(() => presentValue({ ...base, flows: [{ date: '2027-01-01', amount: 1, every: 'week', times: 2 }] }), /unknown repeat/);
});

test('IRR: Microsoft\'s XIRR example gives 0.373362535', () => {
  const flows = [['2008-01-01', -10000], ['2008-03-01', 2750], ['2008-10-30', 4250], ['2009-02-15', 3250], ['2009-04-01', 2750]]
    .map(([date, amount]) => ({ date, amount }));
  const { rate, roots } = solveRate({ valuation: '2008-01-01', flows });
  assert.ok(Math.abs(rate - 37.3362535) < 1e-6, `${rate}`);
  assert.equal(roots.length, 1);
});

test('IRR: the present value at the solved rate is zero, for every compounding and basis', () => {
  const flows = [
    { date: '2026-03-31', amount: -1_000_000, label: 'Buy' },
    { date: '2026-06-30', amount: 15_000, every: 'quarter', times: 20, label: 'Coupon' },
    { date: '2031-03-31', amount: 1_000_000, label: 'Redeem' },
  ];
  for (const compounding of PV_COMPOUNDING) {
    for (const basis of PV_BASES) {
      const { rate } = solveRate({ valuation: '2026-03-31', compounding, basis, flows });
      const res = presentValue({ valuation: '2026-03-31', rate, compounding, basis, flows });
      assert.ok(Object.is(res.total, 0), `${compounding} ${basis}: ${rate}% leaves ${res.total}`); // 0, never -0
      assert.ok(rate > 5 && rate < 7, `${compounding} ${basis}: ${rate}`); // about 6% a year
    }
  }
});

test('IRR: more than one answer returns the one closest to 0%; no answer and one-sided flows are errors', () => {
  // -100 now, +230 in a year, -132 in two: zero at 10% and at 20%
  const flows = [['2026-01-01', -100], ['2027-01-01', 230], ['2028-01-01', -132]].map(([date, amount]) => ({ date, amount }));
  const { rate, roots } = solveRate({ valuation: '2026-01-01', flows });
  assert.ok(Math.abs(rate - 10) < 1e-9);
  assert.deepEqual(roots.map((r) => Math.round(r * 1e6) / 1e6), [10, 20]);
  assert.throws(() => solveRate({ valuation: '2026-01-01', flows: [{ date: '2027-01-01', amount: 5 }] }), /both money paid out/);
  // Paying 100 to get back 1 a year later: below -99%
  assert.throws(
    () => solveRate({ valuation: '2026-01-01', flows: [{ date: '2026-01-01', amount: -100 }, { date: '2027-01-01', amount: 0.5 }] }),
    /No rate from −99% to 1,000%/,
  );
});

// ---- Periods timing (T0, T+1, ...) ----

const atPeriods = (amounts, start = 0) => amounts.map((amount, k) => ({ period: start + k, amount }));

test('periods: Microsoft\'s Excel NPV example, NPV(10%, -10000, 3000, 4200, 6800) = 1,188.44', () => {
  // Excel's NPV puts the first value at the end of period 1, i.e. T+1
  const r = presentValue({ timing: 'periods', periodLength: 'year', rate: 10, flows: atPeriods([-10000, 3000, 4200, 6800], 1) });
  assert.equal(r.total, 1188.44);
  assert.deepEqual(r.rows.map((x) => x.period), [1, 2, 3, 4]);
});

test('periods: Microsoft\'s Excel IRR examples, -2.1% and 8.7%', () => {
  const values = [-70000, 12000, 15000, 18000, 21000, 26000];
  const four = solveRate({ timing: 'periods', periodLength: 'year', flows: atPeriods(values.slice(0, 5)) });
  const five = solveRate({ timing: 'periods', periodLength: 'year', flows: atPeriods(values) });
  assert.equal(Math.round(four.rate * 10) / 10, -2.1);
  assert.equal(Math.round(five.rate * 10) / 10, 8.7);
  // And the present value at that rate is zero
  assert.ok(Object.is(presentValue({ timing: 'periods', periodLength: 'year', rate: five.rate, flows: atPeriods(values) }).total, 0));
});

test('periods: the rate is % p.a., used as r/m a period; IRR quoted a year as the rate a period x m', () => {
  const r = presentValue({ timing: 'periods', periodLength: 'quarter', rate: 8, flows: [{ period: 4, amount: 1000 }] });
  close(r.rows[0].df, 1.02 ** -4, 1e-12);
  close(r.rows[0].t, 1);
  assert.equal(r.periodsPerYear, 4);
  // -1000 now, 1020 a quarter later: 2% a quarter = 8% p.a. nominal
  const irr = solveRate({ timing: 'periods', periodLength: 'quarter', flows: [{ period: 0, amount: -1000 }, { period: 1, amount: 1020 }] });
  close(irr.rate, 8, 1e-9);
  const fmt = { money: (n) => n.toFixed(2), rate: (x) => `${(x * 100).toFixed(3)}%` };
  assert.equal(pvWorking(r, r.rows[0], fmt), '1000.00 ÷ (1 + 2.000%)^4');
  const t0 = presentValue({ timing: 'periods', periodLength: 'month', rate: 6, flows: [{ period: 0, amount: 5 }] });
  assert.equal(pvWorking(t0, t0.rows[0], fmt), '5.00 (at T0)');
});

test('periods: repeating cash flows go one per period; errors', () => {
  assert.deepEqual(expandPeriodFlows([{ period: 1, amount: 100, label: 'Rent', times: 3 }]).map((x) => [x.period, x.label]), [
    [1, 'Rent (1 of 3)'], [2, 'Rent (2 of 3)'], [3, 'Rent (3 of 3)'],
  ]);
  const p = (flows) => presentValue({ timing: 'periods', periodLength: 'year', rate: 5, flows });
  assert.throws(() => p([{ period: -1, amount: 1 }]), /Cash flow 1: the period must be a whole number from 0/);
  assert.throws(() => p([{ period: 1.5, amount: 1 }]), /whole number/);
  assert.throws(() => p([{ period: 1, amount: 1, times: 0 }]), /number of times/);
  assert.throws(() => presentValue({ timing: 'periods', periodLength: 'week', rate: 5, flows: [{ period: 1, amount: 1 }] }), /Unknown period length/);
});

test('simple discounting before the valuation date grows the amount at simple interest, matching its working', () => {
  const r = presentValue({ valuation: '2026-01-01', rate: 10, compounding: 'simple', flows: [{ date: '2025-01-01', amount: 100 }] });
  assert.ok(Math.abs(r.rows[0].df - 1.1) < 1e-12);
  assert.equal(r.total, 110);
  assert.equal(pvWorking(r, r.rows[0], { money: (n) => n.toFixed(2), rate: (x) => `${(x * 100).toFixed(3)}%` }), '100.00 × (1 + 10.000% × 365 ÷ 365)');
  // A long time before, at a positive rate, is fine (it used to be refused as a rate "too far below zero")
  const long = presentValue({ valuation: '2026-01-01', rate: 5, compounding: 'simple', basis: 'act/365', flows: [{ date: '1996-01-01', amount: 100 }] });
  assert.ok(long.rows[0].df > 2.4 && long.rows[0].df < 2.6);
});
