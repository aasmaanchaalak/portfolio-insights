'use client';

import React from 'react';
import { useStrategies } from '../positioning/useStrategies';
import { RATIO_DEFS, formatRatio } from '../../../lib/ratios';

interface StockDetailsTabProps {
  stockCode: string | null;
  stockName: string;
  // Computed row from the Portfolio Insights table. When present it's used as-is,
  // since /api/portfolio only has the raw Screener fields.
  holding?: any;
  forwardIrrLabels?: string[];
  isAnalyst: boolean;
}

function fmt(val: any, prefix = '', suffix = '', decimals = 2): string {
  if (val === null || val === undefined) return 'N/A';
  const n = typeof val === 'number' ? val : parseFloat(val);
  if (isNaN(n)) return String(val);
  return `${prefix}${n.toLocaleString('en-IN', { maximumFractionDigits: decimals })}${suffix}`;
}

function pct(val: any): string {
  if (val === null || val === undefined) return 'N/A';
  const n = typeof val === 'number' ? val : parseFloat(val);
  if (isNaN(n)) return 'N/A';
  return `${n.toFixed(2)}%`;
}

function color(val: any): string | undefined {
  if (val === null || val === undefined) return undefined;
  const n = typeof val === 'number' ? val : parseFloat(val);
  if (isNaN(n)) return undefined;
  return n >= 0 ? 'var(--positive-color, #22c55e)' : 'var(--negative-color, #ef4444)';
}

interface Row {
  label: string;
  value: string;
  color?: string;
  analystHidden?: boolean;
}

interface Section {
  title: string;
  rows: Row[];
}

interface Sale { key: string; date: string; kind: 'Exit' | 'Partial sell'; account: string; qty: number; price: number | null; cost: number | null; proceeds: number | null; pnl: number | null; estimated: boolean }

const fmtAmt = (v: number | null) => (v == null ? '—' : (v < 0 ? '−₹' : '₹') + Math.abs(Math.round(v)).toLocaleString('en-IN'));
const fmtDay = (d: string) => new Date(d + 'T00:00:00').toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

