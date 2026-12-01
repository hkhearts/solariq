import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { ProjectionYearRow } from '@shared/solarEngine';
import { formatInr } from '@/lib/api';

interface ProjectionChartsProps {
  projections: ProjectionYearRow[];
  grossCostInr: number;
  subsidyOrTaxShieldInr: number;
  netInvestmentInr: number;
  subsidyLabel?: string;
}

const CHART_TOOLTIP_STYLE = {
  backgroundColor: '#0b1713',
  borderColor: '#20342c',
  borderRadius: '8px',
  fontSize: '12px',
  color: '#edf6f1',
};

export function ProjectionCharts({
  projections,
  grossCostInr,
  subsidyOrTaxShieldInr,
  netInvestmentInr,
  subsidyLabel = 'Verified Subsidy / Tax Shield',
}: ProjectionChartsProps) {
  const capexData = [
    { name: 'Net Investment', value: Math.max(0, netInvestmentInr), color: '#34D3A2' },
    ...(subsidyOrTaxShieldInr > 0
      ? [{ name: subsidyLabel, value: subsidyOrTaxShieldInr, color: '#0EA5E9' }]
      : []),
  ];

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
      {/* 1. Cumulative Net Cash Flow & Payback Curve */}
      <div className="card p-5">
        <div className="mb-4">
          <h4 className="text-sm font-bold text-white">Cumulative Net Cash Flow & Payback</h4>
          <p className="text-xs text-ink-muted">
            Net cumulative savings after subtracting Net Investment ({formatInr(netInvestmentInr)})
          </p>
        </div>
        <div className="h-64">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={projections}>
              <defs>
                <linearGradient id="cashflowGrad" x1="0" y1="0" x2="0" y2="1">
                  <stop offset="5%" stopColor="#34D3A2" stopOpacity={0.35} />
                  <stop offset="95%" stopColor="#34D3A2" stopOpacity={0.02} />
                </linearGradient>
              </defs>
              <CartesianGrid strokeDasharray="3 3" stroke="#20342c" />
              <XAxis dataKey="year" stroke="#71857a" fontSize={11} tickFormatter={(v) => `Y${v}`} />
              <YAxis
                stroke="#71857a"
                fontSize={11}
                tickFormatter={(v) => `₹${(Number(v) / 100000).toFixed(1)}L`}
              />
              <Tooltip
                contentStyle={CHART_TOOLTIP_STYLE}
                formatter={(value: number) => [formatInr(value), 'Cumulative Net Cash Flow']}
                labelFormatter={(label) => `Year ${label}`}
              />
              <ReferenceLine y={0} stroke="#f59e0b" strokeDasharray="4 4" label={{ value: 'Break-Even', fill: '#f59e0b', fontSize: 10 }} />
              <Area
                type="monotone"
                dataKey="cumulativeNetCashFlowInr"
                stroke="#34D3A2"
                strokeWidth={2}
                fill="url(#cashflowGrad)"
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* 2. Annual Net Savings vs O&M Cost */}
      <div className="card p-5">
        <div className="mb-4">
          <h4 className="text-sm font-bold text-white">Annual Net Savings vs O&amp;M Cost</h4>
          <p className="text-xs text-ink-muted">Compounded tariff escalation minus annual maintenance</p>
        </div>
        <div className="h-64">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={projections}>
              <CartesianGrid strokeDasharray="3 3" stroke="#20342c" />
              <XAxis dataKey="year" stroke="#71857a" fontSize={11} tickFormatter={(v) => `Y${v}`} />
              <YAxis
                stroke="#71857a"
                fontSize={11}
                tickFormatter={(v) => `₹${Math.round(Number(v) / 1000)}k`}
              />
              <Tooltip
                contentStyle={CHART_TOOLTIP_STYLE}
                formatter={(value: number, name: string) => [formatInr(value), name]}
                labelFormatter={(label) => `Year ${label}`}
              />
              <Legend wrapperStyle={{ fontSize: '11px' }} />
              <Bar dataKey="annualNetSavingsInr" name="Annual Net Savings" fill="#0FA97A" radius={[3, 3, 0, 0]} />
              <Bar dataKey="maintenanceCostInr" name="O&M Cost" fill="#4C8DF6" radius={[3, 3, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* 3. Annual Solar Generation Curve (kWh) */}
      <div className="card p-5">
        <div className="mb-4">
          <h4 className="text-sm font-bold text-white">Annual Energy Generation (kWh)</h4>
          <p className="text-xs text-ink-muted">Includes annual PV module degradation modeling</p>
        </div>
        <div className="h-60">
          <ResponsiveContainer width="100%" height="100%">
            <AreaChart data={projections}>
              <CartesianGrid strokeDasharray="3 3" stroke="#20342c" />
              <XAxis dataKey="year" stroke="#71857a" fontSize={11} tickFormatter={(v) => `Y${v}`} />
              <YAxis stroke="#71857a" fontSize={11} />
              <Tooltip
                contentStyle={CHART_TOOLTIP_STYLE}
                formatter={(value: number) => [`${value.toLocaleString('en-IN')} kWh`, 'Generation']}
                labelFormatter={(label) => `Year ${label}`}
              />
              <Area
                type="monotone"
                dataKey="generationKwh"
                stroke="#0EA5E9"
                fill="#0EA5E9"
                fillOpacity={0.18}
                strokeWidth={2}
              />
            </AreaChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* 4. Installation Capex Breakdown */}
      <div className="card p-5">
        <div className="mb-4">
          <h4 className="text-sm font-bold text-white">Installation Cost &amp; Incentive Split</h4>
          <p className="text-xs text-ink-muted">Gross Capex: {formatInr(grossCostInr)}</p>
        </div>
        <div className="h-60 flex flex-col sm:flex-row items-center gap-4">
          <div className="w-full sm:w-1/2 h-48">
            <ResponsiveContainer width="100%" height="100%">
              <PieChart>
                <Pie
                  data={capexData}
                  dataKey="value"
                  nameKey="name"
                  innerRadius={45}
                  outerRadius={72}
                  paddingAngle={3}
                >
                  {capexData.map((entry) => (
                    <Cell key={entry.name} fill={entry.color} />
                  ))}
                </Pie>
                <Tooltip
                  contentStyle={CHART_TOOLTIP_STYLE}
                  formatter={(value: number) => formatInr(value)}
                />
              </PieChart>
            </ResponsiveContainer>
          </div>
          <div className="w-full sm:w-1/2 space-y-2 text-xs">
            <div className="rounded-lg border border-line bg-ink-mist p-3">
              <p className="text-ink-faint">Gross Capex</p>
              <p className="text-sm font-bold text-white">{formatInr(grossCostInr)}</p>
            </div>
            <div className="rounded-lg border border-sky-500/30 bg-sky-500/10 p-3">
              <p className="text-sky-400">{subsidyLabel}</p>
              <p className="text-sm font-bold text-white">{formatInr(subsidyOrTaxShieldInr)}</p>
            </div>
            <div className="rounded-lg border border-emerald-500/30 bg-emerald-500/10 p-3">
              <p className="text-emerald-300">Net Investment</p>
              <p className="text-sm font-bold text-white">{formatInr(netInvestmentInr)}</p>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
