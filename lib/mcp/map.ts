// Claude connector tools for the Analysis → Map tab: list, add, update and
// delete company locations (lib/locations.ts). Same rules as /api/locations:
// analysts can't use them. A city name is turned into coordinates from
// public/maps/india-cities.json, the list the Map tab searches.

import citiesJson from '../../public/maps/india-cities.json';
import { CITY_ALIASES } from '../cityAliases';
import {
  KINDS, SEGMENTS, CompanyLocation, LocationInput,
  listLocations, getLocation, addLocation, updateLocation, deleteLocation, cleanLocation, companySuggestions,
} from '../locations';
import { McpUser } from './oauth';
import { ToolError } from './errors';
import type { ToolDef } from './tools';

type Args = Record<string, any>;
type City = [string, string, number, number]; // name, state, lat, lng
const CITIES = citiesJson as unknown as City[];

const KIND_LABEL: Record<string, string> = { hq: 'HQ', plant: 'Plant', office: 'Office', rnd: 'R&D', warehouse: 'Warehouse' };

const str = (v: unknown) => (typeof v === 'string' && v.trim() ? v.trim() : undefined);
const norm = (s: string) => s.trim().toLowerCase();

function guard(user: McpUser) {
  if (user.role === 'analyst') throw new ToolError('The map is not available to analysts.');
}

/** Finds a city in the Map's city list (aliases like Bangalore/Gurgaon accepted). */
function findCity(name: string, state?: string): City {
  const q = norm(name);
  const target = norm(CITY_ALIASES[q] || name);
  let matches = CITIES.filter(c => norm(c[0]) === target);
  if (state) {
    const st = norm(state);
    const inState = matches.filter(c => norm(c[1]) === st);
    if (inState.length) matches = inState;
    else if (matches.length) throw new ToolError(`"${name}" is not in ${state}. Found in: ${matches.map(c => c[1]).join(', ')}.`);
  }
  if (matches.length === 1) return matches[0];
  if (matches.length > 1) {
    // Same name in one state (duplicate entries): take the first, the list is sorted by size.
    if (new Set(matches.map(c => norm(c[1]))).size === 1) return matches[0];
    throw new ToolError(`"${name}" is in several states (${matches.map(c => c[1]).join(', ')}). Pass state.`);
  }
  const near = CITIES.filter(c => norm(c[0]).startsWith(q.slice(0, 4))).slice(0, 6).map(c => `${c[0]} (${c[1]})`);
  throw new ToolError(`City "${name}" not found in the map's list (towns of 5,000+).${near.length ? ` Similar: ${near.join(', ')}.` : ''} Pass lat and lng instead (with city/state as labels).`);
}

function formatLocation(l: CompanyLocation): string {
  const place = [l.city, l.state].filter(Boolean).join(', ') || `${l.lat.toFixed(3)}, ${l.lng.toFixed(3)}`;
  return `[${l.id}] ${l.company}${l.code ? ` (${l.code})` : ''} · ${l.segment === 'private' ? 'Private' : 'Public'} · ${KIND_LABEL[l.kind] || l.kind}${l.label ? ` "${l.label}"` : ''} · ${place} (${l.lat.toFixed(4)}, ${l.lng.toFixed(4)})`;
}

/** Fills lat/lng (and canonical city/state) from the city when no coordinates are given. */
function placeFrom(args: Args, fallback?: { city: string | null; state: string | null; lat: number; lng: number }) {
  const hasLat = args.lat !== undefined && args.lat !== null;
  const hasLng = args.lng !== undefined && args.lng !== null;
  if (hasLat !== hasLng) throw new ToolError('Pass both lat and lng, or neither.');
  const city = args.city === undefined ? fallback?.city ?? null : str(args.city) ?? null;
  const state = args.state === undefined ? fallback?.state ?? null : str(args.state) ?? null;
  if (hasLat) return { city, state, lat: Number(args.lat), lng: Number(args.lng) };
  const cityChanged = args.city !== undefined || args.state !== undefined;
  if (fallback && !cityChanged) return fallback;
  if (!city) throw new ToolError('Give a city (or lat and lng).');
  const c = findCity(city, state ?? undefined);
  return { city: c[0], state: c[1], lat: c[2], lng: c[3] };
}

const segmentProp = { type: 'string', enum: [...SEGMENTS], description: 'public (listed) or private. On add, defaults from the company if it is a holding/pipeline idea (public) or PE tracker company (private).' };
const kindProp = { type: 'string', enum: [...KINDS], description: 'hq, plant, office, rnd (R&D) or warehouse' };
const placeProps = {
  city: { type: 'string', description: 'Indian city/town, e.g. "Pune", "Bangalore"; coordinates are looked up unless lat/lng are given' },
  state: { type: 'string', description: 'State, to pick between towns with the same name' },
  lat: { type: 'number', description: 'Latitude, only if the city is not in the list or for an exact site' },
  lng: { type: 'number', description: 'Longitude (with lat)' },
};

