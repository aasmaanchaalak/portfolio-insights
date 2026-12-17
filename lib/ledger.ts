// Transaction ledger, built from the daily holdings statement. No backfill:
// the first statement saved after this went live is the opening balance, and
// every later statement is compared with the one before it. Changes between
// two statements become ledger entries, per account when the statement has
// account rows (else for the combined holdings):
//
// - quantity up, cost up        → buy at the implied price (Δcost ÷ Δqty, so
//                                  brokerage in the broker's cost is included)
// - quantity up, cost unchanged → bonus / split (no cash)
// - quantity down               → sell. Cost removed is the broker's own drop
//                                  in cost (weighted average or whatever it
//                                  uses); the sale price is the transactions
//                                  upload's actual price when known, else the
//                                  stock's last price at upload (flagged), else cost
// - quantity same, cost changed → cost adjustment (no cash)
//
// A sale and buy-back of the same stock between two statements nets out. A
// statement uploaded again on the same day replaces that day's entries.
// Dividends are left out. Each statement also stores the portfolio's market
// value and net flow (buys − sells), so returns between statements are
// time-weighted: r = (V_t − flow_t) ÷ V_{t−1} − 1.

import { query, queryOne } from './db';

export interface LedgerHolding {
  portfolio: string;        // '' = combined holdings (no account rows)
  code: string;
  nseCode: string | null;
  bseCode: string | null;
  name: string;
  qty: number;
  avg: number | null;
}

export type LedgerKind = 'opening' | 'buy' | 'sell' | 'bonus' | 'adjust';

export interface LedgerEntry {
  id: number;
  snapshotId: number;
  date: string;             // YYYY-MM-DD
  portfolio: string;
  code: string;
  nseCode: string | null;
  bseCode: string | null;
  name: string;
  kind: LedgerKind;
  quantity: number;         // shares moved (always ≥ 0)
  price: number | null;     // per share: implied buy price, sale price, opening avg
  priceSource: 'implied' | 'transactions' | 'close' | 'cost' | null;
  amount: number;           // cash: buy cost (opening: cost held), sale proceeds; 0 otherwise
  costBasis: number | null; // sells: cost removed; adjust: change in cost
  realisedPnl: number | null;
  qtyAfter: number;
  avgAfter: number | null;
  fullExit: boolean;        // sell that leaves no shares of the stock in any account
}

export interface LedgerSnapshot {
  id: number;
  asOf: string;
  mode: 'accounts' | 'combined';
  marketValue: number;
  netFlow: number;
  createdAt: string;
}

let ready = false;
async function ensureTables(): Promise<void> {
  if (ready) return;
  await query(`
    CREATE TABLE IF NOT EXISTS pf_ledger_snapshots (
      id           SERIAL PRIMARY KEY,
      as_of        DATE NOT NULL,
      mode         VARCHAR(10) NOT NULL,
      holdings     JSONB NOT NULL,
      market_value NUMERIC NOT NULL DEFAULT 0,
      net_flow     NUMERIC NOT NULL DEFAULT 0,
      source       VARCHAR(15) NOT NULL DEFAULT 'statement',
      created_by   VARCHAR(255),
      created_at   TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    )
  `);
  await query(`
    CREATE TABLE IF NOT EXISTS pf_ledger (
      id            SERIAL PRIMARY KEY,
      snapshot_id   INTEGER NOT NULL REFERENCES pf_ledger_snapshots(id) ON DELETE CASCADE,
      txn_date      DATE NOT NULL,
      portfolio     VARCHAR(255) NOT NULL DEFAULT '',
      stock_code    VARCHAR(50) NOT NULL,
      nse_code      VARCHAR(50),
      bse_code      VARCHAR(50),
      name          VARCHAR(255),
      kind          VARCHAR(10) NOT NULL,
      quantity      NUMERIC NOT NULL,
      price         NUMERIC,
      price_source  VARCHAR(15),
      amount        NUMERIC NOT NULL DEFAULT 0,
      cost_basis    NUMERIC,
      realised_pnl  NUMERIC,
      qty_after     NUMERIC NOT NULL,
      avg_after     NUMERIC,
      full_exit     BOOLEAN NOT NULL DEFAULT FALSE
    )
  `);
  await query(`CREATE INDEX IF NOT EXISTS pf_ledger_code_idx ON pf_ledger (stock_code, txn_date)`);
  ready = true;
}

const EPS = 1e-6;
const keyOf = (h: { portfolio: string; code: string }) => `${h.portfolio.toLowerCase()}|${h.code}`;

/** Merge account rows into one row per stock. */
function combine(rows: LedgerHolding[]): LedgerHolding[] {
  const m = new Map<string, LedgerHolding & { cost: number }>();
  for (const r of rows) {
    const c = m.get(r.code);
    const cost = r.qty * (r.avg ?? 0);
    if (c) { c.qty += r.qty; c.cost += cost; }
    else m.set(r.code, { ...r, portfolio: '', cost });
  }
  return [...m.values()].map(({ cost, ...r }) => ({ ...r, avg: r.qty > 0 ? cost / r.qty : null }));
}

