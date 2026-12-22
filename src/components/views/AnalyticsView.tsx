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

export function AnalyticsView({ depots, customers, latestRun, onRunOptimize }: AnalyticsViewProps) {
  if (!latestRun) {
    return (
      <div className="space-y-6">
        <div className="border-b border-neutral-800 pb-5">
          <h1 className="text-2xl font-semibold tracking-tight text-white">Analytics</h1>
        </div>
        <div className="flex flex-col items-center justify-center border border-neutral-800 bg-[#0d0d0d] px-6 py-20 text-center">
          <p className="text-sm text-neutral-300">No optimization result yet.</p>
          <button
            onClick={onRunOptimize}
            className="mt-5 bg-white px-4 py-2 text-xs font-semibold text-black transition hover:bg-neutral-200"
          >
            Run Optimization
          </button>
        </div>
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
        { name: 'Fuel (₹)', value: cs.totalFuelCost },
        { name: 'Driver (₹)', value: cs.totalDriverCost },
        { name: 'Maintenance (₹)', value: cs.totalMaintenanceCost },
        { name: 'Other (₹)', value: cs.totalOtherExpense },
        { name: 'Fixed (₹)', value: cs.totalFixedCost },
      ].filter((d) => d.value > 0)
    : [
        { name: 'Variable (₹)', value: Number(latestRun.totalVariableCost.toFixed(2)) },
        { name: 'Fixed (₹)', value: Number(latestRun.totalFixedCost.toFixed(2)) },
      ].filter((d) => d.value > 0);

  const piePalette = ['#ffffff', '#a3a3a3', '#737373', '#525252', '#333333'];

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
      <div className="flex flex-col justify-between gap-2 border-b border-neutral-800 pb-5 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-white">Analytics</h1>
          <p className="mt-1 font-mono text-xs text-neutral-400">
            {latestRun.label} · {latestRun.algorithm} · {latestRun.feasible ? 'Feasible' : 'Infeasible'}
          </p>
        </div>
        <span className="font-mono text-xs text-neutral-500">
          {latestRun.distanceSource.toUpperCase()} · {latestRun.distanceUnit}
        </span>
      </div>

      {/* KPI Row */}
      <div className="grid grid-cols-2 border border-neutral-800 bg-[#0d0d0d] lg:grid-cols-4">
        <div className="border-b border-r border-neutral-800 p-5 lg:border-b-0">
          <div className="text-xs text-neutral-500">Fleet Utilization</div>
          <div className="mt-2 font-mono text-2xl font-semibold text-white tabular">
            {latestRun.vehicleUtilizationPct.toFixed(1)}%
          </div>
          <div className="mt-1 text-xs text-neutral-500 tabular">
            {latestRun.totalDemandServed} / {latestRun.totalCapacityDeployed}
          </div>
        </div>
        <div className="border-b border-neutral-800 p-5 lg:border-b-0 lg:border-r">
          <div className="text-xs text-neutral-500">Unused Capacity</div>
          <div className="mt-2 font-mono text-2xl font-semibold text-white tabular">
            {unusedCapacity.toFixed(1)}
          </div>
          <div className="mt-1 text-xs text-neutral-500">Spare capacity</div>
        </div>
        <div className="border-r border-neutral-800 p-5">
          <div className="text-xs text-neutral-500">Est. Fleet Cost (₹)</div>
          <div className="mt-2 font-mono text-2xl font-semibold text-white tabular">
            {hasConfiguredCost ? formatINR(latestRun.totalCost) : '—'}
          </div>
          <div className="mt-1 text-xs text-neutral-500 tabular">
            {cs?.costPerKm != null ? `${formatINR(cs.costPerKm)}/km` : 'Configure fuel & vehicle rates'}
          </div>
        </div>
        <div className="p-5">
          <div className="text-xs text-neutral-500">Fuel Consumed</div>
          <div className="mt-2 font-mono text-2xl font-semibold text-white tabular">
            {fuelSummaryParts.length > 0 ? fuelSummaryParts.join(' · ') : '—'}
          </div>
          <div className="mt-1 text-xs text-neutral-500">
            {cs ? cs.priceSourceName : 'Unconfigured'}
          </div>
        </div>
      </div>

      {cs && (
        <div className="flex flex-wrap items-center justify-between gap-2 border border-neutral-800 bg-[#0d0d0d] px-5 py-3 text-[11px] text-neutral-400">
          <span>{cs.disclaimer}</span>
          <span className="font-mono">
            Source: {cs.priceSourceName}
            {cs.priceLocation ? ` (${cs.priceLocation})` : ''}
            {cs.priceLastUpdated ? ` · ${new Date(cs.priceLastUpdated).toLocaleString('en-IN')}` : ''}
          </span>
        </div>
      )}

      {/* Charts Grid */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="border border-neutral-800 bg-[#0d0d0d] p-5">
          <h2 className="border-b border-neutral-800 pb-3 text-sm font-semibold text-white">
            Vehicle Load vs. Spare Capacity
          </h2>
          <div className="mt-4 h-[270px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={routeUtilData} margin={{ top: 8, right: 8, left: -14, bottom: 0 }}>
                <CartesianGrid stroke="#1f1f1f" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="name" tick={{ fill: '#a3a3a3', fontSize: 10 }} axisLine={{ stroke: '#2a2a2a' }} tickLine={false} />
                <YAxis tick={{ fill: '#737373', fontSize: 10 }} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={{ background: '#111111', border: '1px solid #333333', fontSize: '12px', color: '#fff' }} />
                <Legend wrapperStyle={{ fontSize: '11px', color: '#a3a3a3' }} />
                <Bar dataKey="load" name="Load" stackId="a" fill="#ffffff" />
                <Bar dataKey="slack" name="Spare" stackId="a" fill="#2e2e2e" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="border border-neutral-800 bg-[#0d0d0d] p-5">
          <h2 className="border-b border-neutral-800 pb-3 text-sm font-semibold text-white">
            Route Distance ({latestRun.distanceUnit})
          </h2>
          <div className="mt-4 h-[270px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={routeUtilData} margin={{ top: 8, right: 8, left: -14, bottom: 0 }}>
                <CartesianGrid stroke="#1f1f1f" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="name" tick={{ fill: '#a3a3a3', fontSize: 10 }} axisLine={{ stroke: '#2a2a2a' }} tickLine={false} />
                <YAxis tick={{ fill: '#737373', fontSize: 10 }} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={{ background: '#111111', border: '1px solid #333333', fontSize: '12px', color: '#fff' }} />
                <Bar dataKey="distance" name={`Distance (${latestRun.distanceUnit})`} fill="#d4d4d4" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="border border-neutral-800 bg-[#0d0d0d] p-5">
          <h2 className="border-b border-neutral-800 pb-3 text-sm font-semibold text-white">
            Estimated Cost Breakdown (₹)
          </h2>
          <div className="mt-4 h-[250px] w-full">
            {costPieData.length === 0 ? (
              <div className="flex h-full items-center justify-center text-xs text-neutral-500">
                Set fuel prices in Settings and vehicle efficiency in Vehicles to compute ₹ cost breakdown.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <PieChart>
                  <Pie
                    data={costPieData}
                    dataKey="value"
                    nameKey="name"
                    innerRadius={62}
                    outerRadius={92}
                    stroke="#0d0d0d"
                    strokeWidth={2}
                  >
                    {costPieData.map((_, i) => (
                      <Cell key={i} fill={piePalette[i % piePalette.length]} />
                    ))}
                  </Pie>
                  <Tooltip
                    formatter={(value: unknown) => formatINR(Number(value))}
                    contentStyle={{ background: '#111111', border: '1px solid #333333', fontSize: '12px', color: '#fff' }}
                  />
                  <Legend wrapperStyle={{ fontSize: '11px', color: '#a3a3a3' }} />
                </PieChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>

        <div className="border border-neutral-800 bg-[#0d0d0d] p-5">
          <h2 className="border-b border-neutral-800 pb-3 text-sm font-semibold text-white">
            Customer Demand Distribution
          </h2>
          <div className="mt-4 h-[250px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={bins} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                <CartesianGrid stroke="#1f1f1f" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="range" tick={{ fill: '#a3a3a3', fontSize: 11 }} axisLine={{ stroke: '#2a2a2a' }} tickLine={false} />
                <YAxis allowDecimals={false} tick={{ fill: '#737373', fontSize: 11 }} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={{ background: '#111111', border: '1px solid #333333', fontSize: '12px', color: '#fff' }} />
                <Bar dataKey="count" name="Customers" fill="#a3a3a3" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      </div>

      {/* Depot Summary */}
      <div className="border border-neutral-800 bg-[#0d0d0d]">
        <div className="border-b border-neutral-800 px-5 py-3.5">
          <h2 className="text-sm font-semibold text-white">Depot Summary</h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-neutral-800 text-neutral-500">
                <th className="px-5 py-3 font-medium">Depot</th>
                <th className="px-4 py-3 text-right font-medium">Routes</th>
                <th className="px-4 py-3 text-right font-medium">Stops</th>
                <th className="px-4 py-3 text-right font-medium">Load</th>
                <th className="px-4 py-3 text-right font-medium">Distance ({latestRun.distanceUnit})</th>
                <th className="px-5 py-3 text-right font-medium">Est. Cost (₹)</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-800/80">
              {depotSummary.map((row) => (
                <tr key={row.depot} className="hover:bg-neutral-900/50">
                  <td className="px-5 py-3 font-mono font-semibold text-white">{row.depot}</td>
                  <td className="px-4 py-3 text-right font-mono text-neutral-300 tabular">{row.routes}</td>
                  <td className="px-4 py-3 text-right font-mono text-neutral-300 tabular">{row.stops}</td>
                  <td className="px-4 py-3 text-right font-mono text-white tabular">{row.load}</td>
                  <td className="px-4 py-3 text-right font-mono text-neutral-300 tabular">{row.distance.toFixed(2)}</td>
                  <td className="px-5 py-3 text-right font-mono text-white tabular">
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
