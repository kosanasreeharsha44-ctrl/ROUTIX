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
      <div className="border-b border-neutral-800 pb-5">
        <h1 className="text-2xl font-semibold tracking-tight text-white">History &amp; Comparison</h1>
      </div>

      {comparedRuns.length >= 2 && (
        <div className="grid grid-cols-1 gap-6 border border-neutral-700 bg-[#0d0d0d] p-5 xl:grid-cols-2">
          <div>
            <div className="mb-3 flex items-center justify-between">
              <h2 className="text-sm font-semibold text-white">Selected Runs</h2>
              <button
                onClick={() => setSelectedIds([])}
                className="text-xs text-neutral-400 hover:text-white"
              >
                Clear
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-neutral-800 text-neutral-500">
                    <th className="py-2 pr-3 font-medium">Run</th>
                    <th className="px-3 py-2 text-right font-medium">Distance</th>
                    <th className="px-3 py-2 text-right font-medium">Delta</th>
                    <th className="px-3 py-2 text-right font-medium">Est. Cost (₹)</th>
                    <th className="px-3 py-2 text-right font-medium">Cap. Viol.</th>
                    <th className="py-2 pl-3 text-right font-medium">Time</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-800/70 font-mono">
                  {comparedRuns.map((r) => {
                    const deltaPct = bestDist > 0 ? ((r.totalDistance - bestDist) / bestDist) * 100 : 0;
                    const hasCost = r.costSummary ? r.costSummary.configuredRoutes > 0 : r.totalCost > 0;
                    const capViol = r.capacityViolations ?? countCapacityViolations(r.errors);
                    return (
                      <tr key={r.id}>
                        <td className="py-2.5 pr-3 font-sans text-white">
                          <div className="font-medium">{r.label}</div>
                          <div className="font-mono text-[10px] text-neutral-500">
                            {r.algorithm}{r.feasible ? '' : ' · infeasible'}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 text-right text-white tabular">
                          {r.totalDistance.toFixed(2)}
                        </td>
                        <td
                          className={`px-3 py-2.5 text-right tabular ${
                            r.feasible && deltaPct === 0 ? 'font-semibold text-white' : 'text-neutral-400'
                          }`}
                        >
                          {r.feasible && deltaPct === 0 ? 'Best' : `${deltaPct >= 0 ? '+' : ''}${deltaPct.toFixed(1)}%`}
                        </td>
                        <td className="px-3 py-2.5 text-right text-neutral-300 tabular">
                          {hasCost ? formatINR(r.totalCost) : '—'}
                        </td>
                        <td className={`px-3 py-2.5 text-right tabular ${capViol > 0 ? 'text-red-400' : 'text-neutral-400'}`}>
                          {capViol}
                        </td>
                        <td className="py-2.5 pl-3 text-right text-neutral-400 tabular">
                          {(r.runtimeMs / 1000).toFixed(2)}s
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
                <CartesianGrid stroke="#1f1f1f" strokeDasharray="3 3" vertical={false} />
                <XAxis dataKey="name" tick={{ fill: '#a3a3a3', fontSize: 10 }} axisLine={{ stroke: '#2a2a2a' }} tickLine={false} />
                <YAxis yAxisId="dist" tick={{ fill: '#a3a3a3', fontSize: 10 }} axisLine={false} tickLine={false} />
                <YAxis yAxisId="cost" orientation="right" tick={{ fill: '#737373', fontSize: 10 }} axisLine={false} tickLine={false} />
                <Tooltip contentStyle={{ background: '#111111', border: '1px solid #333333', fontSize: '12px', color: '#fff' }} />
                <Bar yAxisId="dist" dataKey="distance" name="Total Distance" fill="#ffffff" />
                <Bar yAxisId="cost" dataKey="cost" name="Est. Cost (₹)" fill="#525252" />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>
      )}

      <div className="border border-neutral-800 bg-[#0d0d0d]">
        {runs.length === 0 ? (
          <div className="px-6 py-16 text-center text-sm text-neutral-500">
            No optimization runs recorded.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-neutral-800 text-neutral-500">
                  <th className="w-10 px-4 py-3 font-medium">Cmp</th>
                  <th className="px-3 py-3 font-medium">Label</th>
                  <th className="px-3 py-3 font-medium">Algorithm</th>
                  <th className="px-3 py-3 text-right font-medium">Switches</th>
                  <th className="px-3 py-3 text-right font-medium">Distance</th>
                  <th className="px-3 py-3 text-right font-medium">Est. Cost (₹)</th>
                  <th className="px-3 py-3 text-right font-medium">Unassigned</th>
                  <th className="px-3 py-3 font-medium">Status</th>
                  <th className="px-5 py-3 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-800/80">
                {runs.map((r) => {
                  const isChecked = selectedIds.includes(r.id);
                  const isActive = activeRunId === r.id;
                  const hasCost = r.costSummary ? r.costSummary.configuredRoutes > 0 : r.totalCost > 0;
                  const switchCount = r.adaptiveReport?.switchEvents?.length ?? 0;
                  return (
                    <tr
                      key={r.id}
                      className={`transition ${isActive ? 'bg-neutral-800/60' : 'hover:bg-neutral-900/50'}`}
                    >
                      <td className="px-4 py-3">
                        <input
                          type="checkbox"
                          checked={isChecked}
                          onChange={() => toggleSelect(r.id)}
                          aria-label={`Compare run ${r.label}`}
                          className="accent-white"
                        />
                      </td>
                      <td className="px-3 py-3">
                        <div className="font-medium text-white">{r.label}</div>
                        <div className="text-[11px] text-neutral-500">
                          {new Date(r.createdAt).toLocaleString('en-IN')} · {r.distanceSource}
                        </div>
                      </td>
                      <td className="px-3 py-3 font-mono text-neutral-300">
                        {r.algorithm}
                        {r.adaptiveReport?.enabled ? <span className="ml-1 text-[10px] text-neutral-500">auto</span> : null}
                      </td>
                      <td className="px-3 py-3 text-right font-mono text-neutral-400 tabular">{switchCount}</td>
                      <td className="px-3 py-3 text-right font-mono text-white tabular">
                        {r.totalDistance.toFixed(2)} {r.distanceUnit}
                      </td>
                      <td className="px-3 py-3 text-right font-mono text-neutral-300 tabular">
                        {hasCost ? formatINR(r.totalCost) : '—'}
                      </td>
                      <td className={`px-3 py-3 text-right font-mono tabular ${(r.unassignedCustomers?.length ?? 0) > 0 ? 'text-red-400' : 'text-neutral-400'}`}>
                        {r.unassignedCustomers?.length ?? 0}
                      </td>
                      <td className="px-3 py-3">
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
                      </td>
                      <td className="px-5 py-3 text-right">
                        <div className="inline-flex items-center gap-2">
                          <button
                            onClick={() => onInspectRun(r)}
                            title="Inspect"
                            className="p-1 text-neutral-400 transition hover:text-white"
                          >
                            <Eye className="h-3.5 w-3.5" />
                          </button>
                          <button
                            onClick={() => {
                              setSelectedIds((prev) => prev.filter((id) => id !== r.id));
                              onDeleteRun(r.id);
                            }}
                            title="Delete"
                            className="p-1 text-neutral-500 transition hover:text-red-400"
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
