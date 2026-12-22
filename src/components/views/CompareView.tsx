import { useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Loader2,
  Play,
  Square,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { countCapacityViolations, formatINR } from '../../lib/costEngine.ts';
import {
  ALL_ALGORITHMS,
  type AlgorithmComparisonEntry,
  type Customer,
  type Depot,
  type NavSection,
  type OptimizationRun,
  type ServerHealth,
  type Workspace,
} from '../../types/routix.ts';

interface CompareViewProps {
  workspace: Workspace;
  depots: Depot[];
  customers: Customer[];
  comparison: AlgorithmComparisonEntry[];
  comparisonStale: boolean;
  comparing: boolean;
  health: ServerHealth | null;
  onCompareAll: (opts: {
    seconds: number;
    seed: number;
    useOsrmMatrix: boolean;
    fetchRoadGeometry: boolean;
  }) => void;
  onCancel: () => void;
  onInspectRun: (run: OptimizationRun) => void;
  onNavigate: (section: NavSection) => void;
}

export function CompareView({
  workspace,
  depots,
  customers,
  comparison,
  comparisonStale,
  comparing,
  health,
  onCompareAll,
  onCancel,
  onInspectRun,
  onNavigate,
}: CompareViewProps) {
  const [seconds, setSeconds] = useState(3);
  const [seed, setSeed] = useState(0);
  const [useOsrmMatrix, setUseOsrmMatrix] = useState(true);

  const isGeo = workspace.coordinateMode === 'geo';
  const activeDepots = depots.filter((d) => d.active);
  const canRun = activeDepots.length > 0 && customers.length > 0;

  // Always show EXACTLY the 6 required algorithms — merge live comparison state with catalog
  const rows: AlgorithmComparisonEntry[] = ALL_ALGORITHMS.map((meta) => {
    const existing = comparison.find((c) => c.algorithm === meta.id);
    if (existing) return existing;
    return {
      algorithm: meta.id,
      name: meta.name,
      shortName: meta.shortName,
      status: 'pending',
    };
  });

  const executed = rows.filter((r) => r.status === 'success' && r.run);
  const feasibleExecuted = executed.filter((r) => r.run!.feasible);
  const bestFeasible =
    feasibleExecuted.length > 0
      ? [...feasibleExecuted].sort((a, b) => a.run!.totalDistance - b.run!.totalDistance)[0]
      : null;

  const distanceChartData = executed.map((e) => ({
    name: e.shortName,
    distance: Number(e.run!.totalDistance.toFixed(2)),
    feasible: e.run!.feasible,
  }));

  const costChartData = executed
    .filter((e) => (e.run!.costSummary ? e.run!.costSummary.configuredRoutes > 0 : e.run!.totalCost > 0))
    .map((e) => ({
      name: e.shortName,
      cost: Number(
        (e.run!.costSummary?.totalEstimatedCost ?? e.run!.totalCost).toFixed(2),
      ),
    }));

  const timeChartData = executed.map((e) => ({
    name: e.shortName,
    timeSec: Number((e.run!.runtimeMs / 1000).toFixed(2)),
  }));

  const utilChartData = executed.map((e) => ({
    name: e.shortName,
    utilPct: Number(e.run!.vehicleUtilizationPct.toFixed(1)),
  }));

  const feasibilityChartData = executed.map((e) => {
    const r = e.run!;
    const served = r.routes.reduce((a, rt) => a + rt.customers.length, 0);
    const unassigned = r.unassignedCustomers.length;
    const violations = r.errors.length;
    return {
      name: e.shortName,
      served,
      unassigned,
      violations,
    };
  });

  const hasAnyCost = costChartData.length > 0;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col justify-between gap-4 border-b border-neutral-800 pb-5 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-white">
            Algorithm Comparison &amp; Performance
          </h1>
          <p className="mt-1 text-sm text-neutral-400">
            Side-by-side benchmark across the six required routing approaches on the active workspace dataset.
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {executed.length >= 2 && (
            <button
              onClick={() => onNavigate('results')}
              className="flex items-center gap-1.5 border border-neutral-700 px-3.5 py-2 text-xs font-medium text-neutral-200 transition hover:bg-neutral-900 whitespace-nowrap"
            >
              Best vs. Worst Analysis
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          )}
          {comparing ? (
            <button
              onClick={onCancel}
              className="flex items-center gap-2 border border-red-700 bg-red-950/40 px-4 py-2 text-xs font-semibold text-red-200 transition hover:bg-red-900/50 whitespace-nowrap"
            >
              <Square className="h-3 w-3 fill-current" />
              Cancel
            </button>
          ) : (
            <button
              onClick={() =>
                onCompareAll({
                  seconds: Math.max(1, Math.min(12, seconds)),
                  seed,
                  useOsrmMatrix: isGeo && useOsrmMatrix,
                  fetchRoadGeometry: false,
                })
              }
              disabled={!canRun}
              className="flex items-center gap-2 bg-white px-4 py-2 text-xs font-semibold text-black transition hover:bg-neutral-200 disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap"
            >
              <Play className="h-3.5 w-3.5 fill-current" />
              Run All 6 Algorithms
            </button>
          )}
        </div>
      </div>

      {/* Controls Bar */}
      <div className="flex flex-wrap items-end justify-between gap-4 border border-neutral-800 bg-[#0d0d0d] px-5 py-4 text-xs">
        <div className="flex flex-wrap items-end gap-4">
          <label className="block">
            <span className="mb-1 block text-neutral-400">Budget / Solver (sec)</span>
            <input
              type="number"
              min={1}
              max={12}
              value={seconds}
              disabled={comparing}
              onChange={(e) => setSeconds(Math.max(1, Math.min(12, Number(e.target.value) || 3)))}
              className="w-24 border border-neutral-700 bg-[#070707] px-3 py-1.5 font-mono text-white focus:border-white focus:outline-none disabled:opacity-50"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-neutral-400">Seed</span>
            <input
              type="number"
              value={seed}
              disabled={comparing}
              onChange={(e) => setSeed(Math.floor(Number(e.target.value) || 0))}
              className="w-24 border border-neutral-700 bg-[#070707] px-3 py-1.5 font-mono text-white focus:border-white focus:outline-none disabled:opacity-50"
            />
          </label>
          {isGeo && (
            <label className="mb-1.5 flex items-center gap-2 text-neutral-300">
              <input
                type="checkbox"
                checked={useOsrmMatrix}
                disabled={comparing}
                onChange={(e) => setUseOsrmMatrix(e.target.checked)}
                className="accent-white"
              />
              Use OSRM road distance matrix
            </label>
          )}
        </div>
        {health && (
          <div className="font-mono text-[11px] text-neutral-500">
            OR-Tools: {health.pythonOrtoolsAvailable ? `v${health.pythonOrtoolsVersion || 'ok'}` : 'not installed'} · PyVRP:{' '}
            {health.pythonPyvrpAvailable ? `v${health.pythonPyvrpVersion || 'ok'}` : 'not installed'}
          </div>
        )}
      </div>

      {comparisonStale && executed.length > 0 && (
        <div className="flex items-center gap-2.5 border border-amber-900/70 bg-amber-950/20 px-4 py-3 text-xs text-amber-200">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          Input data changed after the last benchmark run. Re-run all 6 algorithms to keep comparisons synchronized with Page 2.
        </div>
      )}

      {!canRun && (
        <div className="border border-neutral-800 bg-[#0d0d0d] p-7 text-xs text-neutral-400">
          Add at least one active depot and one customer on Page 2 (Input Data Management) before running comparisons.
        </div>
      )}

      {/* 6-Algorithm Metrics Table */}
      <div className="border border-neutral-800 bg-[#0d0d0d]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-800 px-5 py-3.5">
          <h2 className="text-sm font-semibold text-white">Six-Algorithm Comparison Matrix</h2>
          <span className="font-mono text-[11px] text-neutral-500 tabular">
            {executed.length} / 6 executed · {feasibleExecuted.length} feasible
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-neutral-800 text-neutral-500">
                <th className="px-5 py-3 font-medium">Algorithm</th>
                <th className="px-3 py-3 font-medium">Status</th>
                <th className="px-3 py-3 text-right font-medium">Distance ({workspace.distanceUnit})</th>
                <th className="px-3 py-3 text-right font-medium">Travel Time</th>
                <th className="px-3 py-3 text-right font-medium">Op. Cost (₹)</th>
                <th className="px-3 py-3 text-right font-medium">Vehicles</th>
                <th className="px-3 py-3 text-right font-medium">Served</th>
                <th className="px-3 py-3 text-right font-medium">Unassigned</th>
                <th className="px-3 py-3 text-right font-medium">Util. %</th>
                <th className="px-3 py-3 text-right font-medium">Violations</th>
                <th className="px-3 py-3 text-right font-medium">Exec Time</th>
                <th className="px-5 py-3 text-right font-medium">Route</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-neutral-800/80">
              {rows.map((entry) => {
                const r = entry.run;
                const isBest = bestFeasible?.algorithm === entry.algorithm;
                const served = r ? r.routes.reduce((s, rt) => s + rt.customers.length, 0) : 0;
                const capViol = r ? (r.capacityViolations ?? countCapacityViolations(r.errors)) : 0;
                const totalViol = r ? Math.max(capViol, r.errors.length) : 0;
                const rowHasCost = r?.costSummary ? r.costSummary.configuredRoutes > 0 : (r?.totalCost ?? 0) > 0;
                const isPythonAlg = entry.algorithm === 'ortools' || entry.algorithm === 'pyvrp';
                const liveInstalled =
                  entry.algorithm === 'ortools'
                    ? Boolean(health?.pythonOrtoolsAvailable)
                    : entry.algorithm === 'pyvrp'
                      ? Boolean(health?.pythonPyvrpAvailable)
                      : true;
                const liveVersion =
                  entry.algorithm === 'ortools'
                    ? health?.pythonOrtoolsVersion
                    : entry.algorithm === 'pyvrp'
                      ? health?.pythonPyvrpVersion
                      : undefined;
                const isStaleUnavailable =
                  entry.status === 'error' &&
                  isPythonAlg &&
                  liveInstalled &&
                  /not installed|unavailable in current runtime/i.test(entry.error ?? '');
                return (
                  <tr
                    key={entry.algorithm}
                    className={isBest ? 'bg-neutral-900/90' : 'hover:bg-neutral-900/40'}
                  >
                    <td className="px-5 py-3">
                      <div className="flex items-center gap-2 font-medium text-white">
                        <span>{entry.name}</span>
                        {liveVersion && (
                          <span className="font-mono text-[10px] font-normal text-neutral-500">
                            v{liveVersion}
                          </span>
                        )}
                        {isBest && (
                          <span className="border border-white px-1.5 py-0.5 font-mono text-[9px] uppercase">
                            Best
                          </span>
                        )}
                      </div>
                      {isStaleUnavailable ? (
                        <div className="mt-1 max-w-sm text-[11px] text-neutral-400">
                          Ready (v{liveVersion || 'installed'}) — click Run All 6 Algorithms to execute.
                        </div>
                      ) : (
                        entry.error && (
                          <div className="mt-1 max-w-sm text-[11px] text-amber-300">
                            {entry.error}
                          </div>
                        )
                      )}
                    </td>
                    <td className="px-3 py-3 text-[11px] whitespace-nowrap">
                      {entry.status === 'running' && (
                        <span className="inline-flex items-center gap-1.5 text-white">
                          <Loader2 className="h-3.5 w-3.5 animate-spin" /> Running
                        </span>
                      )}
                      {entry.status === 'pending' && (
                        <span className={isPythonAlg && liveInstalled ? 'text-neutral-300' : 'text-neutral-500'}>
                          {isPythonAlg && liveInstalled ? 'Ready' : 'Not Run'}
                        </span>
                      )}
                      {entry.status === 'error' && (
                        <span className={isStaleUnavailable ? 'text-neutral-300' : 'text-amber-300'}>
                          {isStaleUnavailable ? 'Ready' : 'Unavailable'}
                        </span>
                      )}
                      {entry.status === 'success' && r && (
                        <span
                          className={`inline-flex items-center gap-1 font-medium ${
                            r.feasible ? 'text-white' : 'text-red-400'
                          }`}
                        >
                          {r.feasible ? (
                            <CheckCircle2 className="h-3.5 w-3.5" />
                          ) : (
                            <AlertTriangle className="h-3.5 w-3.5" />
                          )}
                          {r.feasible ? 'Feasible' : 'Infeasible'}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-3 text-right font-mono text-white tabular">
                      {r ? r.totalDistance.toFixed(2) : '—'}
                    </td>
                    <td className="px-3 py-3 text-right font-mono text-neutral-300 tabular">
                      {r ? `${r.totalDurationMin.toFixed(0)}m` : '—'}
                    </td>
                    <td className="px-3 py-3 text-right font-mono text-neutral-200 tabular">
                      {r && rowHasCost
                        ? formatINR(r.costSummary?.totalEstimatedCost ?? r.totalCost)
                        : '—'}
                    </td>
                    <td className="px-3 py-3 text-right font-mono text-neutral-300 tabular">
                      {r ? r.routeCount : '—'}
                    </td>
                    <td className="px-3 py-3 text-right font-mono text-white tabular">
                      {r ? served : '—'}
                    </td>
                    <td
                      className={`px-3 py-3 text-right font-mono tabular ${
                        r && r.unassignedCustomers.length > 0 ? 'text-red-400' : 'text-neutral-400'
                      }`}
                    >
                      {r ? r.unassignedCustomers.length : '—'}
                    </td>
                    <td className="px-3 py-3 text-right font-mono text-neutral-300 tabular">
                      {r ? `${r.vehicleUtilizationPct.toFixed(1)}%` : '—'}
                    </td>
                    <td
                      className={`px-3 py-3 text-right font-mono tabular ${
                        totalViol > 0 ? 'text-red-400' : 'text-neutral-400'
                      }`}
                    >
                      {r ? totalViol : '—'}
                    </td>
                    <td className="px-3 py-3 text-right font-mono text-neutral-400 tabular">
                      {r ? `${(r.runtimeMs / 1000).toFixed(2)}s` : '—'}
                    </td>
                    <td className="px-5 py-3 text-right">
                      {r ? (
                        <button
                          onClick={() => {
                            onInspectRun(r);
                            onNavigate('optimize');
                          }}
                          className="border border-neutral-700 px-2.5 py-1 text-[11px] text-neutral-200 transition hover:bg-neutral-800 whitespace-nowrap"
                        >
                          Inspect
                        </button>
                      ) : (
                        <span className="text-neutral-600">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Non-duplicated Comparison Charts */}
      {executed.length > 0 && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <div className="border border-neutral-800 bg-[#0d0d0d] p-5">
            <h2 className="border-b border-neutral-800 pb-3 text-sm font-semibold text-white">
              Total Route Distance ({workspace.distanceUnit})
            </h2>
            <div className="mt-4 h-[250px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={distanceChartData} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
                  <CartesianGrid stroke="#1f1f1f" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="name" tick={{ fill: '#a3a3a3', fontSize: 10 }} axisLine={{ stroke: '#2a2a2a' }} tickLine={false} />
                  <YAxis tick={{ fill: '#737373', fontSize: 10 }} axisLine={false} tickLine={false} />
                  <Tooltip contentStyle={{ background: '#111111', border: '1px solid #333333', fontSize: '12px', color: '#fff' }} />
                  <Bar dataKey="distance" name={`Distance (${workspace.distanceUnit})`}>
                    {distanceChartData.map((d, i) => (
                      <Cell key={i} fill={d.feasible ? '#ffffff' : '#f59e0b'} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="border border-neutral-800 bg-[#0d0d0d] p-5">
            <h2 className="border-b border-neutral-800 pb-3 text-sm font-semibold text-white">
              Operational Cost (₹)
            </h2>
            <div className="mt-4 h-[250px] w-full">
              {!hasAnyCost ? (
                <div className="flex h-full items-center justify-center text-center text-xs text-neutral-500">
                  Configure fuel prices in Settings and vehicle cost rates in Page 2 to compare INR operational costs.
                </div>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={costChartData} margin={{ top: 8, right: 8, left: -8, bottom: 0 }}>
                    <CartesianGrid stroke="#1f1f1f" strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="name" tick={{ fill: '#a3a3a3', fontSize: 10 }} axisLine={{ stroke: '#2a2a2a' }} tickLine={false} />
                    <YAxis tick={{ fill: '#737373', fontSize: 10 }} axisLine={false} tickLine={false} />
                    <Tooltip
                      formatter={(value: unknown) => formatINR(Number(value))}
                      contentStyle={{ background: '#111111', border: '1px solid #333333', fontSize: '12px', color: '#fff' }}
                    />
                    <Bar dataKey="cost" name="Est. Cost (₹)" fill="#d4d4d4" />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </div>
          </div>

          <div className="border border-neutral-800 bg-[#0d0d0d] p-5">
            <h2 className="border-b border-neutral-800 pb-3 text-sm font-semibold text-white">
              Execution Time (seconds)
            </h2>
            <div className="mt-4 h-[250px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={timeChartData} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                  <CartesianGrid stroke="#1f1f1f" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="name" tick={{ fill: '#a3a3a3', fontSize: 10 }} axisLine={{ stroke: '#2a2a2a' }} tickLine={false} />
                  <YAxis tick={{ fill: '#737373', fontSize: 10 }} axisLine={false} tickLine={false} />
                  <Tooltip contentStyle={{ background: '#111111', border: '1px solid #333333', fontSize: '12px', color: '#fff' }} />
                  <Bar dataKey="timeSec" name="Runtime (s)" fill="#a3a3a3" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="border border-neutral-800 bg-[#0d0d0d] p-5">
            <h2 className="border-b border-neutral-800 pb-3 text-sm font-semibold text-white">
              Vehicle Capacity Utilisation (%)
            </h2>
            <div className="mt-4 h-[250px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={utilChartData} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                  <CartesianGrid stroke="#1f1f1f" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="name" tick={{ fill: '#a3a3a3', fontSize: 10 }} axisLine={{ stroke: '#2a2a2a' }} tickLine={false} />
                  <YAxis domain={[0, 100]} tick={{ fill: '#737373', fontSize: 10 }} axisLine={false} tickLine={false} />
                  <Tooltip contentStyle={{ background: '#111111', border: '1px solid #333333', fontSize: '12px', color: '#fff' }} />
                  <Bar dataKey="utilPct" name="Utilisation (%)" fill="#737373" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="border border-neutral-800 bg-[#0d0d0d] p-5 lg:col-span-2">
            <h2 className="border-b border-neutral-800 pb-3 text-sm font-semibold text-white">
              Feasibility &amp; Constraint Coverage (Served vs. Unassigned vs. Violations)
            </h2>
            <div className="mt-4 h-[260px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={feasibilityChartData} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                  <CartesianGrid stroke="#1f1f1f" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="name" tick={{ fill: '#a3a3a3', fontSize: 10 }} axisLine={{ stroke: '#2a2a2a' }} tickLine={false} />
                  <YAxis allowDecimals={false} tick={{ fill: '#737373', fontSize: 10 }} axisLine={false} tickLine={false} />
                  <Tooltip contentStyle={{ background: '#111111', border: '1px solid #333333', fontSize: '12px', color: '#fff' }} />
                  <Legend wrapperStyle={{ fontSize: '11px', color: '#a3a3a3' }} />
                  <Bar dataKey="served" name="Customers Served" fill="#ffffff" />
                  <Bar dataKey="unassigned" name="Unassigned" fill="#f59e0b" />
                  <Bar dataKey="violations" name="Constraint Violations" fill="#ef4444" />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
