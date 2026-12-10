// Mortgage schedule, HK bank style:
//   - Instalments are due monthly on the drawdown day (15 Mar drawdown: 15 Apr, 15 May, ...; 31 Jan: 28/29 Feb, ...).
//   - Interest for each month = balance x rate x actual days / 365 (always 365, also in leap years), or with the
//     textbook method, balance x rate / 12 every month.
//   - The instalment is the standard equal payment at rate / 12: balance x i / (1 - (1 + i)^-months).
//     When the rate changes it is recalculated for the months left; an extra repayment keeps it unchanged, so the
//     loan simply ends sooner (and a later rate change is recalculated over that shorter time left). The last
//     instalment clears whatever is left.
//   - Rates come as a table [{effective, rate}] in % p.a. (already including any spread / cap).
import { toDay, fromDay, round2, addMonths } from './calc.js';

const YEAR_DAYS = 365;

/** Equal monthly instalment for `balance` over `months` at `annualRate` (fraction), rounded to cents */
export function instalment(balance, annualRate, months) {
  if (months <= 0) return round2(balance);
  const i = annualRate / 12;
  return round2(i === 0 ? balance / months : (balance * i) / (1 - (1 + i) ** -months));
}

/** Instalments needed to repay `balance` at `annualRate` (fraction) paying `payment` a month; Infinity if it never does */
function instalmentsLeft(balance, annualRate, payment) {
  const i = annualRate / 12;
  if (i === 0) return payment > 0 ? balance / payment : Infinity;
  const x = 1 - (balance * i) / payment;
  return payment > 0 && x > 0 ? -Math.log(x) / Math.log(1 + i) : Infinity;
}

/**
 * @param {object} input
 * @param {number} input.loan        amount borrowed (HK$)
 * @param {string} input.start       drawdown date "YYYY-MM-DD"
 * @param {number} input.years       tenor in years (months = years x 12)
 * @param {{effective: string, rate: number}[]} input.rates  rate table in % p.a.; the rate in force on a day applies
 * @param {{date: string, amount: number}[]} [input.prepayments]  extra repayments (reduce the balance on their date);
 *   those on or before the drawdown date or after the loan has ended are returned in ignoredPrepayments
 * @param {number} [input.stress]    % p.a. added to every rate (stress test)
 * @param {'actual' | 'monthly'} [input.method]  'actual' (default, HK banks): balance x rate x days / 365.
 *   'monthly' (textbook): balance x rate / 12 per month; if the balance or rate changes mid-month, that month's 1/12
 *   is shared across the parts by days.
 */
