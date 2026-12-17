import { NextApiRequest, NextApiResponse } from 'next';
import { withAuth, authUser } from '../../lib/authMiddleware';
import { getRealizedExits } from '../../lib/queries';
import { getLedgerEntries } from '../../lib/ledger';
import { windowStartPrices } from '../../lib/exitPrices';
import { mapWithLimit } from '../../lib/livePrices';

// GET: realised exits (stocks sold out) with each one's price at the start of
// the 1W/1M/3M/6M/1Y windows (for period returns), plus partial sells from the
// ledger. Quantities and prices: hidden from analysts.
async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', ['GET']);
    return res.status(405).json({ error: 'Method Not Allowed' });
  }
  if (authUser(req).role === 'analyst') return res.status(200).json({ exits: [], trims: [] });
  try {
    const [exits, ledger] = await Promise.all([getRealizedExits(), getLedgerEntries()]);
    // Window prices only matter for exits within the last year.
    const yearAgo = new Date(Date.now() - 366 * 24 * 3600e3).toISOString().slice(0, 10);
    const recent = [...new Set(exits.filter(e => e.exitDate && e.exitDate >= yearAgo).map(e => e.ticker))];
    const prices = new Map<string, Awaited<ReturnType<typeof windowStartPrices>>>();
    await mapWithLimit(recent, 6, async t => { prices.set(t, await windowStartPrices(t).catch(() => null as any)); });

    const trims = ledger.filter(e => e.kind === 'sell' && !e.fullExit);
    return res.status(200).json({
      exits: exits.map(e => ({ ...e, windowPrices: prices.get(e.ticker) ?? null })),
      trims,
    });
  } catch (e) {
    console.error('Error reading exits:', e);
    return res.status(500).json({ error: 'Failed to read exits' });
  }
}

export default withAuth(handler);
