// Finding where a function crosses zero, for the rate solvers (IRR on the Present value tab, I/Y on the calculator):
// step along a grid of rates, and narrow down each sign change by bisection.

/**
 * Every root of f on the grid's range: each point where f is exactly 0, and each sign change narrowed by bisection.
 * Points where f isn't a finite number are skipped (and break the run, so no root is guessed across them).
 * @param {(x: number) => number} f
 * @param {number[]} grid  ascending
 * @returns {number[]}
 */
export function findRoots(f, grid) {
  const value = (x) => {
    const y = f(x);
    return Number.isFinite(y) ? y : NaN;
  };
  const roots = [];
  let prev = null;
  for (const x of grid) {
    const y = value(x);
    if (Number.isNaN(y)) {
      prev = null;
      continue;
    }
    if (y === 0) roots.push(x);
    else if (prev && prev.y !== 0 && Math.sign(prev.y) !== Math.sign(y)) {
      let [lo, hi, ylo] = [prev.x, x, prev.y];
      for (let k = 0; k < 200 && hi - lo > 1e-16; k++) {
        const mid = (lo + hi) / 2;
        const ym = value(mid);
        if (Math.sign(ym) === Math.sign(ylo)) [lo, ylo] = [mid, ym];
        else hi = mid;
      }
      roots.push((lo + hi) / 2);
    }
    prev = { x, y };
  }
  return roots;
}

/** The root closest to 0 */
export const closestToZero = (roots) => roots.reduce((best, r) => (Math.abs(r) < Math.abs(best) ? r : best));
