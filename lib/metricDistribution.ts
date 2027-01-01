/**
 * Current spread of each Quality Trends metric across the holdings: weightage
 * per bucket, plus simple average and median. Computed from today's data only;
 * nothing here is stored or trended.
 */

import { MetricDef, MetricEnrichedItem } from './portfolioMetrics';

type MetricKey = MetricDef['key'];

interface BucketDef {
  label: string;
  range: string;
  /** Upper bound, exclusive. The last bucket has none. */
  below: number;
}

interface DistributionDef {
  /** What is measured per stock (the trend's label describes the average). */
  label: string;
  value: (item: MetricEnrichedItem, totalValue: number) => number | null;
  buckets: BucketDef[];
  /** Name of the row for stocks without a usable value. */
  missingLabel?: string;
}

export interface BucketResult {
  label: string;
  range: string;
  weight: number;
  count: number;
  /** Largest holding first. */
  stocks: { name: string; weight: number; value: number | null }[];
  missing?: boolean;
}

/** Each stock counted equally; the trend's latest point is the weighted average. */
export interface MetricStats {
  avg: number | null;
  median: number | null;
}

const b = (label: string, range: string, below = Infinity): BucketDef => ({ label, range, below });
const pctFrom = (price: number | null, base: number | null) =>
  price !== null && base ? ((price - base) / base) * 100 : null;

const growthBuckets = [
  b('Declining', 'below 0%', 0), b('Low', '0–10%', 10), b('Medium', '10–25%', 25),
  b('High', '25–50%', 50), b('Very high', '50%+'),
];
const dmaBuckets = [
  b('Far below', 'more than 10% below', -10), b('Below', '0–10% below', 0), b('Above', '0–10% above', 10),
  b('Well above', '10–25% above', 25), b('Stretched', '25%+ above'),
];
const returnBuckets = [
  b('Deep loss', 'below −20%', -20), b('Loss', '−20% to 0%', 0), b('Modest gain', '0–25%', 25),
  b('Good gain', '25–100%', 100), b('Multibagger', '100%+'),
];

export const DISTRIBUTION_DEFS: Record<MetricKey, DistributionDef> = {
  avgROCE: {
    label: 'ROCE', value: i => i.roce,
    buckets: [b('Low', 'below 10%', 10), b('Medium', '10–20%', 20), b('High', '20–30%', 30), b('Very high', '30%+')],
  },
  avgRSI: {
    label: 'RSI', value: i => i.rsi,
    buckets: [b('Oversold', 'below 30', 30), b('Weak', '30–45', 45), b('Neutral', '45–55', 55), b('Strong', '55–70', 70), b('Overbought', '70+')],
  },
  avgProfitGrowth: { label: 'Profit growth (YoY quarterly)', value: i => i.yoyQuarterlyProfitGrowth, buckets: growthBuckets },
  avgSalesGrowth: { label: 'Sales growth (YoY quarterly)', value: i => i.yoyQuarterlySalesGrowth, buckets: growthBuckets },
  avgPE: {
    // Like the trend, only positive P/Es count.
    label: 'P/E', value: i => (i.priceToEarning !== null && i.priceToEarning > 0 ? i.priceToEarning : null),
    buckets: [b('Low', 'below 15', 15), b('Medium', '15–30', 30), b('High', '30–50', 50), b('Very high', '50–80', 80), b('Extreme', '80+')],
    missingLabel: 'Loss-making / no P/E',
  },
  avgMarketCap: {
    label: 'Market cap (₹ Cr)', value: i => i.marketCap,
    buckets: [
      b('Micro cap', 'below ₹1,000 Cr', 1000), b('Small cap', '₹1,000–5,000 Cr', 5000), b('Small cap 2', '₹5,000–10,000 Cr', 10000),
      b('Mid cap', '₹10,000–50,000 Cr', 50000), b('Large cap', '₹50,000 Cr+'),
    ],
  },
  avgDMA50: { label: 'vs 50 DMA', value: i => pctFrom(i.currentPrice, i.dma50), buckets: dmaBuckets },
  avgDMA200: { label: 'vs 200 DMA', value: i => pctFrom(i.currentPrice, i.dma200), buckets: dmaBuckets },
  avgDownFrom52WH: {
    label: 'Down from 52W high', value: i => i.downFrom52WeekHigh,
    buckets: [b('Near high', 'within 5%', 5), b('Slightly off', '5–15% down', 15), b('Corrected', '15–30% down', 30), b('Deep fall', '30%+ down')],
  },
  avgUpFrom52WL: {
    label: 'Up from 52W low', value: i => i.upFrom52WeekLow,
    buckets: [b('Near low', 'within 10%', 10), b('Recovering', '10–30% up', 30), b('Strong', '30–75% up', 75), b('Very strong', '75%+ up')],
  },
  weightedAllTimeGain: { label: 'All-time gain', value: i => i.gainPercentage, buckets: returnBuckets },
  weighted1YReturn: { label: '1Y return', value: i => i.return1Y, buckets: returnBuckets },
  top5Concentration: {
    label: 'Position size (% of portfolio)',
    value: (i, total) => (total > 0 && i.calculatedAmount ? (i.calculatedAmount / total) * 100 : null),
    buckets: [b('Very small', 'below 1%', 1), b('Small', '1–2%', 2), b('Medium', '2–5%', 5), b('Large', '5–10%', 10), b('Very large', '10%+')],
  },
};

const held = (items: MetricEnrichedItem[]) => items.filter(i => (i.calculatedAmount ?? 0) > 0);
const valueTotal = (items: MetricEnrichedItem[]) => items.reduce((sum, i) => sum + (i.calculatedAmount ?? 0), 0);
const usable = (v: number | null): v is number => v !== null && Number.isFinite(v);

/** Weightages are of the whole portfolio, so buckets plus "No data" add to 100%. */
export function computeDistribution(items: MetricEnrichedItem[], key: MetricKey): BucketResult[] {
  const def = DISTRIBUTION_DEFS[key];
  const rows = held(items);
  const total = valueTotal(rows);
  const results: BucketResult[] = def.buckets.map(({ label, range }) => ({ label, range, weight: 0, count: 0, stocks: [] }));
  const missing: BucketResult = { label: def.missingLabel ?? 'No data', range: '', weight: 0, count: 0, stocks: [], missing: true };

  rows.forEach(item => {
    const value = def.value(item, total);
    const weight = ((item.calculatedAmount ?? 0) / total) * 100;
    const bucket = usable(value) ? results[def.buckets.findIndex(d => value < d.below)] : missing;
    bucket.weight += weight;
    bucket.count += 1;
    bucket.stocks.push({ name: item.name ?? '', weight, value: usable(value) ? value : null });
  });

  const all = missing.count > 0 ? [...results, missing] : results;
  all.forEach(r => r.stocks.sort((x, y) => y.weight - x.weight));
  return all;
}

export function computeMetricStats(items: MetricEnrichedItem[], key: MetricKey): MetricStats {
  const def = DISTRIBUTION_DEFS[key];
  const rows = held(items);
  const total = valueTotal(rows);
  const sorted = rows.map(i => def.value(i, total)).filter(usable).sort((x, y) => x - y);
  if (sorted.length === 0) return { avg: null, median: null };

  const mid = Math.floor(sorted.length / 2);
  return {
    avg: sorted.reduce((s, v) => s + v, 0) / sorted.length,
    median: sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2,
  };
}