export function mortgageSchedule({ loan, start, years, rates, prepayments = [], stress = 0, method = 'actual' }) {
  if (!['actual', 'monthly'].includes(method)) throw new Error(`Unknown interest method: ${method}`);
  if (!(Number.isFinite(loan) && loan > 0)) throw new Error('Loan amount must be more than 0');
  // A tenor in whole months: years may be a fraction, e.g. 250 payments = 250 / 12 years
  const months = Math.round(years * 12);
  if (!(Math.abs(years * 12 - months) < 1e-6 && months >= 1 && months <= 600)) throw new Error('Tenor must be between 1 month and 50 years');
  if (!rates?.length) throw new Error('No mortgage rate available');
  // HIBOR plans also carry the two legs (H + margin, and the prime cap) so the schedule can show which one applied
  const table = rates
    .map((r) => ({
      day: toDay(r.effective),
      rate: (r.rate + stress) / 100,
      hLeg: r.hLeg == null ? null : (r.hLeg + stress) / 100,
      cap: r.cap == null ? null : (r.cap + stress) / 100,
    }))
    .sort((a, b) => a.day - b.day);
  const entryOn = (day) => table.filter((r) => r.day <= day).at(-1) ?? table[0];
  const rateOn = (day) => entryOn(day).rate;

  const extra = prepayments
    .map((p, i) => {
      if (!(Number.isFinite(p.amount) && p.amount > 0)) throw new Error(`Extra repayment ${i + 1}: amount must be more than 0`);
      return { day: toDay(p.date), date: p.date, amount: p.amount };
    })
    .sort((a, b) => a.day - b.day);

  const startDay = toDay(start);
  let balance = round2(loan);
  let rateUsed = rateOn(startDay);
  let payment = instalment(balance, rateUsed, months);
  const firstPayment = payment;
  const rows = [];
  let totalInterest = 0;
  let totalPaid = 0;
  let totalExtra = 0;
  // The instalment number the loan is on course to end at: the tenor, or sooner after an extra repayment
  let endMonth = months;
  const sooner = (next) => {
    if (Number.isFinite(next)) endMonth = Math.max(1, Math.min(endMonth, next));
  };

  for (let k = 1; k <= months && balance > 0.005; k++) {
    const from = toDay(addMonths(start, k - 1));
    const to = toDay(addMonths(start, k));

    // Interest over [from, to), split where the rate changes or an extra repayment lands
    const cuts = new Set([from, to]);
    for (const r of table) if (r.day > from && r.day < to) cuts.add(r.day);
    for (const p of extra) if (p.day > from && p.day < to) cuts.add(p.day);
    const points = [...cuts].sort((a, b) => a - b);
    let interest = 0;
    let extraPaid = 0;
    for (let j = 0; j < points.length - 1; j++) {
      for (const p of extra.filter((x) => x.day === points[j] && x.day > from)) {
        const amt = Math.min(p.amount, balance);
        balance = round2(balance - amt);
        extraPaid += amt;
        if (amt > 0) p.used = true;
      }
      const days = points[j + 1] - points[j];
      interest += method === 'monthly'
        ? (balance * rateOn(points[j])) / 12 * (days / (to - from))
        : (balance * rateOn(points[j]) * days) / YEAR_DAYS;
    }
    interest = round2(interest);
    // An extra repayment on the due date itself is applied after that month's instalment
    const onDueDate = extra.filter((x) => x.day === to);

    // An extra repayment this month: at the same instalment the loan now ends sooner
    if (extraPaid > 0) sooner(k - 1 + Math.ceil(instalmentsLeft(balance, rateUsed, payment) - 1e-9));

    // The rate in force on the due date sets the instalment; recalculate it when the rate has moved
    const rate = rateOn(to);
    if (rate !== rateUsed) {
      payment = instalment(balance, rate, endMonth - k + 1);
      rateUsed = rate;
    }
    const last = k === months || balance + interest <= payment;
    const pay = last ? round2(balance + interest) : payment;
    const principal = round2(pay - interest);
    balance = round2(balance - principal);

    for (const p of onDueDate) {
      const amt = Math.min(p.amount, balance);
      balance = round2(balance - amt);
      extraPaid += amt;
      if (amt > 0) {
        p.used = true;
        sooner(k + Math.ceil(instalmentsLeft(balance, rateUsed, payment) - 1e-9));
      }
    }

    totalInterest += interest;
    totalPaid += pay;
    totalExtra += extraPaid;
    const entry = entryOn(to);
    rows.push({
      no: k,
      date: fromDay(to),
      rate, // % p.a. as a fraction, in force on the due date
      ...(entry.hLeg != null && { hLeg: entry.hLeg, cap: entry.cap }), // HIBOR plans: H + margin, and P - x
      payment: pay,
      interest,
      principal,
      extra: round2(extraPaid),
      balance,
    });
  }

  const payoff = rows.at(-1);
  // The instalment in force before the last one, and the last one, which clears whatever is left: under the actual-days
  // method leap days add interest the rate ÷ 12 instalment doesn't cover, so it can be noticeably larger
  const regularPayment = rows.length > 1 ? rows.at(-2).payment : payoff?.payment ?? 0;
  // Extra repayments that never reduced the balance: on or before the drawdown date, or after the loan ended
  const ignored = extra.filter((p) => !p.used).map(({ date, amount }) => ({ date, amount }));
  return {
    loan: round2(loan),
    start,
    method,
    years,
    months,
    stress,
    firstPayment,
    firstRate: rateOn(startDay),
    rows,
    totalInterest: round2(totalInterest),
    totalPaid: round2(totalPaid + totalExtra), // instalments + extra repayments
    totalExtra: round2(totalExtra),
    monthsTaken: rows.length,
    payoffDate: payoff?.date ?? start,
    regularPayment,
    lastPayment: payoff?.payment ?? 0,
    ignoredPrepayments: ignored,
  };
}

