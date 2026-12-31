'use client';

import React from 'react';
import { MetricDef, MetricEnrichedItem, formatMetricValue } from '../../lib/portfolioMetrics';
import { DISTRIBUTION_DEFS, computeDistribution } from '../../lib/metricDistribution';

interface Props {
  items: MetricEnrichedItem[];
  selected: MetricDef;
}

const NAMES_SHOWN = 4;

/** Quality Trends, below the chart: where the portfolio stands now. */
export const MetricDistribution: React.FC<Props> = ({ items, selected }) => {
  const def = DISTRIBUTION_DEFS[selected.key];
  const buckets = computeDistribution(items, selected.key);
  const maxWeight = Math.max(...buckets.map(r => r.weight), 0);
  const fmt = (v: number | null) => (v === null ? '—' : formatMetricValue(v, selected.format));

  return (
    <div className="chart-card portfolio-value-card">
      <h3>{def.label}: distribution</h3>
      <p className="chart-subtitle">Share of portfolio value in each bucket, current holdings</p>
      <div className="metric-dist">
        {buckets.map(r => (
          <div key={r.label} className="metric-dist-row">
            <div className="metric-dist-label">
              <strong>{r.label}</strong>
              {r.range && <span>{r.range}</span>}
            </div>
            <div>
              <div className="metric-dist-track">
                <div
                  className={`metric-dist-fill${r.missing ? ' missing' : ''}`}
                  style={{ width: `${maxWeight > 0 ? (r.weight / maxWeight) * 100 : 0}%` }}
                />
              </div>
              {r.count > 0 && (
                <div
                  className="metric-dist-names"
                  title={r.stocks.map(s => `${s.name}: ${fmt(s.value)} (${s.weight.toFixed(1)}% weight)`).join('\n')}
                >
                  {r.stocks.slice(0, NAMES_SHOWN).map(s => s.name).join(', ')}
                  {r.count > NAMES_SHOWN && ` +${r.count - NAMES_SHOWN} more`}
                </div>
              )}
            </div>
            <div className="metric-dist-value">
              <strong>{r.weight.toFixed(1)}%</strong>
              <span>{r.count} {r.count === 1 ? 'stock' : 'stocks'}</span>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
