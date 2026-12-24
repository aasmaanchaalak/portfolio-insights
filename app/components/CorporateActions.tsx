'use client';

// PF Data → Bonus / split: record a bonus issue or split once it goes ex, so
// holdings, entry price, Screener prices and alerts are adjusted before the
// broker credits the shares (lib/corporateActions.ts).

import React, { useEffect, useState } from 'react';

interface Action {
  id: number; stockCode: string; name: string; kind: 'bonus' | 'split'; ratioA: number; ratioB: number;
  factor: number; exDate: string; applied: string[]; createdBy: string | null;
}
interface Holding { name: string; nseCode: string | null; bseCode: string | null; quantity: number }

const today = () => new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
const fmtDate = (d: string) => new Date(d + 'T00:00:00').toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' });
const ratioText = (a: Action) => (a.kind === 'bonus' ? `Bonus ${a.ratioA}:${a.ratioB}` : `Split ₹${a.ratioA} → ₹${a.ratioB}`);

export function CorporateActions() {
  const [actions, setActions] = useState<Action[]>([]);
  const [holdings, setHoldings] = useState<Holding[]>([]);
  const [code, setCode] = useState('');
  const [kind, setKind] = useState<'bonus' | 'split'>('bonus');
  const [a, setA] = useState('');
  const [b, setB] = useState('');
  const [exDate, setExDate] = useState(today());
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState<Action | null>(null);

  const load = () => fetch('/api/corporate-actions').then(r => (r.ok ? r.json() : null)).then(d => {
    if (d) { setActions(d.actions || []); setHoldings(d.holdings || []); }
  }).catch(() => {});
  useEffect(() => { load(); }, []);

  const na = Number(a), nb = Number(b);
  const factor = na > 0 && nb > 0 ? (kind === 'bonus' ? (na + nb) / nb : na / nb) : null;
  const h = holdings.find(x => (x.nseCode || x.bseCode) === code);

  const submit = async () => {
    setError(''); setDone(null);
    if (!code) return setError('Pick a stock');
    if (!factor || Math.abs(factor - 1) < 1e-9) return setError('Enter the ratio');
    setBusy(true);
    try {
      const r = await fetch('/api/corporate-actions', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ code, kind, ratioA: na, ratioB: nb, exDate }),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Failed');
      setDone(d.action);
      setCode(''); setA(''); setB('');
      load();
    } catch (e: any) { setError(e.message); } finally { setBusy(false); }
  };

  return (
    <section className="ledger-section">
      <div className="ledger-head">
        <h3>Bonus / split</h3>
        <span className="ledger-meta">Record it once the stock goes ex. Holdings, entry price, Screener price and DMAs, the 1-April price and open alerts are adjusted; statements that still show the old quantity are adjusted for 45 days, and a transactions upload's bonus rows for the stock are skipped.</span>
      </div>
      <div className="ca-form">
        <select value={code} onChange={e => setCode(e.target.value)} aria-label="Stock">
          <option value="">Stock…</option>
          {holdings.map(x => <option key={x.nseCode || x.bseCode!} value={x.nseCode || x.bseCode!}>{x.name}</option>)}
        </select>
        <select value={kind} onChange={e => setKind(e.target.value as any)} aria-label="Type">
          <option value="bonus">Bonus</option>
          <option value="split">Split</option>
        </select>
        {kind === 'bonus' ? (
          <span className="ca-ratio"><input inputMode="decimal" value={a} onChange={e => setA(e.target.value)} placeholder="2" /> new for every <input inputMode="decimal" value={b} onChange={e => setB(e.target.value)} placeholder="1" /> held</span>
        ) : (
          <span className="ca-ratio">face value ₹<input inputMode="decimal" value={a} onChange={e => setA(e.target.value)} placeholder="10" /> → ₹<input inputMode="decimal" value={b} onChange={e => setB(e.target.value)} placeholder="2" /></span>
        )}
        <label className="ca-ratio">ex-date <input type="date" value={exDate} onChange={e => setExDate(e.target.value)} /></label>
        <button type="button" className="process-btn" onClick={submit} disabled={busy}>{busy ? 'Applying…' : 'Apply'}</button>
      </div>
      {h && factor && Math.abs(factor - 1) > 1e-9 && (
        <div className="ledger-meta">{h.name}: {h.quantity.toLocaleString('en-IN')} shares → {(h.quantity * factor).toLocaleString('en-IN', { maximumFractionDigits: 2 })} (× {+factor.toFixed(4)}), if the holdings don't show it yet.</div>
      )}
      {error && <div className="txn-warn">{error}</div>}
      {done && (
        <div className="ledger-meta">
          {done.name}: {ratioText(done)} recorded.{done.applied.length ? ` ${done.applied.join(' · ')}.` : ' Nothing needed adjusting: the holdings already show it.'}
        </div>
      )}
      {actions.length > 0 && (
        <div className="txn-table-wrap" style={{ maxHeight: 260 }}>
          <table className="txn-table">
            <thead><tr><th>Ex-date</th><th>Stock</th><th>Action</th><th className="r">Factor</th><th>Adjusted when recorded</th></tr></thead>
            <tbody>
              {actions.map(x => (
                <tr key={x.id}>
                  <td>{fmtDate(x.exDate)}</td>
                  <td><b>{x.name}</b> <span className="txn-code">{x.stockCode}</span></td>
                  <td>{ratioText(x)}</td>
                  <td className="r">× {+x.factor.toFixed(4)}</td>
                  <td style={{ whiteSpace: 'normal' }}>{x.applied.join(' · ') || '—'}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}