/**
 * Everything the Mortgage tab shows: the schedule, the same loan without extra repayments (interest and months
 * saved), and the stress test.
 */
export function mortgageSummary(input, { stressAdd = 2, monthlyIncome = null } = {}) {
  const plan = mortgageSchedule(input);
  const base = input.prepayments?.length ? mortgageSchedule({ ...input, prepayments: [] }) : plan;
  const stressed = mortgageSchedule({ ...input, prepayments: [], stress: stressAdd });
  return {
    ...plan,
    interestSaved: round2(base.totalInterest - plan.totalInterest),
    monthsSaved: base.monthsTaken - plan.monthsTaken,
    stressAdd,
    stressedPayment: stressed.firstPayment,
    monthlyIncome,
    // Debt servicing ratio (DSR): first instalment / income. HK banks' usual limits: 50%, and 60% under the stress test
    dsr: monthlyIncome ? plan.firstPayment / monthlyIncome : null,
    stressedDsr: monthlyIncome ? stressed.firstPayment / monthlyIncome : null,
    dsrLimit: DSR_LIMIT,
    stressedDsrLimit: STRESSED_DSR_LIMIT,
    dsrOver: monthlyIncome ? plan.firstPayment / monthlyIncome > DSR_LIMIT : false,
    stressedDsrOver: monthlyIncome ? stressed.firstPayment / monthlyIncome > STRESSED_DSR_LIMIT : false,
  };
}
export const DSR_LIMIT = 0.5;
export const STRESSED_DSR_LIMIT = 0.6;

/**
 * Rate table for a mortgage, % p.a., oldest first.
 *   prime: P - discount, from the prime history.
 *   fixed: one rate.
 *   hibor: min(H + margin, P - capDiscount). With `start` (the drawdown date) the HIBOR leg resets on the drawdown
 *     date and every monthly due date, whichever tenor is used (1-month or 3-month HIBOR only decides which fixings
 *     `hiborHistory` holds), using the actual fixing on or before each reset date; resets after the latest fixing use
 *     `hibor`. A reset up to a week after the latest fixing (a weekend or holiday) still uses that fixing, unless
 *     `hiborOwn` says `hibor` is the user's own figure: then every reset after the latest fixing uses it.
 *     The prime cap follows prime changes.
 *     Without `start`, HIBOR is simply `hibor` throughout.
 */
export function mortgageRates({
  type, prime = [], discount = 0, fixedRate = 0,
  hibor = 0, hiborHistory = [], margin = 0, capDiscount = 0, start = null, years = 30, hiborOwn = false,
}) {
  const primeAsc = [...prime].sort((a, b) => a.effective.localeCompare(b.effective));
  if (type === 'fixed') return [{ effective: '1900-01-01', rate: fixedRate }];
  if (!primeAsc.length) throw new Error('No prime rate history available');
  if (type === 'prime') return primeAsc.map((p) => ({ effective: p.effective, rate: p.rate - discount }));
  if (type !== 'hibor') throw new Error(`Unknown mortgage rate type: ${type}`);
  if (!start) {
    return primeAsc.map((p) => ({ effective: p.effective, rate: Math.min(hibor + margin, p.rate - capDiscount) }));
  }

  const hist = [...hiborHistory].sort((a, b) => a.effective.localeCompare(b.effective));
  const lastFixing = hist.at(-1)?.effective;
  const inForce = (list, iso) => list.filter((x) => x.effective <= iso).at(-1) ?? list[0];
  // HIBOR for a reset date: the latest actual fixing on or before it, if the history reaches that date (a fixing up
  // to a week earlier covers weekends and holidays); otherwise the assumed future rate
  const grace = hiborOwn ? 0 : 7;
  const hiborAt = (iso) => (lastFixing && toDay(iso) - toDay(lastFixing) <= grace ? inForce(hist, iso).rate : hibor);

  const end = addMonths(start, Math.round(years * 12));
  const resets = [];
  for (let k = 0; ; k++) {
    const d = addMonths(start, k); // drawdown and every monthly due date
    if (d > end) break;
    resets.push(d);
  }
  const primeDates = primeAsc.map((p) => p.effective).filter((d) => d > start && d <= end);
  const points = [...new Set([...resets, ...primeDates])].sort();
  return points.map((d) => {
    const reset = resets.filter((r) => r <= d).at(-1);
    const hLeg = hiborAt(reset) + margin;
    const cap = inForce(primeAsc, d).rate - capDiscount;
    return { effective: d, rate: Math.min(hLeg, cap), hLeg, cap };
  });
}

