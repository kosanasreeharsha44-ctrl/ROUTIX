import { AlertTriangle, ArrowRight, CheckCircle2, Trophy } from 'lucide-react';
import { formatINR } from '../../lib/costEngine.ts';
import type {
  AlgorithmComparisonEntry,
  Customer,
  Depot,
  NavSection,
  OptimizationRun,
} from '../../types/routix.ts';
import { AnalyticsView } from './AnalyticsView.tsx';

interface ResultsViewProps {
  depots: Depot[];
  customers: Customer[];
  latestRun: OptimizationRun | null;
  comparison: AlgorithmComparisonEntry[];
  comparisonStale: boolean;
  onNavigate: (section: NavSection) => void;
  onInspectRun: (run: OptimizationRun) => void;
}

function rankKey(run: OptimizationRun): [number, number, number, number, number] {
  return [
    run.feasible ? 0 : 1,
    run.unassignedCustomers.length,
    run.errors.length,
    run.totalDistance,
    run.runtimeMs,
  ];
}

function compareRuns(a: OptimizationRun, b: OptimizationRun): number {
  const ka = rankKey(a);
  const kb = rankKey(b);
  for (let i = 0; i < ka.length; i++) {
    if (ka[i] !== kb[i]) return ka[i] - kb[i];
  }
  return 0;
}

