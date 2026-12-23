import { useState } from 'react';
import { AlertTriangle, CheckCircle2, Eye, Trash2 } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { countCapacityViolations, formatINR } from '../../lib/costEngine.ts';
import type { OptimizationRun } from '../../types/routix.ts';

interface HistoryViewProps {
  runs: OptimizationRun[];
  activeRunId: string | null;
  onInspectRun: (run: OptimizationRun) => void;
  onDeleteRun: (id: string) => void;
}

const tooltipStyle = {
  background: '#111114',
  border: '1px solid #27272a',
  borderRadius: '8px',
  fontSize: '12px',
  color: '#f4f4f5',
};

const formatExecTime = (ms: number): string =>
  ms < 1000 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(3)}s`;

export function HistoryView({ runs, activeRunId, onInspectRun, onDeleteRun }: HistoryViewProps) {
  const [selectedIds, setSelectedIds] = useState<string[]>([]);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) =>
      prev.includes(id)
        ? prev.filter((x) => x !== id)
        : prev.length < 4
          ? [...prev, id]
          : [...prev.slice(1), id],
    );
  };

  const comparedRuns = runs.filter((r) => selectedIds.includes(r.id));
  const feasibleCompared = comparedRuns.filter((r) => r.feasible);
  const bestDist =
    feasibleCompared.length > 0
      ? Math.min(...feasibleCompared.map((r) => r.totalDistance))
      : comparedRuns.length > 0
        ? Math.min(...comparedRuns.map((r) => r.totalDistance))
        : 0;

  const compareChartData = comparedRuns.map((r) => ({
    name: `${r.algorithm} #${r.seed}`,
    distance: Number(r.totalDistance.toFixed(2)),
    cost: Number(r.totalCost.toFixed(2)),
  }));

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-4">
        <h1 className="text-xl font-semibold tracking-tight text-zinc-50">History</h1>
        {runs.length > 0 && (
          <span className="font-mono text-xs text-zinc-500 tabular">{runs.length} runs</span>
        )}
      </div>

      {comparedRuns.length >= 2 && (
        <div className="grid grid-cols-1 gap-6 rounded-xl border border-zinc-700/80 bg-[#101013] p-5 xl:grid-cols-2">
          <div>
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-xs font-medium text-zinc-200">Selected Runs</h2>
              <button
                onClick={() => setSelectedIds([])}
                className="text-xs text-zinc-400 transition hover:text-zinc-100"
              >
                Clear
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-zinc-800/70 text-[11px] text-zinc-500">
                    <th className="py-2 pr-3 font-medium">Run</th>
                    <th className="px-3 py-2 text-right font-medium">Distance</th>
                    <th className="px-3 py-2 text-right font-medium">Delta</th>
                    <th className="px-3 py-2 text-right font-medium">Cost (₹)</th>
                    <th className="px-3 py-2 text-right font-medium">Viol.</th>
                    <th className="py-2 pl-3 text-right font-medium">Exec</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-800/50 font-mono">
                  {comparedRuns.map((r) => {
                    const deltaPct = bestDist > 0 ? ((r.totalDistance - bestDist) / bestDist) * 100 : 0;
                    const hasCost = r.costSummary ? r.costSummary.configuredRoutes > 0 : r.totalCost > 0;
                    const capViol = r.capacityViolations ?? countCapacityViolations(r.errors);
                    return (
                      <tr key={r.id}>
                        <td className="py-2.5 pr-3 font-sans text-zinc-100">
                          <div className="font-medium">{r.label}</div>
                          <div className="font-mono text-[10px] text-zinc-500">
                            {r.algorithm}{r.feasible ? '' : ' · infeasible'}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-right text-zinc-100 tabular">
                          {r.totalDistance.toFixed(2)}
                        </td>
                        <td
                          className={`px-3 py-2.5 text-right tabular ${
                            r.feasible && deltaPct === 0 ? 'font-medium text-emerald-400' : 'text-zinc-400'
                          }`}
                        >
                          {r.feasible && deltaPct === 0 ? 'Best' : `${deltaPct >= 0 ? '+' : ''}${deltaPct.toFixed(1)}%`}
                        </td>
                        <td className="px-3 py-2.5 text-right text-zinc-300 tabular">
                          {hasCost ? formatINR(r.totalCost) : '—'}
                        </td>
                        <td className={`px-3 py-2.5 text-right tabular ${capViol > 0 ? 'text-red-400' : 'text-zinc-500'}`}>
                          {capViol}
                        </td>
                        <td className="py-2.5 pl-3 text-right text-zinc-300 tabular whitespace-nowrap">
                          {formatExecTime(r.runtimeMs)}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <div className="h-[220px] w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={compareChartData} margin={{ top: 8, right: 8, left: -12, bottom: 0 }}>
                <CartesianGrid stroke="#27272a" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="name" tick={{ fill: '#a1a1aa', fontSize: 10 }} axisLine={{ stroke: '#27272a' }} tickLine={false} />
                <YAxis yAxisId="dist" tick={{ fill: '#a1a1aa', fontSize: 10 }} axisLine={false} tickLine={false} />
                <YAxis yAxisId="cost" orientation="right" tick={{ fill: '#71717a', fontSize: 10 }} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={tooltipStyle} />
                <Bar yAxisId="dist" dataKey="distance" name="Distance" fill="#f4f4f5" radius={[4, 4, 0, 0]} />
                <Bar yAxisId="cost" dataKey="cost" name="Cost (₹)" fill="#52525b" radius={[4, 4, 0, 0]} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      <div className="overflow-hidden rounded-xl border border-zinc-800/80 bg-[#101013]">
        {runs.length === 0 ? (
          <div className="px-6 py-16 text-center text-xs text-zinc-500">
            No optimization runs recorded yet.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-zinc-800/70 text-[11px] text-zinc-500">
                  <th className="w-10 px-4 py-3 font-medium">Cmp</th>
                  <th className="px-3 py-3 font-medium">Label</th>
                  <th className="px-3 py-3 font-medium">Algorithm</th>
                  <th className="px-3 py-3 text-right font-medium">Distance</th>
                  <th className="px-3 py-3 text-right font-medium">Cost (₹)</th>
                  <th className="px-3 py-3 text-right font-medium">Drop</th>
                  <th className="px-3 py-3 text-right font-medium">Exec</th>
                  <th className="px-3 py-3 font-medium">Status</th>
                  <th className="px-5 py-3 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/50">
                {runs.map((r) => {
                  const isChecked = selectedIds.includes(r.id);
                  const isActive = activeRunId === r.id;
                  const hasCost = r.costSummary ? r.costSummary.configuredRoutes > 0 : r.totalCost > 0;
                  return (
                    <tr
                      key={r.id}
                      className={`transition ${isActive ? 'bg-zinc-800/45' : 'hover:bg-zinc-800/25'}`}
                    >
                      <td className="px-4 py-2.5">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => toggleSelect(r.id)}
                          aria-label={`Compare run ${r.label}`}
                          className="accent-zinc-100"
                        />
                      </td>
                      <td className="px-3 py-2.5">
                        <div className="font-medium text-zinc-100">{r.label}</div>
                        <div className="text-[11px] text-zinc-500">
                          {new Date(r.createdAt).toLocaleString('en-IN')} · {r.distanceSource}
                        </div>
                      </td>
                      <td className="px-3 py-2.5 font-mono text-zinc-300">
                        {r.algorithm}
                        {r.adaptiveReport?.enabled ? <span className="ml-1 text-[10px] text-zinc-500">auto</span> : null}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono text-zinc-100 tabular whitespace-nowrap">
                        {r.totalDistance.toFixed(2)} {r.distanceUnit}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono text-zinc-300 tabular whitespace-nowrap">
                        {hasCost ? formatINR(r.totalCost) : '—'}
                      </td>
                      <td className={`px-3 py-2.5 text-right font-mono tabular ${(r.unassignedCustomers?.length ?? 0) > 0 ? 'text-red-400' : 'text-zinc-500'}`}>
                        {r.unassignedCustomers?.length ?? 0}
                      </td>
                      <td className="px-3 py-2.5 text-right font-mono text-zinc-300 tabular whitespace-nowrap">
                        {formatExecTime(r.runtimeMs)}
                      </td>
                      <td className="px-3 py-2.5 whitespace-nowrap">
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
                      </td>
                      <td className="px-5 py-2.5 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            onClick={() => onInspectRun(r)}
                            title="Inspect"
                            className="rounded-md p-1.5 text-zinc-400 transition hover:bg-zinc-800 hover:text-zinc-100"
                          >
                            <Eye className="h-3.5 w-3.5" />
                          </button>
                          <button
                            onClick={() => {
                              setSelectedIds((prev) => prev.filter((id) => id !== r.id));
                              onDeleteRun(r.id);
                            }}
                            title="Delete"
                            className="rounded-md p-1.5 text-zinc-500 transition hover:bg-red-950/50 hover:text-red-400"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
