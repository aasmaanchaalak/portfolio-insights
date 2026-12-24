// Bonus issues and splits. Once a stock goes ex, the live price drops by the
// ratio straight away, but the broker credits the new shares a few days later
// and the Screener upload is refreshed whenever someone uploads it. Recording
// the action here adjusts everything that's still pre-bonus / pre-split:
//
// - holdings (merged, per account, F&O account): quantity × factor, avg ÷ factor,
//   for rows still at the pre-ex quantity
// - Screener price-level fields (price, 50/200 DMA) when uploaded before the ex-date
// - entry price, 1-April price, open price alerts
// - the live quote's previous close on the ex-date (so 1D % isn't −66%)
//
// and, for 45 days after the ex-date, every new holdings statement that still
// shows the pre-ex quantity is adjusted before it's saved (so the ledger sees
// one bonus entry, not a fake sale when the broker hasn't credited yet), and a
// transactions upload's BONUS / SPLIT rows for the stock are skipped.
//
// Factor: bonus a:b (a new shares for every b held) → (a + b) ÷ b.
//         split from face value a to b → a ÷ b.

import { query, queryOne } from './db';

export type ActionKind = 'bonus' | 'split';

export interface CorporateAction {
  id: number;
  stockCode: string;
  nseCode: string | null;
  bseCode: string | null;
  name: string;
  kind: ActionKind;
  ratioA: number;
  ratioB: number;
  factor: number;
  exDate: string;                    // YYYY-MM-DD
  preQty: Record<string, number>;    // '' = merged holdings, 'acct:<portfolio lower-case>' = account rows
  applied: string[];                 // what was adjusted when it was recorded
  createdBy: string | null;
  createdAt: string;
}

const WINDOW_DAYS = 45;
const EPS = 1e-6;

let ready = false;
async function ensureTable(): Promise<void> {
  if (ready) return;
  await query(`
    CREATE TABLE IF NOT EXISTS corporate_actions (
      id         SERIAL PRIMARY KEY,
      stock_code VARCHAR(50) NOT NULL,
      nse_code   VARCHAR(50),
      bse_code   VARCHAR(50),
      name       VARCHAR(255),
      kind       VARCHAR(10) NOT NULL,
      ratio_a    NUMERIC NOT NULL,
      ratio_b    NUMERIC NOT NULL,
      factor     NUMERIC NOT NULL,
      ex_date    DATE NOT NULL,
      pre_qty    JSONB NOT NULL DEFAULT '{}'::jsonb,
      applied    JSONB NOT NULL DEFAULT '[]'::jsonb,
      created_by VARCHAR(255),
      created_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    )
  `);
  ready = true;
}

const istDay = (d: Date | string | number = Date.now()) => new Date(new Date(d).getTime() + 5.5 * 3600e3).toISOString().slice(0, 10);
const addDays = (day: string, n: number) => new Date(new Date(day + 'T00:00:00Z').getTime() + n * 86400e3).toISOString().slice(0, 10);
const up = (v: any) => String(v ?? '').trim().toUpperCase();

export function factorOf(kind: ActionKind, a: number, b: number): number {
  return kind === 'bonus' ? (a + b) / b : a / b;
}

const mapRow = (r: any): CorporateAction => ({
  id: r.id, stockCode: r.stock_code, nseCode: r.nse_code, bseCode: r.bse_code, name: r.name, kind: r.kind,
  ratioA: Number(r.ratio_a), ratioB: Number(r.ratio_b), factor: Number(r.factor),
  exDate: typeof r.ex_date === 'string' ? r.ex_date.slice(0, 10) : istDay(r.ex_date),
  preQty: r.pre_qty || {}, applied: r.applied || [], createdBy: r.created_by, createdAt: r.created_at,
});

export async function listCorporateActions(): Promise<CorporateAction[]> {
  await ensureTable();
  return (await query<any>(`SELECT *, TO_CHAR(ex_date, 'YYYY-MM-DD') AS ex_date FROM corporate_actions ORDER BY ex_date DESC, id DESC`)).map(mapRow);
}

