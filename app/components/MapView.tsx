'use client';

// Analysis → Map: headquarters and plants of our investments on India's map.
// The map is plain SVG from public/maps/india-states.json (state outlines,
// pre-projected; India's outer boundary as per datameet / Survey of India).
// Locations come from /api/locations; cities are searched in
// public/maps/india-cities.json (GeoNames, towns of 5,000+), or a point can be
// picked on the map.

import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';

type Segment = 'public' | 'private';
type Kind = 'hq' | 'plant' | 'office' | 'rnd' | 'warehouse';
interface Loc {
  id: number; company: string; segment: Segment; code: string | null; kind: Kind; label: string | null;
  city: string | null; state: string | null; lat: number; lng: number;
}
interface Geo { width: number; height: number; proj: { lat0: number; minx: number; miny: number; scale: number }; states: { name: string; d: string }[] }
type City = [string, string, number, number]; // name, state, lat, lng

const SEG_LABEL: Record<Segment, string> = { public: 'Public', private: 'Private' };
const SEG_COLOR: Record<Segment, string> = { public: '#2563eb', private: '#d97706' };
const KIND_LABEL: Record<Kind, string> = { hq: 'HQ', plant: 'Plant', office: 'Office', rnd: 'R&D', warehouse: 'Warehouse' };
const SEGMENTS: Segment[] = ['public', 'private'];
const KINDS: Kind[] = ['hq', 'plant', 'office', 'rnd', 'warehouse'];

// Old / common names → the name in the city list.
const ALIASES: Record<string, string> = {
  bangalore: 'Bengaluru', mysore: 'Mysuru', bombay: 'Mumbai', madras: 'Chennai', calcutta: 'Kolkata',
  gurgaon: 'Gurugram', poona: 'Pune', baroda: 'Vadodara', trivandrum: 'Thiruvananthapuram', cochin: 'Kochi',
  vizag: 'Visakhapatnam', mangalore: 'Mangaluru', belgaum: 'Belagavi', hubli: 'Hubballi', gulbarga: 'Kalaburagi',
  pondicherry: 'Puducherry', allahabad: 'Prayagraj', benares: 'Varanasi', banaras: 'Varanasi', shimoga: 'Shivamogga',
  tumkur: 'Tumakuru', bellary: 'Ballari', calicut: 'Kozhikode', trichy: 'Tiruchirappalli', vellore: 'Vellore',
};

const EMPTY_FORM = { id: null as number | null, company: '', segment: 'public' as Segment, code: '', kind: 'hq' as Kind, label: '', city: '', state: '', lat: null as number | null, lng: null as number | null };

