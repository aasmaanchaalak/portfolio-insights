'use client';

// PF Data → Ledger: the transactions worked out from daily holdings
// statements (lib/ledger.ts). Read-only.

import React, { useEffect, useMemo, useState } from 'react';

interface Entry {
  id: number; date: string; portfolio: string; code: string; name: string;
  kind: 'opening' | 'buy' | 'sell' | 'bonus' | 'adjust';
  quantity: number; price: number | null; priceSource: string | null; amount: number;
  costBasis: number | null; realisedPnl: number | null; qtyAfter: number; avgAfter: number | null; fullExit: boolean;
}
interface Snap { asOf: string; marketValue: number; netFlow: number }

const KIND_LABEL: Record<Entry['kind'], string> = {
  opening: 'Opening', buy: 'Buy', sell: 'Sell', bonus: 'Bonus / split', adjust: 'Cost adjustment',
};
const fmtQty = (v: number) => v.toLocaleString('en-IN', { maximumFractionDigits: 2 });
const fmtCur = (v: number | null) => (v == null ? '—' : '₹' + v.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));
const fmtAmt = (v: number | null) => (v == null ? '—' : '₹' + Math.round(v).toLocaleString('en-IN'));
const fmtDate = (d: string) => new Date(d + 'T00:00:00').toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });

export function LedgerTable() {
  const [entries, setEntries] = useState<Entry[] | null>(null);
  const [snaps, setSnaps] = useState<Snap[]>([]);
  const [start, setStart] = useState<string | null>(null);
  const [kind, setKind] = useState<'trades' | Entry['kind']>('trades');
  const [error, setError] = useState('');

  useEffect(() => {
    let cancelled = false;
    fetch('/api/ledger')
      .then(r => (r.ok ? r.json() : Promise.reject(new Error('Failed to load ledger'))))
      .then(d => { if (!cancelled) { setEntries(d.entries || []); setSnaps(d.snapshots || []); setStart(d.start); } })
      .catch(e => { if (!cancelled) setError(e.message); });
    return () => { cancelled = true; };
  }, []);

  const rows = useMemo(() => (entries || []).filter(e =>
    kind === 'trades' ? e.kind === 'buy' || e.kind === 'sell' || e.kind === 'bonus' : e.kind === kind
  ).slice(0, 500), [entries, kind]);

  const totals = useMemo(() => {
    let bought = 0, sold = 0, realised = 0;
    for (const e of entries || []) {
      if (e.kind === 'buy') bought += e.amount;
      if (e.kind === 'sell') { sold += e.amount; realised += e.realisedPnl ?? 0; }
    }
    return { bought, sold, realised };
  }, [entries]);

  const multiAccount = (entries || []).some(e => e.portfolio);

  return (
    <section className="ledger-section">
      <div className="ledger-head">
        <h3>Ledger</h3>
        <span className="ledger-meta">
          {start
            ? `From daily holdings statements since ${fmtDate(start)} · ${snaps.length} statement${snaps.length === 1 ? '' : 's'} · bought ${fmtAmt(totals.bought)} · sold ${fmtAmt(totals.sold)} · realised ${fmtAmt(totals.realised)}`
            : 'Starts with the next complete PF upload: that statement is the opening balance, and each later one is compared with the one before.'}
        </span>
        <div className="ledger-filters">
          <select value={kind} onChange={e => setKind(e.target.value as any)} aria-label="Entry type">
            <option value="trades">Buys, sells, bonus</option>
            <option value="buy">Buys</option>
            <option value="sell">Sells</option>
            <option value="bonus">Bonus / split</option>
            <option value="adjust">Cost adjustments</option>
          </select>
        </div>
      </div>
      {error && <div className="txn-warn">{error}</div>}
      {entries && rows.length === 0 && start && <div className="ledger-meta">No entries of this type yet.</div>}
      {rows.length > 0 && (
        <div className="txn-table-wrap">
          <table className="txn-table">
            <thead>
              <tr>
                <th>Date</th>
                {multiAccount && <th>Account</th>}
                <th>Stock</th>
                <th>Type</th>
                <th className="r">Qty</th>
                <th className="r">Price</th>
                <th className="r">Amount</th>
                <th className="r">Realised P&amp;L</th>
                <th className="r">Qty after</th>
                <th className="r">Avg after</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(e => (
                <tr key={e.id}>
                  <td>{fmtDate(e.date)}</td>
                  {multiAccount && <td>{e.portfolio || '—'}</td>}
                  <td><b>{e.name}</b> <span className="txn-code">{e.code}</span></td>
                  <td>{KIND_LABEL[e.kind]}{e.fullExit ? ' (exit)' : ''}</td>
                  <td className="r">{e.kind === 'adjust' ? '—' : fmtQty(e.quantity)}</td>
                  <td className="r">
                    {e.kind === 'bonus' || e.kind === 'adjust' ? '—' : fmtCur(e.price)}
                    {e.kind === 'sell' && e.priceSource === 'close' && <span className="ledger-est" title="Sale price not in the statement: the stock's last price at upload">est.</span>}
                    {e.kind === 'sell' && e.priceSource === 'cost' && <span className="ledger-est" title="No price available: sold at cost">at cost</span>}
                  </td>
                  <td className="r">{e.kind === 'adjust' ? `${(e.costBasis ?? 0) >= 0 ? '+' : ''}${fmtAmt(e.costBasis)} cost` : e.kind === 'bonus' ? '—' : fmtAmt(e.amount)}</td>
                  <td className={`r ${e.realisedPnl == null ? '' : e.realisedPnl >= 0 ? 'pos' : 'neg'}`}>{e.kind === 'sell' ? fmtAmt(e.realisedPnl) : ''}</td>
                  <td className="r">{fmtQty(e.qtyAfter)}</td>
                  <td className="r">{fmtCur(e.avgAfter)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