/** Actions whose 45-day window covers `day`. */
async function activeOn(day: string): Promise<CorporateAction[]> {
  await ensureTable();
  return (await query<any>(`
    SELECT *, TO_CHAR(ex_date, 'YYYY-MM-DD') AS ex_date FROM corporate_actions
    WHERE ex_date <= $1::date AND ex_date >= ($1::date - ${WINDOW_DAYS})
  `, [day])).map(mapRow);
}

const matches = (a: { nseCode: string | null; bseCode: string | null; stockCode: string }, h: any) => {
  const codes = new Set([a.stockCode, a.nseCode, a.bseCode].filter(Boolean).map(up));
  return [h?.nseCode, h?.bseCode, h?.code, h?.stock_code, h?.ticker].some(c => c && codes.has(up(c)));
};

const round = (v: number, d = 4) => Math.round(v * 10 ** d) / 10 ** d;

/** Quantity × factor and avg ÷ factor for a holding row (either field name style). */
function scaleRow(h: any, f: number) {
  if (h.quantity != null) h.quantity = round(Number(h.quantity) * f, 4);
  if (h.averageBuyPrice != null) h.averageBuyPrice = round(Number(h.averageBuyPrice) / f, 4);
}

export interface ActionInput {
  stockCode: string; nseCode: string | null; bseCode: string | null; name: string;
  kind: ActionKind; ratioA: number; ratioB: number; exDate: string;
}