const formatExecTime = (ms: number): string =>
  ms < 1000 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(3)}s`;

const formatTravelTime = (minutes: number): string => {
  const sec = Math.max(0, Math.round(minutes * 60));
  const h = Math.floor(sec / 3600);
  const m = Math.floor((sec % 3600) / 60);
  const s = sec % 60;
  return h > 0
    ? `${h}h ${String(m).padStart(2, '0')}m ${String(s).padStart(2, '0')}s`
    : `${m}m ${String(s).padStart(2, '0')}s`;
};

export function ResultsView({
  depots,
  customers,
  latestRun,
  comparison,
  comparisonStale,
  onNavigate,
  onInspectRun,
}: ResultsViewProps) {
  const executed = comparison.filter((e) => e.status === 'success' && e.run);
  const sorted = [...executed].sort((a, b) => compareRuns(a.run!, b.run!));
  const bestEntry = sorted.length > 0 ? sorted[0] : null;
  const worstEntry = sorted.length >= 2 ? sorted[sorted.length - 1] : null;
  const activeRunForAnalytics = bestEntry?.run ?? latestRun;

  const insights: string[] = [];
  if (bestEntry?.run && worstEntry?.run) {
    const b = bestEntry.run;
    const w = worstEntry.run;
    const distDiff = w.totalDistance - b.totalDistance;
    const distPct = w.totalDistance > 0 ? (distDiff / w.totalDistance) * 100 : 0;

    if (b.feasible && !w.feasible) {
      insights.push(
        `${bestEntry.shortName} was feasible; ${worstEntry.shortName} dropped ${w.unassignedCustomers.length} stops (${w.errors.length} issues).`,
      );
    } else if (!b.feasible && !w.feasible) {
      insights.push(
        `Neither met all constraints (${bestEntry.shortName}: ${b.unassignedCustomers.length} dropped vs ${worstEntry.shortName}: ${w.unassignedCustomers.length} dropped).`,
      );
    } else {
      insights.push(`Both satisfied all constraints with zero unassigned stops.`);
    }

    if (Math.abs(distDiff) > 0.01) {
      insights.push(
        `Distance: ${b.totalDistance.toFixed(2)} vs ${w.totalDistance.toFixed(2)} ${b.distanceUnit} (${Math.abs(distPct).toFixed(1)}% ${distDiff >= 0 ? 'shorter' : 'longer'}).`,
      );
    }

    const bHasCost = b.costSummary ? b.costSummary.configuredRoutes > 0 : b.totalCost > 0;
    const wHasCost = w.costSummary ? w.costSummary.configuredRoutes > 0 : w.totalCost > 0;
    if (bHasCost && wHasCost) {
      const bCost = b.costSummary?.totalEstimatedCost ?? b.totalCost;
      const wCost = w.costSummary?.totalEstimatedCost ?? w.totalCost;
      const cDiff = wCost - bCost;
      insights.push(
        `Cost: ${formatINR(bCost)} vs ${formatINR(wCost)} (${cDiff >= 0 ? `${formatINR(cDiff)} lower` : `${formatINR(Math.abs(cDiff))} higher`}).`,
      );
    }

    insights.push(
      `Travel time: ${formatTravelTime(b.totalDurationMin)} vs ${formatTravelTime(w.totalDurationMin)} · Exec: ${formatExecTime(b.runtimeMs)} vs ${formatExecTime(w.runtimeMs)}.`,
    );
  }

  const renderMetricCard = (title: string, entry: AlgorithmComparisonEntry, isBest: boolean) => {
    const r = entry.run!;
    const hasCost = r.costSummary ? r.costSummary.configuredRoutes > 0 : r.totalCost > 0;
    const served = r.routes.reduce((s, rt) => s + rt.customers.length, 0);
    return (
      <div
        className={`flex flex-col rounded-xl border p-5 ${
          isBest ? 'border-zinc-700 bg-[#121216]' : 'border-zinc-800/80 bg-[#101013]'
        }`}
      >
        <div className="flex items-start justify-between gap-2 border-b border-zinc-800/70 pb-3.5">
          <div>
            <div className="flex items-center gap-1.5 text-[11px] text-zinc-400">
              {isBest && <Trophy className="h-3.5 w-3.5 text-zinc-100" />}
              <span>{title}</span>
            </div>
            <div className="mt-1 text-base font-semibold text-zinc-50">{entry.name}</div>
          </div>
          <span
            className={`inline-flex shrink-0 items-center gap-1 text-xs font-medium ${
              r.feasible ? 'text-emerald-400' : 'text-red-400'
            }`}
          >
            {r.feasible ? <CheckCircle2 className="h-3.5 w-3.5" /> : <AlertTriangle className="h-3.5 w-3.5" />}
            {r.feasible ? 'Feasible' : 'Infeasible'}
          </span>
        </div>

        <div className="mt-4 grid grid-cols-2 gap-4 text-xs sm:grid-cols-3">
          <div>
            <div className="text-[11px] text-zinc-500">Distance</div>
            <div className="mt-0.5 font-mono text-base font-semibold text-zinc-50 tabular">
              {r.totalDistance.toFixed(2)} {r.distanceUnit}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-zinc-500">Cost</div>
            <div className="mt-0.5 font-mono text-base font-semibold text-zinc-50 tabular">
              {hasCost ? formatINR(r.costSummary?.totalEstimatedCost ?? r.totalCost) : '—'}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-zinc-500">Execution</div>
            <div className="mt-0.5 font-mono text-base font-semibold text-zinc-50 tabular">
              {formatExecTime(r.runtimeMs)}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-zinc-500">Travel Time</div>
            <div className="mt-0.5 font-mono text-sm font-medium text-zinc-200 tabular">
              {formatTravelTime(r.totalDurationMin)}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-zinc-500">Vehicles</div>
            <div className="mt-0.5 font-mono text-sm font-medium text-zinc-200 tabular">
              {r.routeCount}
            </div>
          </div>
          <div>
            <div className="text-[11px] text-zinc-500">Served / Util.</div>
            <div className="mt-0.5 font-mono text-sm font-medium text-zinc-200 tabular">
              {served}/{customers.length} · {r.vehicleUtilizationPct.toFixed(0)}%
            </div>
          </div>
        </div>

        <div className="mt-5 flex items-center justify-between border-t border-zinc-800/70 pt-3">
          <span className="font-mono text-[11px] text-zinc-500">
            Dropped {r.unassignedCustomers.length} · Viol. {r.errors.length}
          </span>
          <button
            onClick={() => {
              onInspectRun(r);
              onNavigate('optimize');
            }}
            className="rounded-lg border border-zinc-800 px-3 py-1.5 text-[11px] font-medium text-zinc-200 transition hover:border-zinc-600 hover:bg-zinc-800/70"
          >
            Inspect
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <h1 className="text-xl font-semibold tracking-tight text-zinc-50">Results</h1>
        <button
          onClick={() => onNavigate('compare')}
          className="flex shrink-0 items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900/60 px-3.5 py-2 text-xs font-medium text-zinc-200 transition hover:border-zinc-700 hover:bg-zinc-800/70 whitespace-nowrap"
        >
          Compare
          <ArrowRight className="h-3.5 w-3.5" />
        </button>
      </div>

      {comparisonStale && executed.length > 0 && (
        <div className="flex items-center gap-2.5 rounded-xl border border-amber-900/50 bg-amber-950/15 px-4 py-3 text-xs text-amber-300">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          Data changed since last benchmark. Re-run Compare to refresh rankings.
        </div>
      )}

      {bestEntry && worstEntry ? (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            {renderMetricCard('Best', bestEntry, true)}
            {renderMetricCard('Worst', worstEntry, false)}
          </div>

          <div className="rounded-xl border border-zinc-800/80 bg-[#101013] p-5">
            <h2 className="border-b border-zinc-800/70 pb-3 text-xs font-medium text-zinc-200">
              {bestEntry.shortName} vs. {worstEntry.shortName}
            </h2>
            <ul className="mt-3 divide-y divide-zinc-800/50 text-xs text-zinc-300">
              {insights.map((line, i) => (
                <li key={i} className="py-2.5 first:pt-1 last:pb-0">
                  {line}
                </li>
              ))}
            </ul>
            {comparison.some((c) => c.status === 'error') && (
              <p className="mt-3 border-t border-zinc-800/70 pt-3 text-[11px] text-amber-300">
                Excluded (did not run): {comparison.filter((c) => c.status === 'error').map((c) => c.shortName).join(', ')}
              </p>
            )}
          </div>
        </div>
      ) : (
        <div className="flex flex-col items-start justify-between gap-4 rounded-xl border border-zinc-800/80 bg-[#101013] p-5 sm:flex-row sm:items-center">
          <div>
            <div className="text-sm font-medium text-zinc-100">No comparison yet</div>
            <p className="mt-1 text-xs text-zinc-500">Run at least two algorithms to rank best vs. worst.</p>
          </div>
          <button
            onClick={() => onNavigate('compare')}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-lg bg-zinc-100 px-4 py-2 text-xs font-semibold text-zinc-950 transition hover:bg-white whitespace-nowrap"
          >
            Go to Compare
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      <AnalyticsView
        depots={depots}
        customers={customers}
        latestRun={activeRunForAnalytics}
        onRunOptimize={() => onNavigate('optimize')}
      />
    </div>
  );
}
