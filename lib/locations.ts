// Company locations for the Analysis → Map tab: headquarters, plants and other
// sites of our investments (public and private), placed on India's map.
// Not tied to holdings, so private companies and exits can be shown too.

import { query, queryOne } from './db';

export const SEGMENTS = ['public', 'private'] as const;
export const KINDS = ['hq', 'plant', 'office', 'rnd', 'warehouse'] as const;
export type Segment = typeof SEGMENTS[number];
export type LocationKind = typeof KINDS[number];

export interface CompanyLocation {
  id: number;
  company: string;
  segment: Segment;
  code: string | null;     // NSE/BSE code for listed companies (optional)
  kind: LocationKind;
  label: string | null;    // e.g. "Unit 2", "Sarora plant"
  city: string | null;
  state: string | null;
  lat: number;
  lng: number;
  updatedBy: string | null;
  updatedAt: string;
}

let ready = false;
async function ensureTable(): Promise<void> {
  if (ready) return;
  await query(`
    CREATE TABLE IF NOT EXISTS company_locations (
      id         SERIAL PRIMARY KEY,
      company    VARCHAR(255) NOT NULL,
      segment    VARCHAR(10) NOT NULL DEFAULT 'public',
      code       VARCHAR(50),
      kind       VARCHAR(12) NOT NULL DEFAULT 'hq',
      label      VARCHAR(255),
      city       VARCHAR(255),
      state      VARCHAR(255),
      lat        DOUBLE PRECISION NOT NULL,
      lng        DOUBLE PRECISION NOT NULL,
      updated_by VARCHAR(255),
      updated_at TIMESTAMP WITH TIME ZONE DEFAULT NOW()
    )
  `);
  ready = true;
}

const map = (r: any): CompanyLocation => ({
  id: r.id, company: r.company, segment: r.segment, code: r.code, kind: r.kind, label: r.label,
  city: r.city, state: r.state, lat: Number(r.lat), lng: Number(r.lng), updatedBy: r.updated_by, updatedAt: r.updated_at,
});

export async function listLocations(): Promise<CompanyLocation[]> {
  await ensureTable();
  return (await query<any>(`SELECT * FROM company_locations ORDER BY company, kind, city`)).map(map);
}

export async function getLocation(id: number): Promise<CompanyLocation | null> {
  await ensureTable();
  const row = await queryOne<any>(`SELECT * FROM company_locations WHERE id = $1`, [id]);
  return row ? map(row) : null;
}

export type LocationInput = Omit<CompanyLocation, 'id' | 'updatedBy' | 'updatedAt'>;

/** Validates and normalises a location from a request body; returns an error message when invalid. */
export function cleanLocation(raw: any): LocationInput | string {
  const company = String(raw?.company ?? '').trim().slice(0, 255);
  if (!company) return 'Company is required';
  const segment = SEGMENTS.includes(raw?.segment) ? raw.segment : 'public';
  const kind = KINDS.includes(raw?.kind) ? raw.kind : 'hq';
  const lat = Number(raw?.lat), lng = Number(raw?.lng);
  // India incl. islands, with a margin.
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < 5 || lat > 38 || lng < 66 || lng > 99) return 'Pick a city or a point on the map';
  const opt = (v: any, n = 255) => { const s = String(v ?? '').trim(); return s ? s.slice(0, n) : null; };
  return { company, segment, code: opt(raw?.code, 50), kind, label: opt(raw?.label), city: opt(raw?.city), state: opt(raw?.state), lat, lng };
}

export async function addLocation(l: LocationInput, by: string): Promise<CompanyLocation> {
  await ensureTable();
  const row = await queryOne<any>(`
    INSERT INTO company_locations (company, segment, code, kind, label, city, state, lat, lng, updated_by)
    VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10) RETURNING *
  `, [l.company, l.segment, l.code, l.kind, l.label, l.city, l.state, l.lat, l.lng, by]);
  return map(row);
}

export async function updateLocation(id: number, l: LocationInput, by: string): Promise<CompanyLocation | null> {
  await ensureTable();
  const row = await queryOne<any>(`
    UPDATE company_locations SET company=$2, segment=$3, code=$4, kind=$5, label=$6, city=$7, state=$8, lat=$9, lng=$10,
      updated_by=$11, updated_at=NOW()
    WHERE id=$1 RETURNING *
  `, [id, l.company, l.segment, l.code, l.kind, l.label, l.city, l.state, l.lat, l.lng, by]);
  return row ? map(row) : null;
}

export async function deleteLocation(id: number): Promise<void> {
  await ensureTable();
  await query(`DELETE FROM company_locations WHERE id = $1`, [id]);
}

/** Company names to suggest when adding a location: holdings, PE tracker, pipeline. */
export async function companySuggestions(): Promise<{ name: string; code: string | null; segment: Segment }[]> {
  const out = new Map<string, { name: string; code: string | null; segment: Segment }>();
  const add = (name: string, code: string | null, segment: Segment) => {
    const k = name.trim().toLowerCase();
    if (k && !out.has(k)) out.set(k, { name: name.trim(), code, segment });
  };
  const gk = await queryOne<any>(`SELECT data FROM gridkey_data ORDER BY updated_at DESC LIMIT 1`).catch(() => null);
  for (const h of gk?.data || []) if (h?.scripName) add(h.scripName, h.nseCode || h.bseCode || null, 'public');
  const pe = await query<any>(`SELECT company_name FROM pe_companies`).catch(() => []);
  for (const p of pe) if (p.company_name) add(p.company_name, null, 'private');
  const pl = await query<any>(`SELECT company_name, ticker FROM pipeline_ideas`).catch(() => []);
  for (const p of pl) if (p.company_name) add(p.company_name, p.ticker || null, 'public');
  return [...out.values()].sort((a, b) => a.name.localeCompare(b.name));
}
