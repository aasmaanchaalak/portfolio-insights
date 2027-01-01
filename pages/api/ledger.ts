import { NextApiRequest, NextApiResponse } from 'next';
import { withAuth, authUser } from '../../lib/authMiddleware';
import { getLedgerEntries, getLedgerSnapshots, twrIndex } from '../../lib/ledger';
import { getExclusionCheck } from '../../lib/exclusions';

// GET: the transaction ledger built from daily holdings statements (lib/ledger.ts).
// { start, twr, entries, snapshots }. Analysts get only the time-weighted index
// (no quantities or amounts). ?since=YYYY-MM-DD limits entries;
// ?calc=1 (Dashboard returns) leaves out entries of excluded stocks.
async function handler(req: NextApiRequest, res: NextApiResponse) {
  if (req.method !== 'GET') {
    res.setHeader('Allow', ['GET']);
    return res.status(405).json({ error: 'Method Not Allowed' });
  }
  try {
    const snapshots = await getLedgerSnapshots();
    const start = snapshots[0]?.asOf ?? null;
    const twr = twrIndex(snapshots);
    if (authUser(req).role === 'analyst') {
      return res.status(200).json({ start, twr, entries: [], snapshots: [] });
    }
    const since = typeof req.query.since === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(req.query.since) ? req.query.since : undefined;
    let entries = await getLedgerEntries({ since });
    if (req.query.calc === '1') {
      const isExcluded = await getExclusionCheck();
      entries = entries.filter(e => !isExcluded(e.code, e.nseCode, e.bseCode));
    }
    return res.status(200).json({
      start,
      twr,
      entries,
      snapshots: snapshots.map(s => ({ asOf: s.asOf, mode: s.mode, marketValue: s.marketValue, netFlow: s.netFlow })),
    });
  } catch (e) {
    console.error('Error reading ledger:', e);
    return res.status(500).json({ error: 'Failed to read ledger' });
  }
}

export default withAuth(handler);
