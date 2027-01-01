// Holdings left out of the app's views and calculations (Admin → Operations
// settings, `excluded_stocks`). Applied when data is read: saved holdings, the
// ledger, value history and push alerts still include them.

import { getOpsSettings } from './firmSettings';

/** Returns a check: is any of these codes (NSE or BSE) an excluded stock? */
export async function getExclusionCheck(): Promise<(...codes: unknown[]) => boolean> {
  const excluded = new Set((await getOpsSettings()).excludedStocks);
  return (...codes) => codes.some(c => !!c && excluded.has(String(c).trim().toUpperCase()));
}