/**
 * Yearly totals of a schedule: loan year 1 = instalments 1-12, and so on.
 * @returns {{year: number, from: string, to: string, count: number, paid: number, interest: number, principal: number, extra: number, balance: number}[]}
 */
export function yearlySummary(rows) {
  const years = [];
  for (const r of rows) {
    const y = Math.ceil(r.no / 12);
    let yr = years[y - 1];
    if (!yr) yr = years[y - 1] = { year: y, from: r.date, to: r.date, count: 0, paid: 0, interest: 0, principal: 0, extra: 0, balance: 0 };
    yr.to = r.date;
    yr.count += 1;
    yr.paid = round2(yr.paid + r.payment);
    yr.interest = round2(yr.interest + r.interest);
    yr.principal = round2(yr.principal + r.principal);
    yr.extra = round2(yr.extra + r.extra);
    yr.balance = r.balance;
  }
  return years;
}

/**
 * Effective annual rate after a cash rebate: the monthly rate i at which the instalments (and extra repayments),
 * discounted monthly, equal what the borrower received, i.e. the loan plus the cash rebate; returned as i x 12 (a
 * fraction). Found by bisection.
 */
export function effectiveRate(loan, rebate, rows) {
  const received = loan + rebate;
  const pv = (i) => rows.reduce((sum, r) => sum + (r.payment + r.extra) / (1 + i) ** r.no, 0);
  let lo = 0;
  let hi = 1;
  if (pv(lo) <= received) return 0; // paying back no more than received: nothing to earn
  for (let n = 0; n < 200; n++) {
    const mid = (lo + hi) / 2;
    if (pv(mid) > received) lo = mid;
    else hi = mid;
  }
  return ((lo + hi) / 2) * 12;
}

/** Cash rebate in HK$: a percentage of the loan, to the cent */
export const rebateAmount = (loan, pct) => round2((loan * pct) / 100);

/**
 * The same loan under several plans. plans: [{ key, rates, rebatePct }], base: the mortgageSchedule input without
 * rates. Returns each plan's instalment, totals, cash rebate, net cost (interest - rebate) and effective rate.
 */
export function comparePlans(base, plans) {
  return plans.map(({ key, rates, rebatePct = 0 }) => {
    const s = mortgageSchedule({ ...base, rates });
    const rebate = rebateAmount(s.loan, rebatePct);
    return {
      key,
      firstRate: s.firstRate,
      firstPayment: s.firstPayment,
      totalInterest: s.totalInterest,
      totalPaid: s.totalPaid,
      payoffDate: s.payoffDate,
      monthsTaken: s.monthsTaken,
      rebatePct,
      rebate,
      netCost: round2(s.totalInterest - rebate),
      effectiveRate: effectiveRate(s.loan, rebate, s.rows),
    };
  });
}

/** Each HIBOR fixing date: the lower of HIBOR + its spread and prime + its spread (prime rates newest first) */
export function mortgageLine(hiborRates, primeRates, hiborSpread, primeSpread, tenorName) {
  const out = [];
  for (const h of hiborRates) {
    const p = primeRates.find((r) => r.effective <= h.effective)?.rate;
    if (p === undefined) continue;
    const hLeg = h.rate + hiborSpread;
    const pLeg = p + primeSpread;
    out.push(hLeg <= pLeg
      ? { effective: h.effective, rate: hLeg, note: `${tenorName} HIBOR${hiborSpread ? ` ${hiborSpread > 0 ? '+' : '−'} ${Math.abs(hiborSpread).toFixed(2)}%` : ''}` }
      : { effective: h.effective, rate: pLeg, note: `prime${primeSpread ? ` ${primeSpread > 0 ? '+' : '−'} ${Math.abs(primeSpread).toFixed(2)}%` : ''}, the cap` });
  }
  return out;
}
