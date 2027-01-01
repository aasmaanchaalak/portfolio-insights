import { NextApiRequest, NextApiResponse } from 'next';
import { withAuth, authUser } from '../../lib/authMiddleware';
import { getRealizedExits } from '../../lib/queries';
import { getLedgerEntries } from '../../lib/ledger';
import { windowStartPrices } from '../../lib/exitPrices';
import { getExclusionCheck } from '../../lib/exclusions';
import { mapWithLimit } from '../../lib/livePrices';

// GET: realised exits (stocks sold out) with each one's price at the start of
// the 1W/1M/3M/6M/1Y windows (for period returns), plus partial sells from the
// ledger. ?codes=NSE,BSE limits it to one stock; ?calc=1 (Dashboard returns)
// leaves out excluded stocks. Quantities and prices:
// hidden from analysts.
async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', ['GET']);
    return res.status(405).json({ error: 'Method Not Allowed' });
  }
  if (authUser(req).role === 'analyst') return res.status(200).json({ exits: [], trims: [] });
  try {
    const [allExits, allLedger, isExcluded] = await Promise.all([getRealizedExits(), getLedgerEntries(), getExclusionCheck()]);
    const calc = req.query.calc === '1';
    const exits = calc ? allExits.filter(e => !isExcluded(e.ticker)) : allExits;
    const ledger = calc ? allLedger.filter(e => !isExcluded(e.code, e.nseCode, e.bseCode)) : allLedger;

    // ?codes=NSE,BSE → one stock's sales only, no window prices (stock drawer).
    if (typeof req.query.codes === 'string' && req.query.codes.trim()) {
      const codes = new Set(req.query.codes.split(',').map(c => c.trim().toUpperCase()).filter(Boolean));
      return res.status(200).json({
        exits: exits.filter(e => codes.has(String(e.ticker).toUpperCase())),
        trims: ledger.filter(e => e.kind === 'sell' && !e.fullExit
          && [e.code, e.nseCode, e.bseCode].some(c => c && codes.has(String(c).toUpperCase()))),
      });
    }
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
