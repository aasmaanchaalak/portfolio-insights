// Portfolio return over a window (1W, 1M, 3M, YTD, 1Y, all time), shared by
// the Dashboard cards and Return Drivers. Same method as the FY YTD:
//
//   return % = Σ gain ÷ Σ value at the window start
//
// - Held stocks: shares already held at the start move by the stock's return
//   over the window (from our entry price when bought inside it); shares the
//   ledger shows were bought inside the window are measured from their cost.
// - Partial sells inside the window (ledger): sold shares from their value at
//   the start (or their cost, when bought inside it) to the sale.
// - Full exits inside the window: same, from the stock's price at the start.
// - All time: gain over cost for holdings, realised gain for exits and trims.

export interface PeriodHolding {
  code: string;
  name: string;
  value: number;               // current value
  qty: number;
  avgCost: number | null;
  currentPrice: number | null;
  ret: number | null;          // % return of shares held at the window start
  boughtInWindow: boolean;     // first bought inside the window
}
export interface PeriodBuy { code: string; date: string; quantity: number; amount: number }
export interface PeriodTrim { code: string; name?: string; date: string; quantity: number; amount: number; costBasis: number | null }
export interface PeriodExit {
  code: string;
  name: string;
  qty: number;
  exitPrice: number;
  exitDate: string;
  avgBuyPrice: number | null;
  entryDate: string | null;
  entryPrice: number | null;
  startPrice: number | null;   // price at the window start (null when unknown)
}
export interface PeriodStock { code: string; name: string; pnl: number; exited: boolean }
export interface PeriodResult { pnl: number; startValue: number; pct: number; perStock: PeriodStock[] }

export function periodReturn(
  start: string | null,        // YYYY-MM-DD; null = all time
  holdings: PeriodHolding[],
  buys: PeriodBuy[],
  trims: PeriodTrim[],
  exits: PeriodExit[],
): PeriodResult {
  const per = new Map<string, PeriodStock>();
  const add = (code: string, name: string, pnl: number, exited: boolean) => {
    const p = per.get(code);
    if (p) { p.pnl += pnl; p.exited = p.exited && exited; }
    else per.set(code, { code, name, pnl, exited });
  };
  let pnl = 0, startValue = 0;
  const held = new Map(holdings.map(h => [h.code, h]));

  if (start === null) {
    for (const h of holdings) {
      if (!h.avgCost || h.avgCost <= 0 || !h.value) continue;
      const cost = h.qty * h.avgCost;
      pnl += h.value - cost; startValue += cost;
      add(h.code, h.name, h.value - cost, false);
    }
    for (const t of trims) {
      if (t.costBasis == null || t.costBasis <= 0) continue;
      pnl += t.amount - t.costBasis; startValue += t.costBasis;
      add(t.code, held.get(t.code)?.name ?? t.name ?? t.code, t.amount - t.costBasis, !held.has(t.code));
    }
    for (const e of exits) {
      if (!e.avgBuyPrice || e.avgBuyPrice <= 0) continue;
      const cost = e.qty * e.avgBuyPrice;
      pnl += e.qty * e.exitPrice - cost; startValue += cost;
      add(e.code, e.name, e.qty * e.exitPrice - cost, true);
    }
    return { pnl, startValue, pct: startValue > 0 ? (pnl / startValue) * 100 : 0, perStock: [...per.values()] };
  }

  // Ledger buys inside the window, per stock.
  const bought = new Map<string, { qty: number; amount: number }>();
  for (const b of buys) {
    if (b.date < start) continue;
    const x = bought.get(b.code) ?? { qty: 0, amount: 0 };
    x.qty += b.quantity; x.amount += b.amount;
    bought.set(b.code, x);
  }

  for (const h of holdings) {
    const value = h.value || 0;
    let g = 0;
    const b = bought.get(h.code);
    if (b && b.qty > 0 && h.qty > 0 && value > 0) {
      const added = Math.min(b.qty, h.qty);
      const frac = added / h.qty;
      g += value * frac - b.amount * (added / b.qty);
      if (h.ret != null && frac < 1) g += value * (1 - frac) * h.ret / (100 + h.ret);
    } else if (h.ret != null) {
      g += value * h.ret / (100 + h.ret);
    }
    pnl += g;
    startValue += value - g;          // stocks without a return count at today's value
    if (g !== 0 || h.ret != null) add(h.code, h.name, g, false);
  }

  const exitStart = new Map(exits.map(e => [e.code, e.startPrice]));
  for (const t of trims) {
    if (t.date < start || !t.quantity) continue;
    const h = held.get(t.code);
    let startPrice: number | null = null;
    if (h && !h.boughtInWindow && h.ret != null && h.currentPrice) startPrice = h.currentPrice / (1 + h.ret / 100);
    else if (!h) startPrice = exitStart.get(t.code) ?? null;
    const baseline = startPrice ? t.quantity * startPrice : (t.costBasis ?? 0);
    if (baseline <= 0) continue;
    pnl += t.amount - baseline; startValue += baseline;
    add(t.code, h?.name ?? t.name ?? t.code, t.amount - baseline, !h);
  }

  for (const e of exits) {
    if (e.exitDate < start || !e.qty || !e.exitPrice) continue;
    const inWindow = !!e.entryDate && e.entryDate >= start;
    const px = inWindow ? (e.entryPrice ?? e.avgBuyPrice) : (e.startPrice ?? e.avgBuyPrice);
    if (!px || px <= 0) continue;
    const baseline = e.qty * px;
    pnl += e.qty * e.exitPrice - baseline; startValue += baseline;
    add(e.code, e.name, e.qty * e.exitPrice - baseline, true);
  }

  return { pnl, startValue, pct: startValue > 0 ? (pnl / startValue) * 100 : 0, perStock: [...per.values()] };
}