/** Record a bonus / split and adjust what's still pre-ex. Returns what was changed. */
export async function addCorporateAction(input: ActionInput, by: string): Promise<CorporateAction> {
  await ensureTable();
  const f = factorOf(input.kind, input.ratioA, input.ratioB);
  if (!(f > 0) || !Number.isFinite(f) || Math.abs(f - 1) < EPS) throw new Error('Ratio gives no change');
  const a = { stockCode: input.stockCode, nseCode: input.nseCode, bseCode: input.bseCode };
  const ex = input.exDate;
  const applied: string[] = [];
  const preQty: Record<string, number> = {};
  const today = istDay();

  // Pre-ex quantities: from the last ledger statement before the ex-date when
  // there is one, else the current holdings if they were uploaded before it.
  const snap = await queryOne<any>(`SELECT mode, holdings FROM pf_ledger_snapshots WHERE as_of < $1::date ORDER BY id DESC LIMIT 1`, [ex]).catch(() => null);
  if (snap) {
    let merged = 0;
    for (const h of snap.holdings || []) {
      if (!matches(a, h)) continue;
      merged += Number(h.qty) || 0;
      if (snap.mode === 'accounts' && h.portfolio) preQty[`acct:${String(h.portfolio).toLowerCase()}`] = (preQty[`acct:${String(h.portfolio).toLowerCase()}`] ?? 0) + Number(h.qty);
    }
    if (merged > 0) preQty[''] = merged;
  }

  // Merged holdings (latest row, rewritten in place so its upload time stays).
  const gk = await queryOne<any>(`SELECT id, data, updated_at FROM gridkey_data ORDER BY updated_at DESC LIMIT 1`);
  if (gk) {
    const rows: any[] = gk.data || [];
    const preFromUpload = istDay(gk.updated_at) < ex;
    let changed = false;
    for (const h of rows) {
      if (!matches(a, h)) continue;
      const q = Number(h.quantity) || 0;
      if (preQty[''] == null && preFromUpload) preQty[''] = q;
      if (preQty[''] != null && Math.abs(q - preQty['']) < EPS) {
        const before = `${q} @ ${h.averageBuyPrice}`;
        scaleRow(h, f);
        applied.push(`Holdings: ${before} → ${h.quantity} @ ${round(h.averageBuyPrice, 2)}`);
        changed = true;
      }
    }
    if (changed) await query(`UPDATE gridkey_data SET data = $1 WHERE id = $2`, [JSON.stringify(rows), gk.id]);
  }

  // Account rows.
  const acc = await queryOne<any>(`SELECT holdings, updated_at FROM pf_account_holdings WHERE id = 1`).catch(() => null);
  if (acc?.holdings?.length) {
    const preFromUpload = istDay(acc.updated_at) < ex;
    let changed = false;
    for (const h of acc.holdings) {
      if (!matches(a, h)) continue;
      const key = `acct:${String(h.portfolio || '').toLowerCase()}`;
      const q = Number(h.quantity) || 0;
      if (preQty[key] == null && preFromUpload) preQty[key] = q;
      if (preQty[key] != null && Math.abs(q - preQty[key]) < EPS) { scaleRow(h, f); changed = true; }
    }
    if (changed) {
      await query(`UPDATE pf_account_holdings SET holdings = $1 WHERE id = 1`, [JSON.stringify(acc.holdings)]);
      applied.push('Account rows adjusted');
    }
  }

  // F&O account holdings.
  const fo = await query<any>(`SELECT portfolio, holdings, updated_at FROM fo_holdings`).catch(() => []);
  for (const r of fo) {
    if (istDay(r.updated_at) >= ex) continue;
    let changed = false;
    for (const h of r.holdings || []) if (matches(a, h)) { h.quantity = round(Number(h.quantity) * f, 4); changed = true; }
    if (changed) {
      await query(`UPDATE fo_holdings SET holdings = $1 WHERE portfolio = $2`, [JSON.stringify(r.holdings), r.portfolio]);
      applied.push(`F&O account (${r.portfolio}) quantity adjusted`);
    }
  }

  // Screener upload from before the ex-date: price-level fields.
  const pd = await queryOne<any>(`SELECT id, data, updated_at FROM portfolio_data ORDER BY updated_at DESC LIMIT 1`);
  if (pd && istDay(pd.updated_at) < ex) {
    let changed = false;
    for (const s of pd.data || []) {
      if (!matches(a, s)) continue;
      for (const k of ['currentPrice', 'dma50', 'dma200']) if (typeof s[k] === 'number') s[k] = round(s[k] / f, 2);
      changed = true;
    }
    if (changed) {
      await query(`UPDATE portfolio_data SET data = $1 WHERE id = $2`, [JSON.stringify(pd.data), pd.id]);
      applied.push('Screener price and 50/200 DMA adjusted (until the next Screener upload)');
    }
  }

  // Entry price.
  const codes = [a.stockCode, a.nseCode, a.bseCode].filter(Boolean).map(up);
  const entries = await query<any>(`SELECT stock_code, entry_price FROM stock_entry_data WHERE upper(stock_code) = ANY($1) AND entry_date < $2::date AND entry_price IS NOT NULL`, [codes, ex]).catch(() => []);
  for (const e of entries) {
    const nv = round(Number(e.entry_price) / f, 4);
    await query(`UPDATE stock_entry_data SET entry_price = $1, updated_at = NOW() WHERE stock_code = $2`, [nv, e.stock_code]);
    applied.push(`Entry price ${Number(e.entry_price)} → ${round(nv, 2)}`);
  }

  // 1-April price (when that date is before the ex-date).
  const fyY = Number(ex.slice(5, 7)) >= 4 ? Number(ex.slice(0, 4)) : Number(ex.slice(0, 4)) - 1;
  if (`${fyY}-04-01` < ex) {
    const n = await query<any>(`UPDATE fy_start_prices SET price = price / $1, updated_at = NOW() WHERE upper(ticker) = ANY($2) RETURNING ticker`, [f, codes]).catch(() => []);
    if (n.length) applied.push('1-April price adjusted');
  }

  // Open price alerts set before the ex-date.
  const pa = await query<any>(`UPDATE price_alerts SET target_price = target_price / $1 WHERE upper(stock_code) = ANY($2) AND triggered_at IS NULL AND created_at < $3::date RETURNING id`, [f, codes, ex]).catch(() => []);
  if (pa.length) applied.push(`${pa.length} price alert${pa.length === 1 ? '' : 's'} adjusted`);

  const row = await queryOne<any>(`
    INSERT INTO corporate_actions (stock_code, nse_code, bse_code, name, kind, ratio_a, ratio_b, factor, ex_date, pre_qty, applied, created_by)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12) RETURNING *, TO_CHAR(ex_date, 'YYYY-MM-DD') AS ex_date
  `, [input.stockCode, input.nseCode, input.bseCode, input.name, input.kind, input.ratioA, input.ratioB, f, ex,
      JSON.stringify(preQty), JSON.stringify(applied), by]);

  // Today's live quote on the ex-date: previous close in the new share count.
  if (ex === today) {
    const lp = await queryOne<any>(`SELECT value FROM cache WHERE key = 'live-prices:v2'`).catch(() => null);
    if (lp?.value?.prices) {
      const n = adjustQuotes(lp.value.prices, [mapRow(row)]);
      if (n) await query(`UPDATE cache SET value = $1 WHERE key = 'live-prices:v2'`, [JSON.stringify(lp.value)]);
    }
  }
  return mapRow(row);
}

