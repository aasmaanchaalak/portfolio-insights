// Returns from the transaction ledger (lib/ledger.ts), shared by the client pages.

export interface LedgerTxn {
  date: string;
  portfolio?: string;
  code: string;
  kind: 'opening' | 'buy' | 'sell' | 'bonus' | 'adjust';
  quantity: number;
  amount: number;
  costBasis: number | null;
  fullExit: boolean;
}

const DAY = 24 * 60 * 60 * 1000;
const YEAR = 365.25 * DAY;

/** Annualised money-weighted return (%) of dated cash flows (− out, + in). */
export function xirr(flows: { date: number; amount: number }[]): number | null {
  if (flows.length < 2 || !flows.some(f => f.amount < 0) || !flows.some(f => f.amount > 0)) return null;
  const t0 = Math.min(...flows.map(f => f.date));
  const npv = (r: number) => flows.reduce((s, f) => s + f.amount / Math.pow(1 + r, (f.date - t0) / YEAR), 0);
  // Bisection on (-99%, 10000%): NPV falls as the rate rises for invest-then-receive flows.
  let lo = -0.99, hi = 100;
  let fLo = npv(lo), fHi = npv(hi);
  if (fLo * fHi > 0) return null;
  for (let i = 0; i < 200; i++) {
    const mid = (lo + hi) / 2;
    const fMid = npv(mid);
    if (Math.abs(fMid) < 1e-6) { lo = hi = mid; break; }
    if (fLo * fMid < 0) { hi = mid; fHi = fMid; } else { lo = mid; fLo = fMid; }
  }
  return ((lo + hi) / 2) * 100;
}

/** Ledger buys/sells (no opening rows) grouped by stock code, oldest first. */
export function groupByCode(entries: LedgerTxn[]): Map<string, LedgerTxn[]> {
  const m = new Map<string, LedgerTxn[]>();
  for (const e of entries) {
    if (e.kind !== 'buy' && e.kind !== 'sell') continue;
    const list = m.get(e.code) ?? [];
    list.push(e);
    m.set(e.code, list);
  }
  for (const list of m.values()) list.sort((a, b) => a.date.localeCompare(b.date));
  return m;
}

/**
 * Per-holding return using every dated buy and sell since the ledger started.
 * What was held before the ledger is one lump sum at its cost on the entry
 * date. Held ≥ 1 year → XIRR (annualised); under a year → simple return on
 * money put in (annualising weeks extrapolates to meaningless numbers).
 * Returns undefined when the ledger has nothing for this stock (use the old
 * method), null when it can't be worked out.
 */
export function holdingReturn(
  txns: LedgerTxn[] | undefined,
  entryDate: string | null | undefined,
  quantity: number | null | undefined,
  avgCost: number | null | undefined,
  currentPrice: number | null | undefined,
): number | null | undefined {
  if (!txns || txns.length === 0) return undefined;
  if (!quantity || quantity <= 0 || !currentPrice || currentPrice <= 0) return null;
  const now = Date.now();
  const currentCost = quantity * (avgCost ?? 0);
  let buyCost = 0, soldCost = 0;
  for (const t of txns) {
    if (t.kind === 'buy') buyCost += t.amount;
    else soldCost += t.costBasis ?? 0;
  }
  const openingCost = currentCost - buyCost + soldCost;
  const flows: { date: number; amount: number }[] = [];
  if (openingCost > Math.max(1, currentCost * 0.001)) {
    const d = entryDate ? new Date(entryDate).getTime() : NaN;
    if (isNaN(d)) return null;
    flows.push({ date: d, amount: -openingCost });
  }
  for (const t of txns) {
    const d = new Date(t.date).getTime();
    flows.push({ date: d, amount: t.kind === 'buy' ? -t.amount : t.amount });
  }
  flows.push({ date: now, amount: quantity * currentPrice });

  const first = Math.min(...flows.map(f => f.date));
  if (now - first < YEAR) {
    const out = flows.filter(f => f.amount < 0).reduce((s, f) => s - f.amount, 0);
    const back = flows.filter(f => f.amount > 0).reduce((s, f) => s + f.amount, 0);
    return out > 0 ? (back / out - 1) * 100 : null;
  }
  return xirr(flows);
}