export function MapView() {
  const [geo, setGeo] = useState<Geo | null>(null);
  const [cities, setCities] = useState<City[]>([]);
  const [locs, setLocs] = useState<Loc[]>([]);
  const [companies, setCompanies] = useState<{ name: string; code: string | null; segment: Segment }[]>([]);
  const [error, setError] = useState('');
  const [segOn, setSegOn] = useState<Set<Segment>>(new Set(SEGMENTS));
  const [kindOn, setKindOn] = useState<Set<Kind>>(new Set(KINDS));
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  // Pin popover: follows hover; a click on a pin with several locations keeps it open (scrollable).
  const [pop, setPop] = useState<{ x: number; y: number; items: Loc[]; pinned: boolean } | null>(null);
  const [popPos, setPopPos] = useState<{ left: number; top: number } | null>(null);
  const wrapRef = useRef<HTMLDivElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  const lastMoved = useRef(false);
  const anim = useRef<number | null>(null);
  const [form, setForm] = useState<typeof EMPTY_FORM | null>(null);
  const [cityQuery, setCityQuery] = useState('');
  const [picking, setPicking] = useState(false);
  const [saving, setSaving] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState<number | null>(null);
  // View box for zoom / pan: [x, y, w, h].
  const [vb, setVb] = useState<[number, number, number, number] | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const drag = useRef<{ x: number; y: number; vb: [number, number, number, number]; moved: boolean } | null>(null);

  useEffect(() => {
    fetch('/maps/india-states.json').then(r => r.json()).then((g: Geo) => { setGeo(g); setVb([0, 0, g.width, g.height]); }).catch(() => setError('Could not load the map'));
    fetch('/maps/india-cities.json').then(r => r.json()).then(setCities).catch(() => {});
    load();
  }, []);

  const load = () => fetch('/api/locations')
    .then(r => (r.ok ? r.json() : Promise.reject(new Error('Failed to load locations'))))
    .then(d => { setLocs(d.locations || []); setCompanies(d.companies || []); })
    .catch(e => setError(e.message));

  // ---- projection (same as scripts that built india-states.json) ----
  const project = (lat: number, lng: number): [number, number] => {
    const p = geo!.proj, k = Math.cos((p.lat0 * Math.PI) / 180);
    return [(lng * k - p.minx) * p.scale, (-lat - p.miny) * p.scale];
  };
  const unproject = (x: number, y: number): [number, number] => {
    const p = geo!.proj, k = Math.cos((p.lat0 * Math.PI) / 180);
    return [-(y / p.scale + p.miny), (x / p.scale + p.minx) / k];
  };
  const svgPoint = (e: { clientX: number; clientY: number }): [number, number] | null => {
    const svg = svgRef.current, m = svg?.getScreenCTM();
    if (!svg || !m) return null;
    const pt = svg.createSVGPoint(); pt.x = e.clientX; pt.y = e.clientY;
    const p = pt.matrixTransform(m.inverse());
    return [p.x, p.y];
  };

  // ---- filtering and grouping ----
  const q = search.trim().toLowerCase();
  const visible = useMemo(() => locs.filter(l => segOn.has(l.segment) && kindOn.has(l.kind)
    && (!q || l.company.toLowerCase().includes(q) || (l.city || '').toLowerCase().includes(q) || (l.state || '').toLowerCase().includes(q))),
  [locs, segOn, kindOn, q]);

  const groups = useMemo(() => {
    const m = new Map<string, Loc[]>();
    for (const l of visible) {
      const k = `${l.lat.toFixed(2)},${l.lng.toFixed(2)}`;
      m.set(k, [...(m.get(k) ?? []), l]);
    }
    return [...m.values()];
  }, [visible]);

  const byCompany = useMemo(() => {
    const m = new Map<string, Loc[]>();
    for (const l of visible) m.set(l.company, [...(m.get(l.company) ?? []), l]);
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [visible]);

  const counts = useMemo(() => {
    const c = { companies: new Set(visible.map(l => l.company)).size, states: new Set(visible.map(l => l.state).filter(Boolean)).size };
    return c;
  }, [visible]);

  // ---- city search ----
  const citySuggestions = useMemo(() => {
    const s = cityQuery.trim().toLowerCase();
    if (s.length < 2 || !cities.length) return [];
    const target = ALIASES[s]?.toLowerCase();
    const starts: City[] = [], contains: City[] = [];
    for (const c of cities) {
      const n = c[0].toLowerCase();
      if (n === target || n.startsWith(s)) starts.push(c);
      else if (n.includes(s)) contains.push(c);
      if (starts.length >= 8) break;
    }
    return [...starts, ...contains].slice(0, 8);
  }, [cityQuery, cities]);

  const nearestCity = (lat: number, lng: number): City | null => {
    let best: City | null = null, bd = Infinity;
    for (const c of cities) {
      const d = (c[2] - lat) ** 2 + ((c[3] - lng) * Math.cos((lat * Math.PI) / 180)) ** 2;
      if (d < bd) { bd = d; best = c; }
    }
    return best && Math.sqrt(bd) * 111 < 30 ? best : null; // within ~30 km
  };

  // ---- zoom / pan ----
  const stopAnim = () => { if (anim.current) { cancelAnimationFrame(anim.current); anim.current = null; } };
  const zoom = (factor: number, cx?: number, cy?: number) => {
    if (!vb || !geo) return;
    stopAnim();
    const [x, y, w, h] = vb;
    const nw = Math.min(geo.width, Math.max(geo.width / 12, w * factor));
    const nh = nw * (geo.height / geo.width);
    const px = cx ?? x + w / 2, py = cy ?? y + h / 2;
    setVb([px - (px - x) * (nw / w), py - (py - y) * (nh / h), nw, nh]);
  };
  // Smoothly move the view box to `target`.
  const animateTo = (target: [number, number, number, number]) => {
    if (!vb) return;
    stopAnim();
    const from = vb, t0 = performance.now(), dur = 350;
    const step = (now: number) => {
      const k = Math.min(1, (now - t0) / dur), e = 1 - Math.pow(1 - k, 3);
      setVb(from.map((v, i) => v + (target[i] - v) * e) as [number, number, number, number]);
      anim.current = k < 1 ? requestAnimationFrame(step) : null;
    };
    anim.current = requestAnimationFrame(step);
  };
  // Click a state: zoom to fit it (keeps the map's aspect ratio, with some margin).
  const zoomToState = (e: React.MouseEvent<SVGPathElement>) => {
    if (lastMoved.current || picking || !geo) return;
    setPop(null);
    const b = e.currentTarget.getBBox();
    const aspect = geo.height / geo.width;
    const w = Math.min(geo.width, Math.max(geo.width / 12, Math.max(b.width, b.height / aspect) * 1.25));
    const h = w * aspect;
    animateTo([b.x + b.width / 2 - w / 2, b.y + b.height / 2 - h / 2, w, h]);
  };

  // Wheel zooms the map (a native, non-passive listener so the page doesn't scroll too).
  const wheelRef = useRef<(e: WheelEvent) => void>(() => {});
  wheelRef.current = (e: WheelEvent) => {
    e.preventDefault();
    const p = svgPoint(e);
    if (p) zoom(e.deltaY > 0 ? 1.2 : 1 / 1.2, p[0], p[1]);
  };
  const hasMap = !!geo;
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg) return;
    const fn = (e: WheelEvent) => wheelRef.current(e);
    svg.addEventListener('wheel', fn, { passive: false });
    return () => svg.removeEventListener('wheel', fn);
  }, [hasMap]);
  const onMouseDown = (e: React.MouseEvent) => { if (vb) { stopAnim(); drag.current = { x: e.clientX, y: e.clientY, vb, moved: false }; } };
  const onMouseMove = (e: React.MouseEvent) => {
    const d = drag.current;
    if (!d || !svgRef.current) return;
    const scale = d.vb[2] / svgRef.current.getBoundingClientRect().width;
    const dx = (e.clientX - d.x) * scale, dy = (e.clientY - d.y) * scale;
    if (Math.abs(dx) + Math.abs(dy) > 2) d.moved = true;
    setVb([d.vb[0] - dx, d.vb[1] - dy, d.vb[2], d.vb[3]]);
  };
  const onMouseUp = (e: React.MouseEvent) => {
    const d = drag.current;
    drag.current = null;
    lastMoved.current = !!d?.moved;
    if (d?.moved || !picking || !form) return;
    const p = svgPoint(e);
    if (!p) return;
    const [lat, lng] = unproject(p[0], p[1]);
    const c = nearestCity(lat, lng);
    setForm({ ...form, lat: Math.round(lat * 1e4) / 1e4, lng: Math.round(lng * 1e4) / 1e4, city: form.city || c?.[0] || '', state: form.state || c?.[1] || '' });
    setPicking(false);
  };

  // ---- editing ----
  const startAdd = (company?: string) => {
    const known = companies.find(c => c.name === company);
    const existing = locs.find(l => l.company === company);
    setForm({ ...EMPTY_FORM, company: company || '', segment: existing?.segment ?? known?.segment ?? 'public', code: existing?.code ?? known?.code ?? '' });
    setCityQuery('');
    setError('');
  };
  const startEdit = (l: Loc) => {
    setForm({ id: l.id, company: l.company, segment: l.segment, code: l.code || '', kind: l.kind, label: l.label || '', city: l.city || '', state: l.state || '', lat: l.lat, lng: l.lng });
    setCityQuery(l.city || '');
    setError('');
  };
  const onCompanyChange = (name: string) => {
    if (!form) return;
    const known = companies.find(c => c.name.toLowerCase() === name.trim().toLowerCase());
    const existing = locs.find(l => l.company.toLowerCase() === name.trim().toLowerCase());
    setForm({ ...form, company: name, segment: existing?.segment ?? known?.segment ?? form.segment, code: existing?.code ?? known?.code ?? form.code });
  };
  const save = async () => {
    if (!form) return;
    if (!form.company.trim()) return setError('Enter the company');
    if (form.lat == null || form.lng == null) return setError('Pick a city or a point on the map');
    setSaving(true); setError('');
    try {
      const r = await fetch(form.id ? `/api/locations?id=${form.id}` : '/api/locations', {
        method: form.id ? 'PUT' : 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(form),
      });
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Failed to save');
      setForm(null); setPicking(false);
      await load();
      setSelected(form.company.trim());
    } catch (e: any) { setError(e.message); } finally { setSaving(false); }
  };
  const remove = async (id: number) => {
    setConfirmDelete(null);
    const r = await fetch(`/api/locations?id=${id}`, { method: 'DELETE' });
    if (!r.ok) setError('Failed to delete'); else load();
  };

  // Keep the popover inside the map: below-right of the cursor, flipped up / left near the edges.
  useLayoutEffect(() => {
    if (!pop) { setPopPos(null); return; }
    const el = popRef.current, wrap = wrapRef.current;
    if (!el || !wrap) return;
    const W = wrap.clientWidth, H = wrap.clientHeight, w = el.offsetWidth, h = el.offsetHeight, m = 8;
    let left = pop.x + 12, top = pop.y + 12;
    if (left + w > W - m) left = Math.max(m, pop.x - w - 12);
    if (top + h > H - m) top = pop.y - h - 12;
    top = Math.max(m, Math.min(top, H - h - m));
    setPopPos({ left, top });
  }, [pop]);

  if (error && !geo) return <div className="ledger-meta">{error}</div>;
  if (!geo || !vb) return <div className="ledger-meta">Loading map…</div>;

  const zf = vb[2] / geo.width; // marker scale follows zoom
  const toggle = <T,>(set: Set<T>, v: T, fn: (s: Set<T>) => void) => { const n = new Set(set); n.has(v) ? n.delete(v) : n.add(v); fn(n); };

  return (
    <div className="map-view">
      <div className="map-canvas-wrap" ref={wrapRef}>
        <div className="map-toolbar">
          <span className="ledger-meta">{visible.length} location{visible.length === 1 ? '' : 's'} · {counts.companies} compan{counts.companies === 1 ? 'y' : 'ies'} · {counts.states} state{counts.states === 1 ? '' : 's'}</span>
          <div className="map-zoom">
            <button type="button" onClick={() => zoom(1 / 1.5)} aria-label="Zoom in">+</button>
            <button type="button" onClick={() => zoom(1.5)} aria-label="Zoom out">−</button>
            <button type="button" onClick={() => { setPop(null); animateTo([0, 0, geo.width, geo.height]); }}>Reset</button>
          </div>
        </div>
        {picking && <div className="map-picking">Click on the map to place the location. <button type="button" onClick={() => setPicking(false)}>Cancel</button></div>}
        <svg
          ref={svgRef}
          className={`map-svg ${picking ? 'picking' : ''}`}
          viewBox={vb.join(' ')}
          onMouseDown={onMouseDown}
          onMouseMove={onMouseMove}
          onMouseUp={onMouseUp}
          onMouseLeave={() => { drag.current = null; setPop(p => (p?.pinned ? p : null)); }}
        >
          <g className="map-states">
            {geo.states.map(s => <path key={s.name} d={s.d} strokeWidth={0.8 * zf} onClick={zoomToState}><title>{s.name} — click to zoom</title></path>)}
          </g>
          <g>
            {groups.map(items => {
              const [x, y] = project(items[0].lat, items[0].lng);
              const dim = selected && !items.some(l => l.company === selected);
              const segs = new Set(items.map(l => l.segment));
              const fill = segs.size === 1 ? SEG_COLOR[items[0].segment] : '#475569';
              const r = 7 * zf;
              const at = (e: React.MouseEvent) => {
                const box = wrapRef.current!.getBoundingClientRect();
                return { x: e.clientX - box.left, y: e.clientY - box.top };
              };
              const onEnter = (e: React.MouseEvent) => setPop(p => (p?.pinned ? p : { ...at(e), items, pinned: false }));
              return (
                <g key={`${items[0].lat},${items[0].lng}`} opacity={dim ? 0.25 : 1} onMouseEnter={onEnter} onMouseLeave={() => setPop(p => (p?.pinned ? p : null))}
                  onClick={e => {
                    if (picking || lastMoved.current) return;
                    if (items.length === 1) setSelected(items[0].company === selected ? null : items[0].company);
                    else setPop({ ...at(e), items, pinned: true });
                  }}
                  style={{ cursor: picking ? 'crosshair' : 'pointer' }}>
                  {items.length > 1 ? (
                    <>
                      <circle cx={x} cy={y} r={r * 1.25} fill={fill} stroke="#fff" strokeWidth={1.5 * zf} />
                      <text x={x} y={y + 3.6 * zf} textAnchor="middle" fontSize={10 * zf} fill="#fff" fontWeight={700}>{items.length}</text>
                    </>
                  ) : items[0].kind === 'hq' ? (
                    <rect x={x - r} y={y - r} width={2 * r} height={2 * r} rx={2 * zf} fill={fill} stroke="#fff" strokeWidth={1.5 * zf} />
                  ) : (
                    <circle cx={x} cy={y} r={r} fill={fill} stroke="#fff" strokeWidth={1.5 * zf} />
                  )}
                </g>
              );
            })}
            {form && form.lat != null && form.lng != null && (() => {
              const [x, y] = project(form.lat, form.lng);
              return <circle cx={x} cy={y} r={9 * zf} fill="none" stroke="#dc2626" strokeWidth={2.5 * zf} strokeDasharray={`${4 * zf} ${3 * zf}`} />;
            })()}
          </g>
        </svg>
        {pop && (() => {
          const first = pop.items[0];
          const place = [first.city, first.state].filter(Boolean).join(', ') || `${first.lat.toFixed(2)}, ${first.lng.toFixed(2)}`;
          const HOVER_MAX = 12;
          const shown = pop.pinned ? pop.items : pop.items.slice(0, HOVER_MAX);
          const sorted = [...shown].sort((a, b) => a.company.localeCompare(b.company) || a.kind.localeCompare(b.kind));
          return (
            <div ref={popRef} className={`map-tooltip ${pop.pinned ? 'pinned' : ''}`}
              style={{ left: popPos?.left ?? pop.x + 12, top: popPos?.top ?? pop.y + 12, visibility: popPos ? 'visible' : 'hidden' }}>
              <div className="map-tooltip-head">
                <span>{place} · {pop.items.length} location{pop.items.length === 1 ? '' : 's'}</span>
                {pop.pinned && <button type="button" onClick={() => setPop(null)} aria-label="Close">×</button>}
              </div>
              <div className="map-tooltip-list">
                {sorted.map(l => (
                  <div key={l.id} className="map-tooltip-row"
                    onClick={pop.pinned ? () => { setSelected(l.company); setPop(null); } : undefined}>
                    <i style={{ background: SEG_COLOR[l.segment] }} />
                    <b>{l.company}</b>
                    <span className="map-tooltip-sub">{KIND_LABEL[l.kind]}{l.label ? ` · ${l.label}` : ''}</span>
                  </div>
                ))}
              </div>
              {!pop.pinned && pop.items.length > HOVER_MAX && <div className="map-tooltip-sub">+{pop.items.length - HOVER_MAX} more · click the pin to see all</div>}
              {!pop.pinned && pop.items.length > 1 && pop.items.length <= HOVER_MAX && <div className="map-tooltip-sub">Click the pin to keep this open</div>}
            </div>
          );
        })()}
        <div className="map-legend">
          {SEGMENTS.map(s => <span key={s}><i style={{ background: SEG_COLOR[s] }} />{SEG_LABEL[s]}</span>)}
          <span><i className="sq" />HQ</span>
          <span><i className="ci" />Plant / other</span>
          <span><i className="ci" style={{ background: '#475569' }} />Several</span>
        </div>
      </div>

      <aside className="map-panel">
        <div className="map-filters">
          <input type="search" placeholder="Search company, city or state" value={search} onChange={e => setSearch(e.target.value)} />
          <div className="map-chips">
            {SEGMENTS.map(s => (
              <button key={s} type="button" className={segOn.has(s) ? 'on' : ''} onClick={() => toggle(segOn, s, setSegOn)}>
                <i style={{ background: SEG_COLOR[s] }} />{SEG_LABEL[s]}
              </button>
            ))}
          </div>
          <div className="map-chips">
            {KINDS.map(k => (
              <button key={k} type="button" className={kindOn.has(k) ? 'on' : ''} onClick={() => toggle(kindOn, k, setKindOn)}>{KIND_LABEL[k]}</button>
            ))}
          </div>
        </div>

        {form ? (
          <div className="map-form">
            <div className="map-form-title">{form.id ? 'Edit location' : 'Add location'}</div>
            <label>Company
              <input list="map-companies" value={form.company} onChange={e => onCompanyChange(e.target.value)} placeholder="Company name" />
              <datalist id="map-companies">{companies.map(c => <option key={c.name} value={c.name} />)}</datalist>
            </label>
            <div className="map-form-row">
              <label>Segment
                <select value={form.segment} onChange={e => setForm({ ...form, segment: e.target.value as Segment })}>
                  {SEGMENTS.map(s => <option key={s} value={s}>{SEG_LABEL[s]}</option>)}
                </select>
              </label>
              <label>Type
                <select value={form.kind} onChange={e => setForm({ ...form, kind: e.target.value as Kind })}>
                  {KINDS.map(k => <option key={k} value={k}>{KIND_LABEL[k]}</option>)}
                </select>
              </label>
            </div>
            <label>Label <span className="ledger-meta">(optional, e.g. Unit 2)</span>
              <input value={form.label} onChange={e => setForm({ ...form, label: e.target.value })} />
            </label>
            <label>City
              <input value={cityQuery} onChange={e => setCityQuery(e.target.value)} placeholder="Search a city or town" />
            </label>
            {citySuggestions.length > 0 && cityQuery !== form.city && (
              <div className="map-suggest">
                {citySuggestions.map(c => (
                  <button key={`${c[0]}|${c[1]}|${c[2]}`} type="button" onClick={() => {
                    setForm({ ...form, city: c[0], state: c[1], lat: c[2], lng: c[3] });
                    setCityQuery(c[0]);
                  }}>{c[0]}<span>{c[1]}</span></button>
                ))}
              </div>
            )}
            <div className="map-form-point">
              {form.lat != null && form.lng != null
                ? <span>{[form.city, form.state].filter(Boolean).join(', ') || 'Point'} · {form.lat.toFixed(3)}, {form.lng.toFixed(3)}</span>
                : <span className="ledger-meta">No point yet</span>}
              <button type="button" onClick={() => setPicking(true)}>Pick on map</button>
            </div>
            {error && <div className="txn-warn">{error}</div>}
            <div className="map-form-actions">
              <button type="button" className="process-btn" onClick={save} disabled={saving}>{saving ? 'Saving…' : 'Save'}</button>
              <button type="button" onClick={() => { setForm(null); setPicking(false); setError(''); }}>Cancel</button>
            </div>
          </div>
        ) : (
          <button type="button" className="process-btn map-add" onClick={() => startAdd(selected ?? undefined)}>+ Add location{selected ? ` for ${selected}` : ''}</button>
        )}

        <div className="map-list">
          {byCompany.length === 0 && <div className="ledger-meta">{locs.length ? 'Nothing matches the filters.' : 'No locations yet. Add a company\'s HQ or plant to start.'}</div>}
          {byCompany.map(([company, items]) => (
            <div key={company} className={`map-company ${selected === company ? 'selected' : ''}`}>
              <div className="map-company-head" onClick={() => setSelected(selected === company ? null : company)}>
                <i style={{ background: SEG_COLOR[items[0].segment] }} />
                <b>{company}</b>
                <span className="ledger-meta">{items.length}</span>
              </div>
              {selected === company && (
                <div className="map-company-body">
                  {items.map(l => (
                    <div key={l.id} className="map-loc">
                      <span>{KIND_LABEL[l.kind]}{l.label ? ` · ${l.label}` : ''} — {[l.city, l.state].filter(Boolean).join(', ') || `${l.lat.toFixed(2)}, ${l.lng.toFixed(2)}`}</span>
                      <span className="map-loc-actions">
                        <button type="button" onClick={() => startEdit(l)}>Edit</button>
                        {confirmDelete === l.id
                          ? <><button type="button" className="danger" onClick={() => remove(l.id)}>Delete</button><button type="button" onClick={() => setConfirmDelete(null)}>Keep</button></>
                          : <button type="button" onClick={() => setConfirmDelete(l.id)}>Remove</button>}
                      </span>
                    </div>
                  ))}
                  <button type="button" className="map-add-more" onClick={() => startAdd(company)}>+ Add another location</button>
                </div>
              )}
            </div>
          ))}
        </div>
      </aside>
    </div>
  );
}