export interface LedgerRecordInput {
  holdings: LedgerHolding[];
  mode: 'accounts' | 'combined';
  prices: Record<string, number>;   // last price per code (NSE and BSE keys)
  sellHints?: Record<string, { date: string; price: number | null }>;  // from a transactions upload
  asOf: string;                     // statement date, YYYY-MM-DD (IST)
  source: 'statement' | 'transactions';
  by: string;
}

/**
 * Record a holdings statement: entries for what changed since the last one
 * (opening entries the first time), plus the statement itself.
 */
export async function recordLedger(input: LedgerRecordInput): Promise<{ entries: number; opening: boolean }> {
  await ensureTables();
  const { prices, sellHints = {}, asOf, by } = input;
  const priceOf = (h: { nseCode: string | null; bseCode: string | null; code: string }) =>
    prices[String(h.nseCode || '').toUpperCase()] ?? prices[String(h.bseCode || '').toUpperCase()] ?? prices[h.code.toUpperCase()] ?? null;

  const cur = input.holdings.filter(h => h.code && h.qty > EPS);
  // A statement uploaded again the same day (a corrected file) replaces that
  // day's statement and its entries instead of being compared with it.
  let prev = await queryOne<any>(`SELECT id, mode, holdings, source, TO_CHAR(as_of, 'YYYY-MM-DD') AS as_of FROM pf_ledger_snapshots ORDER BY id DESC LIMIT 1`);
  if (prev && input.source === 'statement' && prev.source === 'statement' && prev.as_of === asOf) {
    await query(`DELETE FROM pf_ledger_snapshots WHERE id = $1`, [prev.id]);
    prev = await queryOne<any>(`SELECT id, mode, holdings, source, TO_CHAR(as_of, 'YYYY-MM-DD') AS as_of FROM pf_ledger_snapshots ORDER BY id DESC LIMIT 1`);
  }

  // Compare like with like: if either statement lacks account rows, compare
  // combined. The statement itself is stored as it came (with its own mode).
  let curRows = cur;
  let prevRows: LedgerHolding[] | null = prev ? (prev.holdings as LedgerHolding[]) : null;
  if (prevRows && prev.mode !== input.mode) {
    curRows = combine(cur);
    prevRows = combine(prevRows);
  } else if (input.mode === 'combined') {
    curRows = combine(cur);
  }

  type Row = Omit<LedgerEntry, 'id' | 'snapshotId'>;
  const entries: Row[] = [];
  const base = (h: LedgerHolding) => ({ portfolio: h.portfolio, code: h.code, nseCode: h.nseCode, bseCode: h.bseCode, name: h.name });
  const remaining = new Map<string, number>();     // combined qty left per stock
  for (const h of curRows) remaining.set(h.code, (remaining.get(h.code) ?? 0) + h.qty);

  if (!prevRows) {
    for (const h of curRows) {
      entries.push({
        ...base(h), date: asOf, kind: 'opening', quantity: h.qty, price: h.avg, priceSource: h.avg != null ? 'cost' : null,
        amount: h.qty * (h.avg ?? 0), costBasis: null, realisedPnl: null, qtyAfter: h.qty, avgAfter: h.avg, fullExit: false,
      });
    }
  } else {
    const before = new Map(prevRows.filter(h => h.code).map(h => [keyOf(h), h]));
    const after = new Map(curRows.map(h => [keyOf(h), h]));
    for (const k of new Set([...before.keys(), ...after.keys()])) {
      const o = before.get(k), n = after.get(k);
      const h = (n ?? o)!;
      const qo = o?.qty ?? 0, co = qo * (o?.avg ?? 0);
      const qn = n?.qty ?? 0, cn = qn * (n?.avg ?? 0);
      const dq = qn - qo;
      const common = { ...base(h), name: n?.name || o?.name || h.code, qtyAfter: qn, avgAfter: qn > EPS ? (n?.avg ?? null) : null };

      if (Math.abs(dq) < EPS) {
        const dc = cn - co;
        if (qn > EPS && Math.abs(dc) > Math.max(1, co * 1e-4)) {
          entries.push({ ...common, date: asOf, kind: 'adjust', quantity: 0, price: null, priceSource: null, amount: 0, costBasis: dc, realisedPnl: null, fullExit: false });
        }
        continue;
      }
      if (dq > 0) {
        const dc = cn - co;
        // Cost unchanged (within 0.5%) on an existing holding → bonus / split.
        if ((qo > EPS && Math.abs(dc) <= Math.max(1, co * 0.005)) || dc <= 0) {
          entries.push({ ...common, date: asOf, kind: 'bonus', quantity: dq, price: 0, priceSource: null, amount: 0, costBasis: null, realisedPnl: null, fullExit: false });
        } else {
          entries.push({ ...common, date: asOf, kind: 'buy', quantity: dq, price: dc / dq, priceSource: 'implied', amount: dc, costBasis: null, realisedPnl: null, fullExit: false });
        }
        continue;
      }
      // Sell.
      const sold = -dq;
      const avgCostOut = qo > EPS ? (co / qo) * sold : 0;
      const brokerOut = co - cn;
      const costOut = qn <= EPS ? co : (brokerOut >= 0 && brokerOut <= co ? brokerOut : avgCostOut);
      const hint = sellHints[h.code] ?? (h.nseCode ? sellHints[h.nseCode] : undefined) ?? (h.bseCode ? sellHints[h.bseCode] : undefined);
      const close = priceOf(h);
      const [price, priceSource] = hint?.price != null && hint.price > 0
        ? [hint.price, 'transactions' as const]
        : close != null && close > 0 ? [close, 'close' as const]
        : [qo > EPS ? co / qo : null, 'cost' as const];
      const amount = sold * (price ?? 0);
      entries.push({
        ...common, date: hint?.date ?? asOf, kind: 'sell', quantity: sold, price, priceSource, amount,
        costBasis: costOut, realisedPnl: price != null ? amount - costOut : null,
        fullExit: (remaining.get(h.code) ?? 0) <= EPS,
      });
    }
  }

  let marketValue = 0;
  for (const h of curRows) marketValue += h.qty * (priceOf(h) ?? h.avg ?? 0);
  const netFlow = prevRows
    ? entries.reduce((s, e) => s + (e.kind === 'buy' ? e.amount : e.kind === 'sell' ? -e.amount : 0), 0)
    : 0;

  const snap = await queryOne<any>(`
    INSERT INTO pf_ledger_snapshots (as_of, mode, holdings, market_value, net_flow, source, created_by)
    VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id
  `, [asOf, input.mode, JSON.stringify(input.mode === 'combined' ? combine(cur) : cur), marketValue, netFlow, input.source, by]);

  for (const e of entries) {
    await query(`
      INSERT INTO pf_ledger (snapshot_id, txn_date, portfolio, stock_code, nse_code, bse_code, name, kind, quantity, price, price_source,
                             amount, cost_basis, realised_pnl, qty_after, avg_after, full_exit)
      VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17)
    `, [snap.id, e.date, e.portfolio, e.code, e.nseCode, e.bseCode, e.name, e.kind, e.quantity, e.price, e.priceSource,
        e.amount, e.costBasis, e.realisedPnl, e.qtyAfter, e.avgAfter, e.fullExit]);
  }
  return { entries: entries.length, opening: !prevRows };
}