/**
 * On a stock's ex-date, quotes still carry the previous close in old shares:
 * divide it by the factor and recompute the day change. Mutates `prices`
 * (keyed by lower-case code); returns how many were adjusted.
 */
export function adjustQuotes(prices: Record<string, any>, actions: CorporateAction[]): number {
  let n = 0;
  for (const act of actions) {
    for (const code of [act.nseCode, act.bseCode, act.stockCode].filter(Boolean)) {
      const q = prices[String(code).toLowerCase()];
      if (!q || q._adj === act.id || !q.prevClose || !q.time || istDay(q.time) !== act.exDate) continue;
      // Only when the previous close is clearly in old shares.
      if (q.prevClose < q.price * Math.sqrt(act.factor)) continue;
      q.prevClose = Math.round((q.prevClose / act.factor) * 100) / 100;
      q.changePct = Math.round(((q.price - q.prevClose) / q.prevClose) * 10000) / 100;
      q._adj = act.id;
      n++;
    }
  }
  return n;
}

/** Actions on their ex-date today, for the live-price refresh. */
export async function actionsExToday(): Promise<CorporateAction[]> {
  await ensureTable();
  return (await query<any>(`SELECT *, TO_CHAR(ex_date, 'YYYY-MM-DD') AS ex_date FROM corporate_actions WHERE ex_date = $1::date`, [istDay()])).map(mapRow);
}

/**
 * Adjust a new holdings statement: rows still at the pre-ex quantity of an
 * action in its window are scaled. `key` is '' for merged rows; account rows
 * use their portfolio. Mutates rows; returns how many were adjusted.
 */
export async function adjustStatement(merged: any[], accountRows: any[] | null, day = istDay()): Promise<number> {
  const acts = await activeOn(day).catch(() => [] as CorporateAction[]);
  let n = 0;
  for (const act of acts) {
    for (const h of merged) {
      if (!matches(act, h) || act.preQty[''] == null) continue;
      if (Math.abs((Number(h.quantity) || 0) - act.preQty['']) < EPS) { scaleRow(h, act.factor); n++; }
    }
    for (const h of accountRows || []) {
      const key = `acct:${String(h.portfolio || '').toLowerCase()}`;
      if (!matches(act, h) || act.preQty[key] == null) continue;
      if (Math.abs((Number(h.quantity) || 0) - act.preQty[key]) < EPS) { scaleRow(h, act.factor); n++; }
    }
  }
  return n;
}

/** Codes with an action whose ex-date is within 45 days of `date` (transactions upload: skip BONUS / SPLIT rows). */
export async function actionCodesNear(): Promise<{ codes: Set<string>; near: (code: string, date: string) => boolean }> {
  const all = await listCorporateActions().catch(() => [] as CorporateAction[]);
  const codes = new Set<string>();
  for (const a of all) for (const c of [a.stockCode, a.nseCode, a.bseCode]) if (c) codes.add(up(c));
  return {
    codes,
    near: (code: string, date: string) => all.some(a =>
      [a.stockCode, a.nseCode, a.bseCode].some(c => c && up(c) === up(code))
      && date >= addDays(a.exDate, -WINDOW_DAYS) && date <= addDays(a.exDate, WINDOW_DAYS)),
  };
}
