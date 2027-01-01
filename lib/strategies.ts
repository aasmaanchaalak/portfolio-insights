// Strategy buckets used in Positioning (Core Compounder, Cyclical, …), edited
// in Admin → Strategy Buckets and stored in app_settings. Stocks reference a
// bucket by id (stock_positioning.strategy_type), so a rename needs no change there.

import { transaction } from './db';
import { getSetting } from './queries';
import { DEFAULT_STRATEGIES, MAX_STRATEGIES, MAX_STRATEGY_LABEL, NO_STRATEGY, Strategy } from '../types/positioning';

const KEY = 'strategy_buckets';

export class StrategyError extends Error {}

function parse(raw: string | null | undefined): Strategy[] {
  if (!raw) return DEFAULT_STRATEGIES;
  try {
    const list = JSON.parse(raw);
    return Array.isArray(list) && list.length > 0 ? list : DEFAULT_STRATEGIES;
  } catch {
    return DEFAULT_STRATEGIES;
  }
}

export async function getStrategies(): Promise<Strategy[]> {
  return parse(await getSetting(KEY));
}

function newId(label: string, taken: Set<string>): string {
  const base = label.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '').slice(0, 40) || 'strategy';
  let id = base;
  // `in {}`: ids are used as object keys, so avoid names like "constructor".
  for (let n = 2; taken.has(id) || id in {}; n++) id = `${base}_${n}`;
  return id;
}

/**
 * Replaces the list. Entries without an id are new. A removed bucket that still
 * has stocks needs an entry in `moves` (removed id → remaining id); its stocks
 * move in the same transaction.
 */
export async function saveStrategies(
  input: { id?: string; label: string }[],
  moves: Record<string, string>,
): Promise<Strategy[]> {
  await getSetting(KEY); // creates app_settings on a fresh database
  const labels = input.map(s => s.label.trim());
  if (labels.length === 0) throw new StrategyError('Keep at least one strategy');
  if (labels.length > MAX_STRATEGIES) throw new StrategyError(`At most ${MAX_STRATEGIES} strategies`);
  if (labels.some(l => !l)) throw new StrategyError('Every strategy needs a name');
  if (labels.some(l => l.length > MAX_STRATEGY_LABEL)) throw new StrategyError(`Names can be at most ${MAX_STRATEGY_LABEL} characters`);
  if (new Set(labels.map(l => l.toLowerCase())).size !== labels.length) throw new StrategyError('Two strategies have the same name');

  return transaction(async client => {
    await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [KEY]);
    const row = (await client.query(`SELECT value FROM app_settings WHERE key = $1`, [KEY])).rows[0];
    const current = parse(row?.value);
    const byId = new Map(current.map(s => [s.id, s]));

    const ids = input.map(s => s.id).filter((id): id is string => !!id);
    if (new Set(ids).size !== ids.length || ids.some(id => !byId.has(id))) {
      throw new StrategyError('The list was changed elsewhere. Reload and try again.');
    }
    const taken = new Set([NO_STRATEGY, ...current.map(s => s.id)]);
    const next = input.map((s, i): Strategy => {
      const old = s.id ? byId.get(s.id) : undefined;
      if (old) return old.label === labels[i] ? old : { id: old.id, label: labels[i] };
      const id = newId(labels[i], taken);
      taken.add(id);
      return { id, label: labels[i] };
    });

    for (const gone of current.filter(s => !ids.includes(s.id))) {
      const used = (await client.query(`SELECT COUNT(*)::int AS n FROM stock_positioning WHERE strategy_type = $1`, [gone.id])).rows[0].n;
      if (used === 0) continue;
      const to = Object.prototype.hasOwnProperty.call(moves, gone.id) ? moves[gone.id] : undefined;
      if (!to || !ids.includes(to)) {
        throw new StrategyError(`${used} ${used === 1 ? 'stock uses' : 'stocks use'} "${gone.label}". Choose where to move them.`);
      }
      await client.query(`UPDATE stock_positioning SET strategy_type = $2, updated_at = NOW() WHERE strategy_type = $1`, [gone.id, to]);
    }

    await client.query(
      `INSERT INTO app_settings (key, value, updated_at) VALUES ($1, $2, NOW())
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = NOW()`,
      [KEY, JSON.stringify(next)],
    );
    return next;
  });
}
