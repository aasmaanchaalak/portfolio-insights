import { NextApiRequest, NextApiResponse } from 'next';
import { withAuth, authUser } from '../../../lib/authMiddleware';
import { getAllPositioning } from '../../../lib/queries';
import { getStrategies, saveStrategies, StrategyError } from '../../../lib/strategies';
import { Strategy } from '../../../types/positioning';

// GET → { strategies, counts? }   any signed-in user; counts (stocks per strategy) for admins
// PUT → { strategies: [{ id?, label }], moves?: { removedId: remainingId } }   admin only

async function response(strategies: Strategy[], isAdmin: boolean) {
  if (!isAdmin) return { strategies };
  const counts: Record<string, number> = {};
  for (const p of Object.values(await getAllPositioning())) counts[p.strategyType] = (counts[p.strategyType] || 0) + 1;
  return { strategies, counts };
}

async function handler(req: NextApiRequest, res: NextApiResponse) {
  const isAdmin = !!authUser(req).isAdmin;
  try {
    if (req.method === 'GET') {
      return res.status(200).json(await response(await getStrategies(), isAdmin));
    }
    if (req.method === 'PUT') {
      if (!isAdmin) return res.status(403).json({ error: 'Access denied. Admin only.' });
      const { strategies, moves } = req.body || {};
      const valid = Array.isArray(strategies)
        && strategies.every(s => s && typeof s.label === 'string' && (s.id === undefined || typeof s.id === 'string'))
        && (moves === undefined || (moves !== null && typeof moves === 'object' && !Array.isArray(moves)));
      if (!valid) return res.status(400).json({ error: 'Invalid strategies' });
      return res.status(200).json(await response(await saveStrategies(strategies, moves || {}), isAdmin));
    }
    res.setHeader('Allow', ['GET', 'PUT']);
    return res.status(405).json({ error: `Method ${req.method} Not Allowed` });
  } catch (error) {
    if (error instanceof StrategyError) return res.status(400).json({ error: error.message });
    console.error('Strategies settings API error:', error);
    return res.status(500).json({ error: 'Internal server error' });
  }
}

export default withAuth(handler);
