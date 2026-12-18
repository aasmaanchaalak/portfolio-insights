// Client-safe market helpers shared by the live-prices API and the app shell.

export interface LiveQuote {
  price: number;
  prevClose: number | null;
  changePct: number | null;
  time: number; // epoch ms of the last trade
  dayHigh?: number | null;
  dayLow?: number | null;
}

/**
 * True once today's closing prices are in: outside the session, except the
 * first 15 minutes after the 15:30 close, when quotes can still be the last
 * intraday tick. Weekends and before the open count as settled.
 */
export function isPriceSettled(now: Date = new Date()): boolean {
  if (isIndianMarketOpen(now)) return false;
  const ist = new Date(now.getTime() + (5.5 * 60 + now.getTimezoneOffset()) * 60000);
  const day = ist.getDay();
  if (day === 0 || day === 6) return true;
  const mins = ist.getHours() * 60 + ist.getMinutes();
  return !(mins > 15 * 60 + 30 && mins < 15 * 60 + 45);
}

/** True during NSE's regular session (Mon–Fri, 09:15–15:30 IST). Holidays aren't modelled. */
export function isIndianMarketOpen(now: Date = new Date()): boolean {
  const ist = new Date(now.getTime() + (5.5 * 60 + now.getTimezoneOffset()) * 60000);
  const day = ist.getDay();
  if (day === 0 || day === 6) return false;
  const mins = ist.getHours() * 60 + ist.getMinutes();
  return mins >= 9 * 60 + 15 && mins <= 15 * 60 + 30;
}
