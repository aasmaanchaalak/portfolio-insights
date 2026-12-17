'use client';

// Analysis → Exits: returns made on stocks we've sold out of (realised exits),
// optionally with partial sells from the ledger. Read-only; hidden from analysts.

import React, { useEffect, useMemo, useState } from 'react';

interface Exit {
  id: string; ticker: string; companyName: string;
  quantity: number | null; avgBuyPrice: number | null; exitPrice: number | null;
  exitDate: string | null; entryDate: string | null; entryPrice: number | null;
}
interface Trim { id: number; date: string; portfolio: string; code: string; name: string; quantity: number; amount: number; costBasis: number | null; price: number | null; priceSource: string | null }

interface Row {
  key: string; name: string; code: string; kind: 'Exit' | 'Partial sell'; account: string;
  date: string; qty: number; buyPrice: number | null; sellPrice: number | null;
  cost: number | null; proceeds: number | null; pnl: number | null; ret: number | null;
  heldDays: number | null; cagr: number | null; estimated: boolean;
}

const DAY = 24 * 60 * 60 * 1000;
const fmtQty = (v: number) => v.toLocaleString('en-IN', { maximumFractionDigits: 2 });
const fmtCur = (v: number | null) => (v == null ? '—' : '₹' + v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const fmtAmt = (v: number | null) => (v == null ? '—' : (v < 0 ? '−₹' : '₹') + Math.abs(Math.round(v)).toLocaleString('en-IN'));
const fmtPct = (v: number | null) => (v == null ? '—' : `${v >= 0 ? '+' : ''}${v.toFixed(1)}%`);
const fmtDate = (d: string) => new Date(d + 'T00:00:00').toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
const fmtHeld = (days: number | null) => (days == null ? '—' : days < 365 ? `${Math.round(days)}d` : `${(days / 365.25).toFixed(1)}y`);
const tone = (v: number | null) => (v == null ? '' : v >= 0 ? 'pos' : 'neg');

function fyStart(offset = 0): string {
  const now = new Date();
  const y = (now.getMonth() >= 3 ? now.getFullYear() : now.getFullYear() - 1) - offset;
  return `${y}-04-01`;
}

export function ExitsView() {
  const [data, setData] = useState<{ exits: Exit[]; trims: Trim[] } | null>(null);
  const [error, setError] = useState('');
  const [period, setPeriod] = useState<'all' | 'fy' | 'lastfy' | '1y'>('all');
  const [withTrims, setWithTrims] = useState(false);
  const [sort, setSort] = useState<'date' | 'pnl' | 'ret' | 'cagr'>('date');

  useEffect(() => {
    let cancelled = false;
    fetch('/api/exits')
      .then(r => (r.ok ? r.json() : Promise.reject(new Error('Failed to load exits'))))
      .then(d => { if (!cancelled) setData({ exits: d.exits || [], trims: d.trims || [] }); })
      .catch(e => { if (!cancelled) setError(e.message); });
    return () => { cancelled = true; };
  }, []);

  const rows = useMemo(() => {
    if (!data) return [];
    const [from, to] = period === 'fy' ? [fyStart(), '9999']
      : period === 'lastfy' ? [fyStart(1), fyStart()]
      : period === '1y' ? [new Date(Date.now() - 365 * DAY).toISOString().slice(0, 10), '9999']
      : ['0000', '9999'];
    const inRange = (d: string | null) => !!d && d >= from && d < to;

    const out: Row[] = [];
    for (const e of data.exits) {
      if (!inRange(e.exitDate) || !e.quantity) continue;
      const cost = e.avgBuyPrice != null ? e.quantity * e.avgBuyPrice : null;
      const proceeds = e.exitPrice != null ? e.quantity * e.exitPrice : null;
      const pnl = cost != null && proceeds != null ? proceeds - cost : null;
      const ret = pnl != null && cost ? (pnl / cost) * 100 : null;
      const heldDays = e.entryDate ? (new Date(e.exitDate!).getTime() - new Date(e.entryDate).getTime()) / DAY : null;
      const cagr = ret != null && heldDays != null && heldDays >= 365 ? (Math.pow(1 + ret / 100, 365.25 / heldDays) - 1) * 100 : null;
      out.push({
        key: `x${e.id}`, name: e.companyName || e.ticker, code: e.ticker, kind: 'Exit', account: '',
        date: e.exitDate!, qty: e.quantity, buyPrice: e.avgBuyPrice, sellPrice: e.exitPrice,
        cost, proceeds, pnl, ret, heldDays, cagr, estimated: false,
      });
    }
    if (withTrims) {
      for (const t of data.trims) {
        if (!inRange(t.date) || !t.quantity) continue;
        const pnl = t.costBasis != null ? t.amount - t.costBasis : null;
        out.push({
          key: `t${t.id}`, name: t.name || t.code, code: t.code, kind: 'Partial sell', account: t.portfolio,
          date: t.date, qty: t.quantity, buyPrice: t.costBasis != null ? t.costBasis / t.quantity : null, sellPrice: t.price,
          cost: t.costBasis, proceeds: t.amount, pnl, ret: pnl != null && t.costBasis ? (pnl / t.costBasis) * 100 : null,
          heldDays: null, cagr: null, estimated: t.priceSource === 'close' || t.priceSource === 'cost',
        });
      }
    }
    const key = (r: Row) => (sort === 'pnl' ? r.pnl : sort === 'ret' ? r.ret : sort === 'cagr' ? r.cagr : null) ?? -Infinity;
    return out.sort((a, b) => (sort === 'date' ? b.date.localeCompare(a.date) : key(b) - key(a)));
  }, [data, period, withTrims, sort]);

  const summary = useMemo(() => {
    let cost = 0, proceeds = 0, wins = 0, counted = 0;
    for (const r of rows) {
      if (r.cost == null || r.proceeds == null) continue;
      cost += r.cost; proceeds += r.proceeds; counted++;
      if (r.proceeds > r.cost) wins++;
    }
    return { cost, proceeds, pnl: proceeds - cost, ret: cost > 0 ? ((proceeds - cost) / cost) * 100 : null, wins, counted };
  }, [rows]);

  return (
    <section className="ledger-section" style={{ marginTop: 0 }}>
      <div className="ledger-head">
        <h3>Exits</h3>
        <span className="ledger-meta">
          {summary.counted} sale{summary.counted === 1 ? '' : 's'} · cost {fmtAmt(summary.cost)} · proceeds {fmtAmt(summary.proceeds)} ·
          {' '}realised <span style={{ color: summary.pnl >= 0 ? 'var(--positive)' : 'var(--negative)' }}>{fmtAmt(summary.pnl)} ({fmtPct(summary.ret)})</span>
          {summary.counted > 0 && ` · ${summary.wins} of ${summary.counted} at a profit`}
        </span>
        <div className="ledger-filters">
          <select value={period} onChange={e => setPeriod(e.target.value as any)} aria-label="Period">
            <option value="all">All time</option>
            <option value="fy">This FY</option>
            <option value="lastfy">Last FY</option>
            <option value="1y">Last 12 months</option>
          </select>
          <select value={sort} onChange={e => setSort(e.target.value as any)} aria-label="Sort">
            <option value="date">Latest first</option>
            <option value="pnl">Realised P&amp;L</option>
            <option value="ret">Return %</option>
            <option value="cagr">CAGR</option>
          </select>
          <label className="ledger-meta" style={{ display: 'flex', alignItems: 'center', gap: '0.3rem' }}>
            <input type="checkbox" checked={withTrims} onChange={e => setWithTrims(e.target.checked)} />
            Include partial sells
          </label>
        </div>
      </div>
      {error && <div className="txn-warn">{error}</div>}
      {data && rows.length === 0 && <div className="ledger-meta">No exits in this period.</div>}
      {rows.length > 0 && (
        <div className="txn-table-wrap" style={{ maxHeight: 640 }}>
          <table className="txn-table">
            <thead>
              <tr>
                <th>Stock</th>
                <th>Type</th>
                <th>Sold</th>
                <th className="r">Qty</th>
                <th className="r">Avg buy</th>
                <th className="r">Sell price</th>
                <th className="r">Cost</th>
                <th className="r">Proceeds</th>
                <th className="r">Realised P&amp;L</th>
                <th className="r">Return</th>
                <th className="r">Held</th>
                <th className="r">CAGR</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(r => (
                <tr key={r.key}>
                  <td><b>{r.name}</b> <span className="txn-code">{r.code}</span></td>
                  <td>{r.kind}{r.account ? <span className="txn-code">{r.account}</span> : null}</td>
                  <td>{fmtDate(r.date)}</td>
                  <td className="r">{fmtQty(r.qty)}</td>
                  <td className="r">{fmtCur(r.buyPrice)}</td>
                  <td className="r">{fmtCur(r.sellPrice)}{r.estimated && <span className="ledger-est" title="Sale price not in the statement: the stock's last price at upload">est.</span>}</td>
                  <td className="r">{fmtAmt(r.cost)}</td>
                  <td className="r">{fmtAmt(r.proceeds)}</td>
                  <td className={`r ${tone(r.pnl)}`}>{fmtAmt(r.pnl)}</td>
                  <td className={`r ${tone(r.ret)}`}>{fmtPct(r.ret)}</td>
                  <td className="r" title={r.heldDays == null && r.kind === 'Exit' ? 'No entry date recorded' : undefined}>{fmtHeld(r.heldDays)}</td>
                  <td className={`r ${tone(r.cagr)}`} title="Annualised; shown when held a year or more">{fmtPct(r.cagr)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      <div className="ledger-meta">
        Realised against average buy price. Exits from a complete PF upload use the stock's last price at upload as the sale price; a transactions upload gives the actual price.
      </div>
    </section>
  );
}