export const MAP_TOOLS: ToolDef[] = [
  {
    name: 'list_map_locations',
    title: 'List map locations',
    description: 'List company locations on the Analysis → Map tab (HQs, plants, offices, R&D, warehouses) with their ids. Filter by company/code, city or state text, segment or kind.',
    inputSchema: {
      type: 'object',
      properties: {
        query: { type: 'string', description: 'Part of a company name, code, city, state or label' },
        segment: { type: 'string', enum: [...SEGMENTS] },
        kind: { type: 'string', enum: [...KINDS] },
      },
    },
    annotations: { readOnlyHint: true, openWorldHint: false, title: 'List map locations' },
    async run(args: Args, user: McpUser) {
      guard(user);
      let list = await listLocations();
      const q = str(args.query)?.toLowerCase();
      if (q) list = list.filter(l => [l.company, l.code, l.city, l.state, l.label].some(v => v && v.toLowerCase().includes(q)));
      if (args.segment) list = list.filter(l => l.segment === args.segment);
      if (args.kind) list = list.filter(l => l.kind === args.kind);
      if (list.length === 0) return 'No matching locations.';
      return `${list.length} location${list.length === 1 ? '' : 's'}:\n` + list.map(l => `- ${formatLocation(l)}`).join('\n');
    },
  },
  {
    name: 'add_map_location',
    title: 'Add map location',
    description: 'Add a company location to the map. Give the company, the kind (hq/plant/…) and a city (coordinates looked up), or lat/lng for an exact point.',
    inputSchema: {
      type: 'object',
      properties: {
        company: { type: 'string', description: 'Company name, as used in the portfolio / PE tracker / pipeline' },
        code: { type: 'string', description: 'NSE/BSE code for listed companies (optional)' },
        segment: segmentProp,
        kind: kindProp,
        label: { type: 'string', description: 'Optional site name, e.g. "Unit 2", "Sanand plant"' },
        ...placeProps,
      },
      required: ['company', 'kind'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, openWorldHint: false, title: 'Add map location' },
    async run(args: Args, user: McpUser) {
      guard(user);
      const company = str(args.company);
      if (!company) throw new ToolError('company is required');
      const known = (await companySuggestions()).find(c => norm(c.name) === norm(company));
      const place = placeFrom(args);
      const l = cleanLocation({
        company: known?.name || company,
        code: str(args.code) ?? known?.code ?? null,
        segment: args.segment ?? known?.segment ?? 'public',
        kind: args.kind,
        label: args.label,
        ...place,
      });
      if (typeof l === 'string') throw new ToolError(l === 'Pick a city or a point on the map' ? 'The point is outside India — check lat/lng.' : l);
      const saved = await addLocation(l, user.name || user.email);
      return `Added ${formatLocation(saved)}`;
    },
  },
  {
    name: 'update_map_location',
    title: 'Update map location',
    description: 'Edit a map location by id (from list_map_locations). Only the fields given change; a new city re-looks-up the coordinates unless lat/lng are given. Pass null for label/code to clear them.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'number' },
        company: { type: 'string' },
        code: { type: ['string', 'null'] },
        segment: { type: 'string', enum: [...SEGMENTS] },
        kind: kindProp,
        label: { type: ['string', 'null'] },
        ...placeProps,
      },
      required: ['id'],
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false, title: 'Update map location' },
    async run(args: Args, user: McpUser) {
      guard(user);
      const id = Number(args.id);
      const cur = Number.isInteger(id) ? await getLocation(id) : null;
      if (!cur) throw new ToolError('No location with that id — use list_map_locations');
      const pick = (k: string, v: any) => (args[k] === undefined ? v : args[k]);
      const place = placeFrom(args, { city: cur.city, state: cur.state, lat: cur.lat, lng: cur.lng });
      const l = cleanLocation({
        company: pick('company', cur.company),
        code: pick('code', cur.code),
        segment: pick('segment', cur.segment),
        kind: pick('kind', cur.kind),
        label: pick('label', cur.label),
        ...place,
      });
      if (typeof l === 'string') throw new ToolError(l === 'Pick a city or a point on the map' ? 'The point is outside India — check lat/lng.' : l);
      const saved = await updateLocation(id, l as LocationInput, user.name || user.email);
      if (!saved) throw new ToolError('Location not found');
      return `Updated ${formatLocation(saved)}`;
    },
  },
  {
    name: 'delete_map_location',
    title: 'Delete map location',
    description: 'Remove a location from the map by id (from list_map_locations). Cannot be undone — confirm with the user first.',
    inputSchema: { type: 'object', properties: { id: { type: 'number' } }, required: ['id'] },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true, openWorldHint: false, title: 'Delete map location' },
    async run(args: Args, user: McpUser) {
      guard(user);
      const id = Number(args.id);
      const cur = Number.isInteger(id) ? await getLocation(id) : null;
      if (!cur) throw new ToolError('No location with that id — use list_map_locations');
      await deleteLocation(id);
      return `Deleted ${formatLocation(cur)}`;
    },
  },
];
