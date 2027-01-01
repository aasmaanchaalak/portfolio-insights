// Positioning System Types

export type Conviction = 'high' | 'medium' | 'low';
export type StrategyType = string; // id of a Strategy below
export type ActionIntent = 'add' | 'hold' | 'trim' | 'exit';
export type TimeHorizon = 'long_term' | 'medium_term' | 'short_term';

export interface StockPositioning {
  conviction: Conviction;
  strategyType: StrategyType;
  actionIntent: ActionIntent;
  timeHorizon?: TimeHorizon;
}

// Display labels for UI
export const CONVICTION_LABELS: Record<Conviction, string> = {
  high: 'High',
  medium: 'Medium',
  low: 'Low',
};

export const ACTION_LABELS: Record<ActionIntent, string> = {
  add: 'Add',
  hold: 'Hold',
  trim: 'Trim',
  exit: 'Exit',
};

export const TIME_HORIZON_LABELS: Record<TimeHorizon, string> = {
  long_term: 'Long Term',
  medium_term: 'Medium Term',
  short_term: 'Short Term',
};

// Default positioning for new stocks
export const DEFAULT_POSITIONING: StockPositioning = {
  conviction: 'medium',
  strategyType: 'core_compounder',
  actionIntent: 'hold',
};

// All values for each dimension (for filters and dropdowns)
export const ALL_CONVICTIONS: Conviction[] = ['high', 'medium', 'low'];
export const ALL_ACTIONS: ActionIntent[] = ['add', 'hold', 'trim', 'exit'];
export const ALL_TIME_HORIZONS: TimeHorizon[] = ['long_term', 'medium_term', 'short_term'];

// Strategy buckets are edited in Admin → Strategy Buckets (lib/strategies.ts);
// these apply until the list is first changed.
export interface Strategy {
  id: string;
  label: string;
  short?: string; // chip label of a built-in bucket; dropped once it is renamed
}

export const DEFAULT_STRATEGIES: Strategy[] = [
  { id: 'core_compounder', label: 'Core Compounder', short: 'Core' },
  { id: 'cyclical', label: 'Cyclical' },
  { id: 'optionality', label: 'Optionality' },
  { id: 'special_situation', label: 'Special Situation', short: 'Special' },
  { id: 'trading', label: 'Trading' },
];
export const MAX_STRATEGIES = 20;
export const MAX_STRATEGY_LABEL = 40;

/** Short label for chips, filters and the Dashboard. */
export const strategyLabel = (strategies: Strategy[], id: string): string => {
  const s = strategies.find(x => x.id === id);
  return s ? s.short || s.label : id;
};

/** Strategy given to a stock that has none chosen yet. */
export const defaultStrategyId = (strategies: Strategy[]): string =>
  (strategies.find(s => s.id === DEFAULT_POSITIONING.strategyType) ?? strategies[0]).id;
