import { NextApiRequest, NextApiResponse } from 'next';
import { withAuth } from '../../lib/authMiddleware';
import { getPortfolioHistory, savePortfolioHistoryEntry, getGridKeyData, getPortfolioData } from '../../lib/queries';
import { getExclusionCheck } from '../../lib/exclusions';

/** Value of excluded holdings, which the app's own total leaves out. */
async function excludedValue(): Promise<number> {
  const isExcluded = await getExclusionCheck();
  const held = ((await getGridKeyData()) || []).filter((h: any) => isExcluded(h.nseCode, h.bseCode));
  if (held.length === 0) return 0;
  const stocks = (await getPortfolioData()) || [];
  const same = (a: any, b: any) => !!a && !!b && String(a).toLowerCase() === String(b).toLowerCase();
  return held.reduce((sum: number, h: any) => {
    const s = stocks.find((x: any) => same(x.nseCode, h.nseCode) || same(x.bseCode, h.bseCode));
    return sum + (Number(h.quantity) || 0) * (Number(s?.currentPrice) || 0);
  }, 0);
}

async function handler(req: NextApiRequest, res: NextApiResponse) {
  try {
    if (req.method === 'GET') {
      try {
        const history = await getPortfolioHistory();
        res.status(200).json(history);
      } catch (error) {
        console.error('Error reading portfolio history:', error);
        res.status(500).json({ error: 'Failed to read portfolio history' });
      }
    } else if (req.method === 'POST') {
      try {
        const { value, date } = req.body;

        if (typeof value !== 'number') {
          return res.status(400).json({ error: 'Value must be a number' });
        }

        let dateStr: string;
        let total = value;
        if (date && typeof date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(date)) {
          dateStr = date;
        } else {
          // The snapshot after an upload. History records the whole portfolio, so
          // excluding a stock doesn't look like a fall in value.
          total += await excludedValue();
          // Default to today in IST
          const now = new Date();
          const istOffset = 5.5 * 60 * 60 * 1000;
          const istDate = new Date(now.getTime() + istOffset);
          dateStr = istDate.toISOString().split('T')[0];
        }

        await savePortfolioHistoryEntry(dateStr, total);
        res.status(200).json({ success: true, message: 'Portfolio history updated successfully' });
      } catch (error) {
        console.error('Error updating portfolio history:', error);
        res.status(500).json({ error: 'Failed to update portfolio history' });
      }
    } else {
      res.setHeader('Allow', ['GET', 'POST']);
      res.status(405).end(`Method ${req.method} Not Allowed`);
    }
  } catch (error) {
    console.error('Database error:', error);
    res.status(500).json({ error: 'Database connection failed' });
  }
}

export default withAuth(handler);
