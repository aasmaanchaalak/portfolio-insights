'use client';

import { useEffect, useState } from 'react';
import { MAX_STRATEGIES, MAX_STRATEGY_LABEL, Strategy } from '../../types/positioning';
import { setStrategies } from './positioning/useStrategies';

// Admin → Strategy Buckets: rename, add, remove and reorder the strategies used
// in Positioning. Removing one that has stocks asks where to move them.

interface Row { key: string; id?: string; label: string }

const btn = { padding: '0.3rem 0.6rem', background: 'none', border: '1px solid var(--border-color)', borderRadius: '6px', fontSize: '0.8125rem', color: 'var(--primary-text-color)', cursor: 'pointer' } as const;

export default function StrategySettings({ onMoved }: { onMoved: (moves: Record<string, string>) => void }) {
  const [saved, setSaved] = useState<Strategy[] | null>(null);
  const [counts, setCounts] = useState<Record<string, number>>({});
  const [rows, setRows] = useState<Row[]>([]);
  const [moves, setMoves] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [msg, setMsg] = useState('');

  const apply = (d: { strategies: Strategy[]; counts?: Record<string, number> }) => {
    setSaved(d.strategies);
    setCounts(d.counts || {});
    setRows(d.strategies.map(s => ({ key: s.id, id: s.id, label: s.label })));
    setMoves({});
    setStrategies(d.strategies);
  };

  useEffect(() => {
    fetch('/api/settings/strategies')
      .then(r => { if (!r.ok) throw new Error(); return r.json(); })
      .then(apply)
      .catch(() => setMsg('Could not load the strategies. Reload the page to try again.'));
  }, []);

  const edit = (next: Row[]) => { setRows(next); setMsg(''); };
  const swap = (i: number, j: number) => {
    const next = [...rows];
    [next[i], next[j]] = [next[j], next[i]];
    edit(next);
  };

  const removed = (saved || []).filter(s => !rows.some(r => r.id === s.id));
  const toMove = removed.filter(s => counts[s.id] > 0);
  const targets = rows.filter((r): r is Row & { id: string } => !!r.id);
  const targetOf = (id: string) => (targets.some(t => t.id === moves[id]) ? moves[id] : '');
  const dirty = !!saved && (rows.length !== saved.length || rows.some((r, i) => r.id !== saved[i].id || r.label.trim() !== saved[i].label));
  const ready = dirty && rows.length > 0 && rows.every(r => r.label.trim()) && toMove.every(s => targetOf(s.id));

  const save = async () => {
    setSaving(true);
    setMsg('');
    try {
      const sent = Object.fromEntries(toMove.map(s => [s.id, targetOf(s.id)]));
      const res = await fetch('/api/settings/strategies', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ strategies: rows.map(r => ({ id: r.id, label: r.label })), moves: sent }),
      });
      const d = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(d.error || 'Failed to save');
      onMoved(sent);
      apply(d);
      setMsg('Saved ✓');
    } catch (err) {
      setMsg(err instanceof Error ? err.message : 'Failed to save');
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="admin-section" style={{ marginBottom: '2rem', padding: '1.25rem', background: 'var(--surface-color)', border: '1px solid var(--border-color)', borderRadius: '8px' }}>
      <h3 style={{ margin: '0 0 0.25rem', fontSize: '1rem', fontWeight: 600 }}>Strategy Buckets</h3>
      <p style={{ margin: '0 0 1rem', fontSize: '0.875rem', color: 'var(--secondary-text-color)' }}>
        The strategies a stock can have under Positioning. Also used in the portfolio filters and the Dashboard breakdown.
      </p>
      {saved && (
        <>
          <div style={{ display: 'flex', flexDirection: 'column', gap: '0.5rem', maxWidth: 560 }}>
            {rows.map((r, i) => (
              <div key={r.key} style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap' }}>
                <div className="firm-field" style={{ flex: '1 1 180px' }}>
                  <input type="text" aria-label="Strategy name" value={r.label} maxLength={MAX_STRATEGY_LABEL} placeholder="Strategy name" disabled={saving}
                    onChange={e => edit(rows.map(x => (x.key === r.key ? { ...x, label: e.target.value } : x)))} />
                </div>
                <span style={{ fontSize: '0.8125rem', color: 'var(--secondary-text-color)', minWidth: 62 }}>
                  {r.id ? `${counts[r.id] || 0} ${counts[r.id] === 1 ? 'stock' : 'stocks'}` : 'New'}
                </span>
                <button type="button" style={{ ...btn, opacity: i === 0 ? 0.4 : 1 }} disabled={saving || i === 0} onClick={() => swap(i, i - 1)} aria-label={`Move ${r.label} up`}>↑</button>
                <button type="button" style={{ ...btn, opacity: i === rows.length - 1 ? 0.4 : 1 }} disabled={saving || i === rows.length - 1} onClick={() => swap(i, i + 1)} aria-label={`Move ${r.label} down`}>↓</button>
                <button type="button" className="remove-btn" disabled={saving || rows.length === 1} onClick={() => edit(rows.filter(x => x.key !== r.key))}>Remove</button>
              </div>
            ))}
          </div>

          {toMove.map(s => (
            <label key={s.id} style={{ display: 'flex', alignItems: 'center', gap: '0.5rem', flexWrap: 'wrap', marginTop: '0.75rem', fontSize: '0.875rem' }}>
              Move {counts[s.id]} {counts[s.id] === 1 ? 'stock' : 'stocks'} from <strong>{s.label}</strong> to
              <select className="positioning-form-select" style={{ width: 'auto' }} value={targetOf(s.id)} disabled={saving} onChange={e => setMoves({ ...moves, [s.id]: e.target.value })}>
                <option value="">Choose…</option>
                {targets.map(t => <option key={t.id} value={t.id}>{t.label}</option>)}
              </select>
            </label>
          ))}

          <div style={{ display: 'flex', gap: '0.75rem', alignItems: 'center', flexWrap: 'wrap', marginTop: '1rem' }}>
            <button type="button" style={btn} disabled={saving || rows.length >= MAX_STRATEGIES} onClick={() => edit([...rows, { key: `new-${Date.now()}`, label: '' }])}>+ Add strategy</button>
            <button type="button" onClick={save} disabled={!ready || saving}
              style={{ padding: '0.4375rem 1rem', background: 'var(--accent-color)', color: '#fff', border: 'none', borderRadius: '6px', fontSize: '0.875rem', fontWeight: 600, cursor: ready ? 'pointer' : 'default', opacity: !ready || saving ? 0.5 : 1 }}>
              {saving ? 'Saving…' : 'Save strategies'}
            </button>
            {dirty && <button type="button" style={btn} disabled={saving} onClick={() => apply({ strategies: saved, counts })}>Cancel</button>}
          </div>
        </>
      )}
      {msg && <p style={{ margin: '0.75rem 0 0', fontSize: '0.875rem', color: msg.includes('✓') ? 'var(--success-color)' : 'var(--error-color)' }}>{msg}</p>}
    </div>
  );
}