const num = (v: any) => (v == null ? null : Number(v));

export async function getLedgerEntries(opts: { since?: string; includeOpening?: boolean } = {}): Promise<LedgerEntry[]> {
  await ensureTables();
  const rows = await query<any>(`
    SELECT id, snapshot_id, TO_CHAR(txn_date, 'YYYY-MM-DD') AS txn_date, portfolio, stock_code, nse_code, bse_code, name, kind,
           quantity, price, price_source, amount, cost_basis, realised_pnl, qty_after, avg_after, full_exit
    FROM pf_ledger
    WHERE ($1::date IS NULL OR txn_date >= $1::date) AND ($2::boolean OR kind <> 'opening')
    ORDER BY txn_date DESC, id DESC
  `, [opts.since ?? null, !!opts.includeOpening]);
  return rows.map(r => ({
    id: r.id, snapshotId: r.snapshot_id, date: r.txn_date, portfolio: r.portfolio, code: r.stock_code,
    nseCode: r.nse_code, bseCode: r.bse_code, name: r.name, kind: r.kind,
    quantity: Number(r.quantity), price: num(r.price), priceSource: r.price_source, amount: Number(r.amount),
    costBasis: num(r.cost_basis), realisedPnl: num(r.realised_pnl), qtyAfter: Number(r.qty_after), avgAfter: num(r.avg_after),
    fullExit: !!r.full_exit,
  }));
}

export async function getLedgerSnapshots(): Promise<LedgerSnapshot[]> {
  await ensureTables();
  const rows = await query<any>(`
    SELECT id, TO_CHAR(as_of, 'YYYY-MM-DD') AS as_of, mode, market_value, net_flow, created_at
    FROM pf_ledger_snapshots ORDER BY id
  `);
  return rows.map(r => ({ id: r.id, asOf: r.as_of, mode: r.mode, marketValue: Number(r.market_value), netFlow: Number(r.net_flow), createdAt: r.created_at }));
}

/**
 * Time-weighted index per statement date (first statement = 1), chaining
 * (V_t − flow_t) ÷ V_{t−1}. Several statements on one day: the day's last wins.
 * Holds no amounts, so it's safe to show to analysts.
 */
export function twrIndex(snaps: LedgerSnapshot[]): { date: string; index: number }[] {
  const out: { date: string; index: number }[] = [];
  let idx = 1;
  let prevV: number | null = null;
  for (const s of snaps) {
    if (prevV != null && prevV > 0) idx *= (s.marketValue - s.netFlow) / prevV;
    prevV = s.marketValue;
    if (out.length && out[out.length - 1].date === s.asOf) out[out.length - 1].index = idx;
    else out.push({ date: s.asOf, index: idx });
  }
  return out;
}
