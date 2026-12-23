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

const tooltipStyle = {
  background: '#111114',
  border: '1px solid #27272a',
  borderRadius: '8px',
  fontSize: '12px',
  color: '#f4f4f5',
};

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

  const formatTravelTime = (minutes: number): string => {
    const totalSec = Math.max(0, Math.round(minutes * 60));
    const h = Math.floor(totalSec / 3600);
    const m = Math.floor((totalSec % 3600) / 60);
    const s = totalSec % 60;
    if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m ${String(s).padStart(2, '0')}s`;
    return `${m}m ${String(s).padStart(2, '0')}s`;
  };

  const formatExecTime = (ms: number): string => {
    if (ms < 1000) return `${Math.round(ms)}ms`;
    return `${(ms / 1000).toFixed(3)}s`;
  };

  const distanceChartData = executed.map((e) => ({
    name: e.shortName,
    distance: Number(e.run!.totalDistance.toFixed(2)),
    feasible: e.run!.feasible,
  }));

  const costChartData = executed
    .filter((e) => (e.run!.costSummary ? e.run!.costSummary.configuredRoutes > 0 : e.run!.totalCost > 0))
    .map((e) => ({
      name: e.shortName,
      cost: Number((e.run!.costSummary?.totalEstimatedCost ?? e.run!.totalCost).toFixed(2)),
    }));

  const travelTimeChartData = executed.map((e) => ({
    name: e.shortName,
    durationMin: Number(e.run!.totalDurationMin.toFixed(2)),
    formatted: formatTravelTime(e.run!.totalDurationMin),
  }));

  const timeChartData = executed.map((e) => ({
    name: e.shortName,
    timeSec: Number((e.run!.runtimeMs / 1000).toFixed(3)),
    timeMs: Math.round(e.run!.runtimeMs),
  }));

  const utilChartData = executed.map((e) => ({
    name: e.shortName,
    utilPct: Number(e.run!.vehicleUtilizationPct.toFixed(1)),
  }));

  const feasibilityChartData = executed.map((e) => {
    const r = e.run!;
    return {
      name: e.shortName,
      served: r.routes.reduce((a, rt) => a + rt.customers.length, 0),
      unassigned: r.unassignedCustomers.length,
      violations: r.errors.length,
    };
  });

  const hasAnyCost = costChartData.length > 0;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <h1 className="text-xl font-semibold tracking-tight text-zinc-50">Compare</h1>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          {executed.length >= 2 && (
            <button
              onClick={() => onNavigate('results')}
              className="flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900/60 px-3.5 py-2 text-xs font-medium text-zinc-200 transition hover:border-zinc-700 hover:bg-zinc-800/70 whitespace-nowrap"
            >
              Results
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          )}
          {comparing ? (
            <button
              onClick={onCancel}
              className="flex items-center gap-1.5 rounded-lg border border-red-800/80 bg-red-950/30 px-4 py-2 text-xs font-medium text-red-200 transition hover:bg-red-900/40 whitespace-nowrap"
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
              className="flex items-center gap-1.5 rounded-lg bg-zinc-100 px-4 py-2 text-xs font-semibold text-zinc-950 transition hover:bg-white disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap"
            >
              <Play className="h-3.5 w-3.5 fill-current" />
              Run All 6
            </button>
          )}
        </div>
      </div>

      {/* Controls */}
      <div className="flex flex-wrap items-end justify-between gap-4 rounded-xl border border-zinc-800/80 bg-[#101013] px-5 py-4 text-xs">
        <div className="flex flex-wrap items-end gap-4">
          <label className="block">
            <span className="mb-1 block text-[11px] text-zinc-500">Budget (sec)</span>
            <input
              type="number"
              min={1}
              max={12}
              value={seconds}
              disabled={comparing}
              onChange={(e) => setSeconds(Math.max(1, Math.min(12, Number(e.target.value) || 3)))}
              className="w-24 rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-1.5 font-mono text-zinc-100 focus:border-zinc-500 focus:outline-none disabled:opacity-50"
            />
          </label>
          <label className="block">
            <span className="mb-1 block text-[11px] text-zinc-500">Seed</span>
            <input
              type="number"
              value={seed}
              disabled={comparing}
              onChange={(e) => setSeed(Math.floor(Number(e.target.value) || 0))}
              className="w-24 rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-1.5 font-mono text-zinc-100 focus:border-zinc-500 focus:outline-none disabled:opacity-50"
            />
          </label>
          {isGeo && (
            <label className="mb-1.5 flex items-center gap-2 text-zinc-400 hover:text-zinc-200">
              <input
                type="checkbox"
                checked={useOsrmMatrix}
                disabled={comparing}
                onChange={(e) => setUseOsrmMatrix(e.target.checked)}
                className="accent-zinc-100"
              />
              OSRM road matrix
            </label>
          )}
        </div>
        {health && (
          <div className="font-mono text-[11px] text-zinc-500">
            OR-Tools {health.pythonOrtoolsAvailable ? `v${health.pythonOrtoolsVersion || 'ok'}` : 'off'} · PyVRP{' '}
            {health.pythonPyvrpAvailable ? `v${health.pythonPyvrpVersion || 'ok'}` : 'off'}
          </div>
        )}
      </div>

      {comparisonStale && executed.length > 0 && (
        <div className="flex items-center gap-2.5 rounded-xl border border-amber-900/50 bg-amber-950/15 px-4 py-3 text-xs text-amber-300">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          Data changed since last run. Re-run to update metrics.
        </div>
      )}

      {!canRun && (
        <div className="rounded-xl border border-zinc-800/80 bg-[#101013] px-5 py-8 text-center text-xs text-zinc-500">
          Add an active depot and stop in Data to run comparisons.
        </div>
      )}

      {/* Comparison Matrix */}
      <div className="overflow-hidden rounded-xl border border-zinc-800/80 bg-[#101013]">
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-zinc-800/70 px-5 py-3.5">
          <h2 className="text-xs font-medium text-zinc-200">Benchmark Matrix</h2>
          <span className="font-mono text-[11px] text-zinc-500 tabular">
            {executed.length}/6 run · {feasibleExecuted.length} feasible
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead>
              <tr className="border-b border-zinc-800/70 text-[11px] text-zinc-500">
                <th className="px-5 py-3 font-medium">Algorithm</th>
                <th className="px-3 py-3 font-medium">Status</th>
                <th className="px-3 py-3 text-right font-medium">Distance ({workspace.distanceUnit})</th>
                <th className="px-3 py-3 text-right font-medium">Travel Time</th>
                <th className="px-3 py-3 text-right font-medium">Cost (₹)</th>
                <th className="px-3 py-3 text-right font-medium">Veh.</th>
                <th className="px-3 py-3 text-right font-medium">Served</th>
                <th className="px-3 py-3 text-right font-medium">Drop</th>
                <th className="px-3 py-3 text-right font-medium">Util.</th>
                <th className="px-3 py-3 text-right font-medium">Viol.</th>
                <th className="px-3 py-3 text-right font-medium">Exec</th>
                <th className="px-5 py-3 text-right font-medium" />
              </tr>
            </thead>
            <tbody className="divide-y divide-zinc-800/50">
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
                    className={`transition ${isBest ? 'bg-zinc-800/40' : 'hover:bg-zinc-800/25'}`}
                  >
                    <td className="px-5 py-3">
                      <div className="flex items-center gap-2 font-medium text-zinc-100">
                        <span>{entry.name}</span>
                        {liveVersion && (
                          <span className="font-mono text-[10px] font-normal text-zinc-500">
                            v{liveVersion}
                          </span>
                        )}
                        {isBest && (
                          <span className="text-[11px] font-medium text-emerald-400">· Best</span>
                        )}
                      </div>
                      {isStaleUnavailable ? (
                        <div className="mt-0.5 text-[11px] text-zinc-500">Ready — click Run All 6.</div>
                      ) : (
                        entry.error && (
                          <div className="mt-0.5 max-w-sm text-[11px] text-amber-300">{entry.error}</div>
                        )
                      )}
                    </td>
                    <td className="px-3 py-3 text-[11px] whitespace-nowrap">
                      {entry.status === 'running' && (
                        <span className="inline-flex items-center gap-1.5 text-zinc-200">
                          <Loader2 className="h-3.5 w-3.5 animate-spin" /> Running
                        </span>
                      )}
                      {entry.status === 'pending' && (
                        <span className={isPythonAlg && liveInstalled ? 'text-zinc-400' : 'text-zinc-600'}>
                          {isPythonAlg && liveInstalled ? 'Ready' : 'Idle'}
                        </span>
                      )}
                      {entry.status === 'error' && (
                        <span className={isStaleUnavailable ? 'text-zinc-400' : 'text-amber-300'}>
                          {isStaleUnavailable ? 'Ready' : 'Unavailable'}
                        </span>
                      )}
                      {entry.status === 'success' && r && (
                        <span
                          className={`inline-flex items-center gap-1 font-medium ${
                            r.feasible ? 'text-emerald-400' : 'text-red-400'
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
                    <td className="px-3 py-3 text-right font-mono text-zinc-100 tabular">
                      {r ? r.totalDistance.toFixed(2) : '—'}
                    </td>
                    <td
                      className="px-3 py-3 text-right font-mono text-zinc-300 tabular whitespace-nowrap"
                      title={r ? `${r.totalDurationMin.toFixed(2)} min` : undefined}
                    >
                      {r ? formatTravelTime(r.totalDurationMin) : '—'}
                    </td>
                    <td className="px-3 py-3 text-right font-mono text-zinc-200 tabular whitespace-nowrap">
                      {r && rowHasCost ? formatINR(r.costSummary?.totalEstimatedCost ?? r.totalCost) : '—'}
                    </td>
                    <td className="px-3 py-3 text-right font-mono text-zinc-300 tabular">
                      {r ? r.routeCount : '—'}
                    </td>
                    <td className="px-3 py-3 text-right font-mono text-zinc-100 tabular">
                      {r ? served : '—'}
                    </td>
                    <td
                      className={`px-3 py-3 text-right font-mono tabular ${
                        r && r.unassignedCustomers.length > 0 ? 'text-red-400' : 'text-zinc-500'
                      }`}
                    >
                      {r ? r.unassignedCustomers.length : '—'}
                    </td>
                    <td className="px-3 py-3 text-right font-mono text-zinc-300 tabular">
                      {r ? `${r.vehicleUtilizationPct.toFixed(1)}%` : '—'}
                    </td>
                    <td
                      className={`px-3 py-3 text-right font-mono tabular ${
                        totalViol > 0 ? 'text-red-400' : 'text-zinc-500'
                      }`}
                    >
                      {r ? totalViol : '—'}
                    </td>
                    <td
                      className="px-3 py-3 text-right font-mono text-zinc-300 tabular whitespace-nowrap"
                      title={r ? `${Math.round(r.runtimeMs)} ms` : undefined}
                    >
                      {r ? formatExecTime(r.runtimeMs) : '—'}
                    </td>
                    <td className="px-5 py-3 text-right">
                      {r ? (
                        <button
                          onClick={() => {
                            onInspectRun(r);
                            onNavigate('optimize');
                          }}
                          className="rounded-md border border-zinc-800 px-2.5 py-1 text-[11px] text-zinc-300 transition hover:border-zinc-600 hover:bg-zinc-800/70 hover:text-zinc-100 whitespace-nowrap"
                        >
                          Inspect
                        </button>
                      ) : (
                        <span className="text-zinc-600">—</span>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Charts */}
      {executed.length > 0 && (
        <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
          <div className="rounded-xl border border-zinc-800/80 bg-[#101013] p-5">
            <h2 className="border-b border-zinc-800/70 pb-3 text-xs font-medium text-zinc-200">
              Distance ({workspace.distanceUnit})
            </h2>
            <div className="mt-4 h-[230px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={distanceChartData} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
                  <CartesianGrid stroke="#27272a" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="name" tick={{ fill: '#a1a1aa', fontSize: 10 }} axisLine={{ stroke: '#27272a' }} tickLine={false} />
                  <YAxis tick={{ fill: '#71717a', fontSize: 10 }} axisLine={false} tickLine={false} />
                  <Tooltip contentStyle={tooltipStyle} />
                  <Bar dataKey="distance" name={`Distance (${workspace.distanceUnit})`} radius={[4, 4, 0, 0]}>
                    {distanceChartData.map((d, i) => (
                      <Cell key={i} fill={d.feasible ? '#f4f4f5' : '#f59e0b'} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="rounded-xl border border-zinc-800/80 bg-[#101013] p-5">
            <h2 className="border-b border-zinc-800/70 pb-3 text-xs font-medium text-zinc-200">
              Cost (₹)
            </h2>
            <div className="mt-4 h-[230px] w-full">
              {!hasAnyCost ? (
                <div className="flex h-full items-center justify-center text-xs text-zinc-500">
                  Configure fuel prices and vehicle rates to compare cost.
                </div>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={costChartData} margin={{ top: 8, right: 8, left: -8, bottom: 0 }}>
                    <CartesianGrid stroke="#27272a" strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="name" tick={{ fill: '#a1a1aa', fontSize: 10 }} axisLine={{ stroke: '#27272a' }} tickLine={false} />
                    <YAxis tick={{ fill: '#71717a', fontSize: 10 }} axisLine={false} tickLine={false} />
                    <Tooltip formatter={(value: unknown) => formatINR(Number(value))} contentStyle={tooltipStyle} />
                    <Bar dataKey="cost" name="Est. Cost (₹)" fill="#d4d4d8" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </div>
          </div>

          <div className="rounded-xl border border-zinc-800/80 bg-[#101013] p-5">
            <h2 className="border-b border-zinc-800/70 pb-3 text-xs font-medium text-zinc-200">
              Total Travel Time (min)
            </h2>
            <div className="mt-4 h-[230px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={travelTimeChartData} margin={{ top: 8, right: 8, left: -8, bottom: 0 }}>
                  <CartesianGrid stroke="#27272a" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="name" tick={{ fill: '#a1a1aa', fontSize: 10 }} axisLine={{ stroke: '#27272a' }} tickLine={false} />
                  <YAxis tick={{ fill: '#71717a', fontSize: 10 }} axisLine={false} tickLine={false} />
                  <Tooltip
                    formatter={(value: unknown) => {
                      const mins = Number(value);
                      return `${mins.toFixed(2)} min (${formatTravelTime(mins)})`;
                    }}
                    contentStyle={tooltipStyle}
                  />
                  <Bar dataKey="durationMin" name="Travel Time" fill="#e4e4e7" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="rounded-xl border border-zinc-800/80 bg-[#101013] p-5">
            <h2 className="border-b border-zinc-800/70 pb-3 text-xs font-medium text-zinc-200">
              Execution Time (sec)
            </h2>
            <div className="mt-4 h-[230px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={timeChartData} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
                  <CartesianGrid stroke="#27272a" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="name" tick={{ fill: '#a1a1aa', fontSize: 10 }} axisLine={{ stroke: '#27272a' }} tickLine={false} />
                  <YAxis tick={{ fill: '#71717a', fontSize: 10 }} axisLine={false} tickLine={false} />
                  <Tooltip
                    formatter={(value: unknown) => {
                      const sec = Number(value);
                      return `${sec.toFixed(3)}s (${Math.round(sec * 1000)}ms)`;
                    }}
                    contentStyle={tooltipStyle}
                  />
                  <Bar dataKey="timeSec" name="Runtime" fill="#a1a1aa" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="rounded-xl border border-zinc-800/80 bg-[#101013] p-5">
            <h2 className="border-b border-zinc-800/70 pb-3 text-xs font-medium text-zinc-200">
              Capacity Utilisation (%)
            </h2>
            <div className="mt-4 h-[230px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={utilChartData} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                  <CartesianGrid stroke="#27272a" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="name" tick={{ fill: '#a1a1aa', fontSize: 10 }} axisLine={{ stroke: '#27272a' }} tickLine={false} />
                  <YAxis domain={[0, 100]} tick={{ fill: '#71717a', fontSize: 10 }} axisLine={false} tickLine={false} />
                  <Tooltip contentStyle={tooltipStyle} />
                  <Bar dataKey="utilPct" name="Utilisation (%)" fill="#71717a" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>

          <div className="rounded-xl border border-zinc-800/80 bg-[#101013] p-5">
            <h2 className="border-b border-zinc-800/70 pb-3 text-xs font-medium text-zinc-200">
              Coverage &amp; Violations
            </h2>
            <div className="mt-4 h-[230px] w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={feasibilityChartData} margin={{ top: 8, right: 8, left: -16, bottom: 0 }}>
                  <CartesianGrid stroke="#27272a" strokeDasharray="3 3" vertical={false} />
                  <XAxis dataKey="name" tick={{ fill: '#a1a1aa', fontSize: 10 }} axisLine={{ stroke: '#27272a' }} tickLine={false} />
                  <YAxis allowDecimals={false} tick={{ fill: '#71717a', fontSize: 10 }} axisLine={false} tickLine={false} />
                  <Tooltip contentStyle={tooltipStyle} />
                  <Legend wrapperStyle={{ fontSize: '11px', color: '#a1a1aa' }} />
                  <Bar dataKey="served" name="Served" fill="#f4f4f5" radius={[3, 3, 0, 0]} />
                  <Bar dataKey="unassigned" name="Dropped" fill="#f59e0b" radius={[3, 3, 0, 0]} />
                  <Bar dataKey="violations" name="Violations" fill="#ef4444" radius={[3, 3, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
