import { NextApiRequest, NextApiResponse } from 'next';
import { withAuth, authUser } from '../../lib/authMiddleware';
import { getGridKeyData, getAnalystOverrides, isVisibleToAnalyst } from '../../lib/queries';
import { listLocations, addLocation, updateLocation, deleteLocation, cleanLocation, companySuggestions } from '../../lib/locations';

// Company locations for Analysis → Map (lib/locations.ts).
// GET: { locations, companies }  POST: add  PUT ?id=: update  DELETE ?id=: remove.
// Analysts can only view, without the holdings hidden from them elsewhere.

async function locationsForAnalyst() {
  const [locations, holdings, overrides] = await Promise.all([listLocations(), getGridKeyData(), getAnalystOverrides()]);
  const norm = (v: unknown) => String(v ?? '').trim().toLowerCase();
  const invested = new Map<string, number>();   // PF Data can hold several rows per stock
  const codeOf = (h: any) => h.nseCode || h.bseCode;
  for (const h of holdings || []) {
    invested.set(codeOf(h), (invested.get(codeOf(h)) || 0) + (Number(h.quantity) || 0) * (Number(h.averageBuyPrice) || 0));
  }
  const hidden = new Set<string>();             // NSE code, BSE code and name of each hidden holding
  for (const h of holdings || []) {
    if (isVisibleToAnalyst(invested.get(codeOf(h)) || 0, codeOf(h), overrides)) continue;
    for (const k of [h.nseCode, h.bseCode, h.scripName]) if (norm(k)) hidden.add(norm(k));
  }
  return locations.filter(l => !hidden.has(norm(l.code)) && !hidden.has(norm(l.company)));
}

async function handler(req: NextApiRequest, res: NextApiResponse) {
  const user = authUser(req);
  const isAnalyst = user.role === 'analyst';
  if (isAnalyst && req.method !== 'GET') return res.status(403).json({ error: 'Forbidden' });
  const by = user.name || user.email;
  try {
    if (req.method === 'GET') {
      if (isAnalyst) return res.status(200).json({ locations: await locationsForAnalyst(), companies: [] });
      const [locations, companies] = await Promise.all([listLocations(), companySuggestions()]);
      return res.status(200).json({ locations, companies });
    }
    const id = Number(req.query.id);
    if (req.method === 'DELETE') {
      if (!Number.isInteger(id)) return res.status(400).json({ error: 'id required' });
      await deleteLocation(id);
      return res.status(200).json({ success: true });
    }
    if (req.method === 'POST' || req.method === 'PUT') {
      const l = cleanLocation(req.body);
      if (typeof l === 'string') return res.status(400).json({ error: l });
      if (req.method === 'POST') return res.status(200).json({ location: await addLocation(l, by) });
      if (!Number.isInteger(id)) return res.status(400).json({ error: 'id required' });
      const updated = await updateLocation(id, l, by);
      return updated ? res.status(200).json({ location: updated }) : res.status(404).json({ error: 'Not found' });
    }
    res.setHeader('Allow', ['GET', 'POST', 'PUT', 'DELETE']);
    return res.status(405).json({ error: 'Method Not Allowed' });
  } catch (e) {
    console.error('Locations error:', e);
    return res.status(500).json({ error: 'Failed to process locations' });
  }
}

export default withAuth(handler);
