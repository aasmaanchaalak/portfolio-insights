import { NextApiRequest, NextApiResponse } from 'next';
import { withAuth, authUser } from '../../lib/authMiddleware';
import { listCorporateActions, addCorporateAction, ActionKind } from '../../lib/corporateActions';
import { getGridKeyData } from '../../lib/queries';

// Bonus issues and splits (lib/corporateActions.ts). GET: { actions, holdings }.
// POST { code, kind, ratioA, ratioB, exDate }: record one and adjust holdings,
// entry price, Screener prices, alerts. Managers and admins only.
async function handler(req: NextApiRequest, res: NextApiResponse) {
  const user = authUser(req);
  if (!(user.role === 'manager' || user.isAdmin)) return res.status(403).json({ error: 'Forbidden' });
  try {
    if (req.method === 'GET') {
      const [actions, holdings] = await Promise.all([listCorporateActions(), getGridKeyData()]);
      return res.status(200).json({
        actions,
        holdings: (holdings || []).filter((h: any) => h.nseCode || h.bseCode)
          .map((h: any) => ({ name: h.scripName, nseCode: h.nseCode || null, bseCode: h.bseCode || null, quantity: h.quantity }))
          .sort((a: any, b: any) => a.name.localeCompare(b.name)),
      });
    }
    if (req.method === 'POST') {
      const { code, kind, ratioA, ratioB, exDate } = req.body || {};
      const k: ActionKind = kind === 'split' ? 'split' : 'bonus';
      const a = Number(ratioA), b = Number(ratioB);
      if (!(a > 0) || !(b > 0)) return res.status(400).json({ error: 'Enter both numbers of the ratio' });
      if (typeof exDate !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(exDate)) return res.status(400).json({ error: 'Enter the ex-date' });
      const h = (await getGridKeyData() || []).find((x: any) => [x.nseCode, x.bseCode].some(c => c && String(c).toUpperCase() === String(code || '').toUpperCase()));
      if (!h) return res.status(400).json({ error: 'Pick a stock from the holdings' });
      const action = await addCorporateAction({
        stockCode: h.nseCode || h.bseCode, nseCode: h.nseCode || null, bseCode: h.bseCode || null, name: h.scripName,
        kind: k, ratioA: a, ratioB: b, exDate,
      }, user.name || user.email);
      return res.status(200).json({ action });
    }
    res.setHeader('Allow', ['GET', 'POST']);
    return res.status(405).json({ error: 'Method Not Allowed' });
  } catch (e: any) {
    console.error('Corporate actions error:', e);
    return res.status(500).json({ error: e?.message || 'Failed' });
  }
}

export default withAuth(handler);
