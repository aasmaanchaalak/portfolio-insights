import { NextApiRequest, NextApiResponse } from 'next';
import { withAuth, authUser } from '../../lib/authMiddleware';
import { listLocations, addLocation, updateLocation, deleteLocation, cleanLocation, companySuggestions } from '../../lib/locations';

// Company locations for Analysis → Map (lib/locations.ts).
// GET: { locations, companies }  POST: add  PUT ?id=: update  DELETE ?id=: remove.
// Not for analysts: the list names companies whatever their weight.
async function handler(req: NextApiRequest, res: NextApiResponse) {
  const user = authUser(req);
  if (user.role === 'analyst') {
    return req.method === 'GET' ? res.status(200).json({ locations: [], companies: [] }) : res.status(403).json({ error: 'Forbidden' });
  }
  const by = user.name || user.email;
  try {
    if (req.method === 'GET') {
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
