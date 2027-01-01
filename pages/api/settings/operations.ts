import { NextApiRequest, NextApiResponse } from 'next';
import { withAuth, authUser } from '../../../lib/authMiddleware';
import { getGridKeyData } from '../../../lib/queries';
import { getOpsSettings, updateOpsSettings, OpsSettings } from '../../../lib/firmSettings';

// Admin-only operating settings (not public like /api/settings/firm):
// GET → { foPortfolio, analystMinInvested, excludedStocks }
// PUT → { foPortfolio?, analystMinInvested?, excludedStocks? (NSE/BSE codes) }
async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (!authUser(req).isAdmin) {
    return res.status(403).json({ error: 'Access denied. Admin only.' });
  }
  try {
    if (req.method === 'GET') {
      return res.status(200).json(await getOpsSettings());
    }
    if (req.method === 'PUT') {
      const { foPortfolio, analystMinInvested, excludedStocks } = req.body || {};
      const patch: Partial<OpsSettings> = {};
      if (foPortfolio !== undefined) {
        if (typeof foPortfolio !== 'string' || foPortfolio.length > 100) {
          return res.status(400).json({ error: 'F&O portfolio name must be at most 100 characters' });
        }
        patch.foPortfolio = foPortfolio;
      }
      if (analystMinInvested !== undefined) {
        const n = Number(analystMinInvested);
        if (!Number.isFinite(n) || n < 0) {
          return res.status(400).json({ error: 'Analyst threshold must be a non-negative amount' });
        }
        patch.analystMinInvested = n;
      }
      if (excludedStocks !== undefined) {
        if (!Array.isArray(excludedStocks) || excludedStocks.some(c => typeof c !== 'string')) {
          return res.status(400).json({ error: 'Excluded stocks must be a list of codes' });
        }
        const codes = [...new Set(excludedStocks.map(c => c.trim().toUpperCase()).filter(Boolean))];
        // A mistyped code would silently exclude nothing, so each must be a holding (or already excluded).
        const known = new Set((await getOpsSettings()).excludedStocks);
        for (const h of (await getGridKeyData()) || []) {
          for (const c of [h.nseCode, h.bseCode]) if (c) known.add(String(c).trim().toUpperCase());
        }
        const unknown = codes.filter(c => !known.has(c));
        if (unknown.length) return res.status(400).json({ error: `Not in holdings: ${unknown.join(', ')}. Use the NSE or BSE code.` });
        patch.excludedStocks = codes;
      }
      return res.status(200).json(await updateOpsSettings(patch));
    }
    res.setHeader('Allow', ['GET', 'PUT']);
    return res.status(405).json({ error: `Method ${req.method} Not Allowed` });
  } catch (error) {
    console.error('Operations settings API error:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

export default withAuth(handler);