/** Realised P&L on this stock: full exits plus partial sells from the ledger. Hidden from analysts. */
function RealisedSection({ codes, unrealised }: { codes: string[]; unrealised: number | null }) {
  const [sales, setSales] = React.useState<Sale[] | null>(null);
  const key = codes.join(',');
  React.useEffect(() => {
    if (!key) return;
    let cancelled = false;
    fetch(`/api/exits?codes=${encodeURIComponent(key)}`)
      .then(r => (r.ok ? r.json() : null))
      .then(d => {
        if (cancelled || !d) return;
        const out: Sale[] = [];
        for (const e of d.exits || []) {
          if (!e.quantity || !e.exitDate) continue;
          const cost = e.avgBuyPrice != null ? e.quantity * e.avgBuyPrice : null;
          const proceeds = e.exitPrice != null ? e.quantity * e.exitPrice : null;
          out.push({ key: `x${e.id}`, date: e.exitDate, kind: 'Exit', account: '', qty: e.quantity, price: e.exitPrice, cost, proceeds,
            pnl: cost != null && proceeds != null ? proceeds - cost : null, estimated: false });
        }
        for (const t of d.trims || []) {
          out.push({ key: `t${t.id}`, date: t.date, kind: 'Partial sell', account: t.portfolio || '', qty: t.quantity, price: t.price,
            cost: t.costBasis, proceeds: t.amount, pnl: t.costBasis != null ? t.amount - t.costBasis : null,
            estimated: t.priceSource === 'close' || t.priceSource === 'cost' });
        }
        setSales(out.sort((a, b) => b.date.localeCompare(a.date)));
      })
      .catch(() => { if (!cancelled) setSales([]); });
    return () => { cancelled = true; };
  }, [key]);

  if (!sales) return null;
  let pnl = 0, cost = 0, proceeds = 0, qty = 0;
  for (const s of sales) {
    qty += s.qty;
    if (s.pnl != null && s.cost != null && s.proceeds != null) { pnl += s.pnl; cost += s.cost; proceeds += s.proceeds; }
  }
  const rows: Row[] = sales.length === 0
    ? [{ label: 'Realised P&L', value: 'No sales recorded' }]
    : [
      { label: 'Realised P&L', value: fmtAmt(pnl), color: color(pnl) },
      { label: 'Return on Shares Sold', value: cost > 0 ? pct((pnl / cost) * 100) : 'N/A', color: cost > 0 ? color(pnl) : undefined },
      { label: 'Shares Sold', value: fmt(qty, '', ' shares', 0) },
      { label: 'Sale Proceeds', value: fmtAmt(proceeds) },
      ...(unrealised != null ? [{ label: 'Total P&L (realised + unrealised)', value: fmtAmt(pnl + unrealised), color: color(pnl + unrealised) }] : []),
    ];
  return (
    <div className="stock-details-section">
      <div className="stock-details-section-title">Realised</div>
      <div className="stock-details-grid">
        {rows.map(row => (
          <div key={row.label} className="stock-details-row">
            <span className="stock-details-label">{row.label}</span>
            <span className="stock-details-value" style={row.color ? { color: row.color } : undefined}>{row.value}</span>
          </div>
        ))}
      </div>
      {sales.length > 0 && (
        <div className="txn-table-wrap" style={{ marginTop: '0.6rem', maxHeight: 260 }}>
          <table className="txn-table">
            <thead>
              <tr><th>Sold</th><th>Type</th><th className="r">Qty</th><th className="r">Price</th><th className="r">P&amp;L</th></tr>
            </thead>
            <tbody>
              {sales.map(s => (
                <tr key={s.key}>
                  <td>{fmtDay(s.date)}</td>
                  <td>{s.kind}{s.account ? <span className="txn-code">{s.account}</span> : null}</td>
                  <td className="r">{fmt(s.qty, '', '', 2)}</td>
                  <td className="r">{fmt(s.price, '₹')}{s.estimated && <span className="ledger-est" title="Sale price not in the statement: the stock's last price at upload">est.</span>}</td>
                  <td className="r" style={{ color: color(s.pnl) }}>{fmtAmt(s.pnl)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

export function StockDetailsTab({ stockCode, stockName, holding, forwardIrrLabels = [], isAnalyst }: StockDetailsTabProps) {
  const strategies = useStrategies();
  const [fetched, setFetched] = React.useState<any>(null);
  const [loading, setLoading] = React.useState(!holding);
  const data = holding || fetched;

  React.useEffect(() => {
    if (!stockCode || holding) return;
    setLoading(true);
    // Re-use the main portfolio endpoint and find this stock
    fetch('/api/portfolio')
      .then(r => r.json())
      .then(json => {
        const stocks: any[] = json.stocks || json || [];
        const match = stocks.find((s: any) =>
          s.nseCode === stockCode || s.bseCode === stockCode
        );
        setFetched(match || null);
      })
      .catch(() => setFetched(null))
      .finally(() => setLoading(false));
  }, [stockCode, !!holding]);

  if (loading) return <div className="stock-details-loading">Loading...</div>;
  if (!data) return <div className="stock-details-loading">No data found for {stockName}.</div>;

  const sections: Section[] = [
    {
      title: 'Position',
      rows: [
        { label: 'Quantity', value: fmt(data.quantity, '', ' shares', 0), analystHidden: true },
        { label: 'Avg Buy Price', value: fmt(data.averageBuyPrice, '₹') },
        { label: 'Current Price', value: fmt(data.currentPrice, '₹') },
        { label: 'Invested Amount', value: fmt(data.investedAmount, '₹'), analystHidden: true },
        { label: 'Current Value', value: fmt(data.calculatedAmount, '₹'), analystHidden: true },
        { label: 'Absolute Gain', value: fmt(data.absoluteGain, '₹'), color: color(data.absoluteGain), analystHidden: true },
        { label: 'Gain %', value: pct(data.gainPercentage), color: color(data.gainPercentage) },
        { label: 'Weightage %', value: pct(data.weightage) },
        { label: 'Portfolio Contribution %', value: pct(data.portfolioContribution), color: color(data.portfolioContribution) },
        { label: 'Entry Date', value: data.entryDate ? new Date(data.entryDate).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' }) : 'N/A' },
        { label: 'Entry Price', value: fmt(data.entryPrice, '₹') },
        { label: 'Pledged Qty', value: fmt(data.pledgedQty, '', '', 0), analystHidden: true },
        { label: 'Free Qty', value: fmt(data.freeQty, '', '', 0), analystHidden: true },
        { label: 'Pledged Where', value: data.pledgedWhere || 'N/A', analystHidden: true },
      ],
    },
    {
      title: 'Returns',
      rows: [
        { label: '1 Day', value: pct(data.return1D), color: color(data.return1D) },
        { label: '1 Week', value: pct(data.return1W), color: color(data.return1W) },
        { label: '1 Month', value: pct(data.return1M), color: color(data.return1M) },
        { label: '3 Months', value: pct(data.return3M), color: color(data.return3M) },
        { label: '6 Months', value: pct(data.return6M), color: color(data.return6M) },
        { label: '1 Year', value: pct(data.return1Y), color: color(data.return1Y) },
        { label: 'IRR', value: pct(data.irr), color: color(data.irr) },
        ...forwardIrrLabels.map((label, i) => ({ label, value: pct(data[`fwdIrr${i}`]), color: color(data[`fwdIrr${i}`]) })),
      ],
    },
    {
      title: 'Fundamentals',
      rows: [
        { label: 'Industry', value: data.industry || 'N/A' },
        { label: 'Industry Group', value: data.industryGroup || 'N/A' },
        { label: 'Market Cap', value: fmt(data.marketCap, '₹', ' Cr', 0) },
        { label: '% of Mcap', value: data.positionPctOfMarketCap == null ? 'N/A' : `${data.positionPctOfMarketCap.toFixed(data.positionPctOfMarketCap < 0.01 ? 4 : 2)}%` },
        { label: 'P/E', value: fmt(data.priceToEarning) },
        { label: 'Profit Growth %', value: pct(data.yoyQuarterlyProfitGrowth), color: color(data.yoyQuarterlyProfitGrowth) },
        { label: 'Sales Growth %', value: pct(data.yoyQuarterlySalesGrowth), color: color(data.yoyQuarterlySalesGrowth) },
        { label: 'RSI', value: fmt(data.rsi) },
      ],
    },
    ...(['Profitability & Valuation', 'Operational', 'Solvency'] as const).map(group => ({
      title: group,
      rows: [
        ...(group === 'Profitability & Valuation' ? [{ label: 'ROCE %', value: pct(data.roce) }] : []),
        ...RATIO_DEFS.filter(d => d.group === group).map(d => ({ label: d.label, value: formatRatio(d, data[d.key]) })),
      ],
    })),
    {
      title: 'Technicals',
      rows: [
        { label: 'vs 50 DMA', value: pct(data.dma50ChangePercent), color: color(data.dma50ChangePercent) },
        { label: 'vs 200 DMA', value: pct(data.dma200ChangePercent), color: color(data.dma200ChangePercent) },
        { label: 'Down from 52W High', value: pct(data.downFrom52WeekHigh), color: color(data.downFrom52WeekHigh) },
        { label: 'Up from 52W Low', value: pct(data.upFrom52WeekLow), color: color(data.upFrom52WeekLow) },
        { label: 'Trend', value: data.trend || 'N/A' },
      ],
    },
    {
      title: 'Workflow',
      rows: [
        { label: 'Positioning', value: data.positioning?.actionIntent || 'N/A' },
        { label: 'Strategy', value: strategies.find(s => s.id === data.positioning?.strategyType)?.label || 'Not set' },
        { label: 'Assigned To', value: data.assignedTo || 'N/A' },
        { label: 'Remarks', value: data.remarks || 'N/A' },
      ],
    },
  ];

  const saleCodes = [...new Set([stockCode, data.nseCode, data.bseCode].filter(Boolean).map((c: any) => String(c).toUpperCase()))] as string[];

  return (
    <div className="stock-details-tab">
      {sections.map(section => {
        const visibleRows = section.rows.filter(r => !(isAnalyst && r.analystHidden));
        if (visibleRows.length === 0) return null;
        return (
          <div key={section.title} className="stock-details-section">
            <div className="stock-details-section-title">{section.title}</div>
            <div className="stock-details-grid">
              {visibleRows.map(row => (
                <div key={row.label} className="stock-details-row">
                  <span className="stock-details-label">{row.label}</span>
                  <span className="stock-details-value" style={row.color ? { color: row.color } : undefined}>
                    {row.value}
                  </span>
                </div>
              ))}
            </div>
          </div>
        );
      }).flatMap((el, i) => (i === 0 && !isAnalyst
        ? [el, <RealisedSection key="realised" codes={saleCodes} unrealised={holding && typeof data.absoluteGain === 'number' ? data.absoluteGain : null} />]
        : [el]))}
    </div>
  );
}
