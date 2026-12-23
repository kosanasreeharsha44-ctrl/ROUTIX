import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { formatINR } from '../../lib/costEngine.ts';
import type { Customer, Depot, OptimizationRun } from '../../types/routix.ts';

interface AnalyticsViewProps {
  depots: Depot[];
  customers: Customer[];
  latestRun: OptimizationRun | null;
  onRunOptimize: () => void;
}

const tooltipStyle = {
  background: '#111114',
  border: '1px solid #27272a',
  borderRadius: '8px',
  fontSize: '12px',
  color: '#f4f4f5',
};

export function AnalyticsView({ depots, customers, latestRun, onRunOptimize }: AnalyticsViewProps) {
  if (!latestRun) {
    return (
      <div className="flex flex-col items-center justify-center rounded-xl border border-zinc-800/80 bg-[#101013] px-6 py-14 text-center">
        <p className="text-xs text-zinc-400">No optimization result yet.</p>
        <button
          onClick={onRunOptimize}
          className="mt-4 rounded-lg bg-zinc-100 px-4 py-2 text-xs font-semibold text-zinc-950 transition hover:bg-white"
        >
          Run Optimization
        </button>
      </div>
    );
  }

  const cs = latestRun.costSummary;
  const hasConfiguredCost = cs ? cs.configuredRoutes > 0 : latestRun.totalCost > 0;

  const routeUtilData = latestRun.routes.map((r) => ({
    name: r.vehicleCode,
    load: r.load,
    slack: Math.max(0, Number((r.vehicleCapacity - r.load).toFixed(1))),
    distance: Number((r.roadDistance ?? r.distance).toFixed(2)),
    utilPct: r.utilizationPct,
  }));

  const depotSummary = depots
    .filter((d) => d.active)
    .map((d) => {
      const assignedRoutes = latestRun.routes.filter((r) => r.depotCode === d.code);
      return {
        depot: d.code,
        routes: assignedRoutes.length,
        stops: assignedRoutes.reduce((a, r) => a + r.customers.length, 0),
        load: Number(assignedRoutes.reduce((a, r) => a + r.load, 0).toFixed(1)),
        distance: Number(assignedRoutes.reduce((a, r) => a + (r.roadDistance ?? r.distance), 0).toFixed(2)),
        cost: Number(assignedRoutes.reduce((a, r) => a + r.totalCost, 0).toFixed(2)),
      };
    });

  const costPieData = cs
    ? [
        { name: 'Fuel', value: cs.totalFuelCost },
        { name: 'Driver', value: cs.totalDriverCost },
        { name: 'Maint.', value: cs.totalMaintenanceCost },
        { name: 'Other', value: cs.totalOtherExpense },
        { name: 'Fixed', value: cs.totalFixedCost },
      ].filter((d) => d.value > 0)
    : [
        { name: 'Variable', value: Number(latestRun.totalVariableCost.toFixed(2)) },
        { name: 'Fixed', value: Number(latestRun.totalFixedCost.toFixed(2)) },
      ].filter((d) => d.value > 0);

  const piePalette = ['#f4f4f5', '#a1a1aa', '#71717a', '#52525b', '#3f3f46'];

  const maxDemand = Math.max(1, ...customers.map((c) => c.demand));
  const step = Math.max(1, Math.ceil(maxDemand / 5));
  const bins = Array.from({ length: 5 }, (_, idx) => {
    const low = idx * step;
    const high = (idx + 1) * step;
    const count = customers.filter((c) =>
      idx === 4 ? c.demand >= low : c.demand >= low && c.demand < high,
    ).length;
    return { range: `${low}–${high}`, count };
  });

  const unusedCapacity = Math.max(0, latestRun.totalCapacityDeployed - latestRun.totalDemandServed);
  const fuelSummaryParts = cs
    ? Object.entries(cs.totalFuelConsumedByUnit)
        .filter(([, v]) => (v ?? 0) > 0)
        .map(([unit, v]) => `${Number(v).toFixed(2)} ${unit}`)
    : [];

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
        <h2 className="text-sm font-medium text-zinc-200">Fleet Analytics</h2>
        <span className="font-mono text-[11px] text-zinc-500">
          {latestRun.algorithm.toUpperCase()} · {latestRun.distanceSource} · {latestRun.distanceUnit}
        </span>
      </div>

      {/* KPI Strip */}
      <div className="grid grid-cols-2 divide-y divide-zinc-800/70 overflow-hidden rounded-xl border border-zinc-800/80 bg-[#101013] lg:grid-cols-4 lg:divide-x lg:divide-y-0">
        <div className="px-5 py-4">
          <div className="text-[11px] text-zinc-500">Utilization</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold text-zinc-50 tabular">
            {latestRun.vehicleUtilizationPct.toFixed(1)}%
          </div>
          <div className="mt-1 font-mono text-[11px] text-zinc-500 tabular">
            {latestRun.totalDemandServed} / {latestRun.totalCapacityDeployed}
          </div>
        </div>
        <div className="px-5 py-4">
          <div className="text-[11px] text-zinc-500">Spare Capacity</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold text-zinc-50 tabular">
            {unusedCapacity.toFixed(1)}
          </div>
          <div className="mt-1 text-[11px] text-zinc-500">Available units</div>
        </div>
        <div className="px-5 py-4">
          <div className="text-[11px] text-zinc-500">Est. Cost (₹)</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold text-zinc-50 tabular">
            {hasConfiguredCost ? formatINR(latestRun.totalCost) : '—'}
          </div>
          <div className="mt-1 font-mono text-[11px] text-zinc-500 tabular">
            {cs?.costPerKm != null ? `${formatINR(cs.costPerKm)}/km` : 'Unconfigured'}
          </div>
        </div>
        <div className="px-5 py-4">
          <div className="text-[11px] text-zinc-500">Fuel Used</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold text-zinc-50 tabular">
            {fuelSummaryParts.length > 0 ? fuelSummaryParts.join(' · ') : '—'}
          </div>
          <div className="mt-1 truncate text-[11px] text-zinc-500">
            {cs ? cs.priceSourceName : 'Unconfigured'}
          </div>
        </div>
      </div>

      {/* Charts Grid */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="rounded-xl border border-zinc-800/80 bg-[#101013] p-5">
          <h3 className="border-b border-zinc-800/70 pb-3 text-xs font-medium text-zinc-200">
            Load vs. Spare
          </h3>
          <div className="mt-4 h-[240px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={routeUtilData} margin={{ top: 8, right: 8, left: -14, bottom: 0 }}>
                <CartesianGrid stroke="#27272a" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="name" tick={{ fill: '#a1a1aa', fontSize: 10 }} axisLine={{ stroke: '#27272a' }} tickLine={false} />
                <YAxis tick={{ fill: '#71717a', fontSize: 10 }} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={tooltipStyle} />
                <Legend wrapperStyle={{ fontSize: '11px', color: '#a1a1aa' }} />
                <Bar dataKey="load" name="Load" stackId="a" fill="#f4f4f5" />
                <Bar dataKey="slack" name="Spare" stackId="a" fill="#27272a" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-xl border border-zinc-800/80 bg-[#101013] p-5">
          <h3 className="border-b border-zinc-800/70 pb-3 text-xs font-medium text-zinc-200">
            Distance by Vehicle ({latestRun.distanceUnit})
          </h3>
          <div className="mt-4 h-[240px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={routeUtilData} margin={{ top: 8, right: 8, left: -14, bottom: 0 }}>
                <CartesianGrid stroke="#27272a" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="name" tick={{ fill: '#a1a1aa', fontSize: 10 }} axisLine={{ stroke: '#27272a' }} tickLine={false} />
                <YAxis tick={{ fill: '#71717a', fontSize: 10 }} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={tooltipStyle} />
                <Bar dataKey="distance" name={`Distance (${latestRun.distanceUnit})`} fill="#d4d4d8" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="rounded-xl border border-zinc-800/80 bg-[#101013] p-5">
          <h3 className="border-b border-zinc-800/70 pb-3 text-xs font-medium text-zinc-200">
            Cost Breakdown (₹)
          </h3>
          <div className="mt-4 h-[230px] w-full">
            {costPieData.length === 0 ? (
              <div className="flex h-full items-center justify-center text-xs text-zinc-500">
                Configure fuel prices and vehicle efficiency to view breakdown.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={costPieData}
                    dataKey="value"
                    nameKey="name"
                    innerRadius={58}
                    outerRadius={86}
                    stroke="#101013"
                    strokeWidth={2}
                  >
                    {costPieData.map((_, i) => (
                      <Cell key={i} fill={piePalette[i % piePalette.length]} />
                    ))}
                  </Pie>
                  <Tooltip formatter={(value: unknown) => formatINR(Number(value))} contentStyle={tooltipStyle} />
                  <Legend wrapperStyle={{ fontSize: '11px', color: '#a1a1aa' }} />
                </PieChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        <div className="rounded-xl border border-zinc-800/80 bg-[#101013] p-5">
          <h3 className="border-b border-zinc-800/70 pb-3 text-xs font-medium text-zinc-200">
            Demand Distribution
          </h3>
          <div className="mt-4 h-[230px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={bins} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                <CartesianGrid stroke="#27272a" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="range" tick={{ fill: '#a1a1aa', fontSize: 11 }} axisLine={{ stroke: '#27272a' }} tickLine={false} />
                <YAxis allowDecimals={false} tick={{ fill: '#71717a', fontSize: 11 }} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={tooltipStyle} />
                <Bar dataKey="count" name="Stops" fill="#a1a1aa" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Depot Summary */}
      <div className="overflow-hidden rounded-xl border border-zinc-800/80 bg-[#101013]">
        <div className="border-b border-zinc-800/70 px-5 py-3.5">
          <h3 className="text-xs font-medium text-zinc-200">Depot Summary</h3>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-zinc-800/70 text-[11px] text-zinc-500">
                <th className="px-5 py-3 font-medium">Depot</th>
                <th className="px-4 py-3 text-right font-medium">Routes</th>
                <th className="px-4 py-3 text-right font-medium">Stops</th>
                <th className="px-4 py-3 text-right font-medium">Load</th>
                <th className="px-4 py-3 text-right font-medium">Distance ({latestRun.distanceUnit})</th>
                <th className="px-5 py-3 text-right font-medium">Cost (₹)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800/50">
              {depotSummary.map((row) => (
                <tr key={row.depot} className="hover:bg-zinc-800/30">
                  <td className="px-5 py-2.5 font-mono font-medium text-zinc-100">{row.depot}</td>
                  <td className="px-4 py-2.5 text-right font-mono text-zinc-300 tabular">{row.routes}</td>
                  <td className="px-4 py-2.5 text-right font-mono text-zinc-300 tabular">{row.stops}</td>
                  <td className="px-4 py-2.5 text-right font-mono text-zinc-100 tabular">{row.load}</td>
                  <td className="px-4 py-2.5 text-right font-mono text-zinc-300 tabular">{row.distance.toFixed(2)}</td>
                  <td className="px-5 py-2.5 text-right font-mono text-zinc-100 tabular">
                    {hasConfiguredCost ? formatINR(row.cost) : '—'}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
