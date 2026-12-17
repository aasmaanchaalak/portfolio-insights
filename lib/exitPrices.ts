// Prices at the start of each return window (1W/1M/3M/6M/1Y) for stocks we've
// sold out of: they're no longer in the Screener upload, so their window
// returns aren't known. Daily closes come from Yahoo (NSE .NS / SME -SM.NS,
// BSE codes .BO) and are cached per stock per day.

import { getCache, setCache } from './queries';

export type Window = '1W' | '1M' | '3M' | '6M' | '1Y';
export const WINDOWS: Window[] = ['1W', '1M', '3M', '6M', '1Y'];

const HEADERS = {
  'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36',
  'Accept': 'application/json, text/plain, */*',
  'Referer': 'https://finance.yahoo.com/',
};

/** Start date (YYYY-MM-DD) of a window ending today. */
export function windowStart(w: Window, now = new Date()): string {
  const d = new Date(now);
  if (w === '1W') d.setDate(d.getDate() - 7);
  else d.setMonth(d.getMonth() - ({ '1M': 1, '3M': 3, '6M': 6, '1Y': 12 } as const)[w]);
  return d.toISOString().slice(0, 10);
}

async function dailyCloses(symbol: string): Promise<{ date: string; close: number }[] | null> {
  try {
    const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(symbol)}?interval=1d&range=2y`;
    const res = await fetch(url, { headers: HEADERS, signal: AbortSignal.timeout(8000) });
    if (!res.ok) return null;
    const r = (await res.json())?.chart?.result?.[0];
    const ts: number[] = r?.timestamp || [];
    const close: (number | null)[] = r?.indicators?.quote?.[0]?.close || [];
    const out: { date: string; close: number }[] = [];
    ts.forEach((t, i) => {
      const c = close[i];
      if (c != null && c > 0) out.push({ date: new Date((t + 5.5 * 3600) * 1000).toISOString().slice(0, 10), close: c });
    });
    return out.length ? out : null;
  } catch {
    return null;
  }
}

/** Last close on or before `date`. */
const closeOn = (bars: { date: string; close: number }[], date: string) => {
  let hit: number | null = null;
  for (const b of bars) { if (b.date <= date) hit = b.close; else break; }
  return hit;
};

/** Window start prices for one ticker (NSE symbol or BSE code); null when unknown. */
export async function windowStartPrices(ticker: string): Promise<Record<Window, number | null>> {
  const day = new Date(Date.now() + 5.5 * 3600e3).toISOString().slice(0, 10);
  const key = `exit-window-px:${ticker.toUpperCase()}`;
  const cached = await getCache<{ day: string; prices: Record<Window, number | null> }>(key);
  if (cached?.day === day) return cached.prices;

  const t = ticker.toUpperCase();
  const symbols = /^\d+$/.test(t) ? [`${t}.BO`] : [`${t}.NS`, `${t}-SM.NS`];
  let bars: { date: string; close: number }[] | null = null;
  for (const s of symbols) { bars = await dailyCloses(s); if (bars) break; }
  const out = Object.fromEntries(WINDOWS.map(w => [w, bars ? closeOn(bars, windowStart(w)) : null])) as Record<Window, number | null>;
  await setCache(key, { day, prices: out });
  return out;
}
