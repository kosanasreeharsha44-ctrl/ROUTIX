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
  // Lower tuple is better:
  // 0: feasible first (0 feasible, 1 infeasible)
  // 1: unassigned count
  // 2: constraint violation count
  // 3: total route distance
  // 4: runtimeMs tie-break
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

  // Build data-driven comparative analysis statements from real deltas
  const insights: string[] = [];
  if (bestEntry?.run && worstEntry?.run) {
    const b = bestEntry.run;
    const w = worstEntry.run;
    const distDiff = w.totalDistance - b.totalDistance;
    const distPct = w.totalDistance > 0 ? (distDiff / w.totalDistance) * 100 : 0;

    if (b.feasible && !w.feasible) {
      insights.push(
        `Constraint feasibility: ${bestEntry.shortName} produced a feasible plan covering all constraints, whereas ${worstEntry.shortName} was infeasible (${w.unassignedCustomers.length} unassigned customer(s), ${w.errors.length} constraint issue(s)).`,
      );
    } else if (!b.feasible && !w.feasible) {
      insights.push(
        `Feasibility warning: Neither ${bestEntry.shortName} nor ${worstEntry.shortName} satisfied all constraints. ${bestEntry.shortName} ranked highest because it had fewer unassigned stops (${b.unassignedCustomers.length} vs ${w.unassignedCustomers.length}) or lower constraint violations (${b.errors.length} vs ${w.errors.length}).`,
      );
    } else {
      insights.push(
        `Constraint handling: Both ${bestEntry.shortName} and ${worstEntry.shortName} satisfied all active capacity and depot eligibility constraints with zero unassigned customers.`,
      );
    }

    if (Math.abs(distDiff) > 0.01) {
      insights.push(
        `Route efficiency: ${bestEntry.shortName} achieved ${b.totalDistance.toFixed(2)} ${b.distanceUnit} compared with ${w.totalDistance.toFixed(2)} ${w.distanceUnit} for ${worstEntry.shortName} — saving ${Math.abs(distDiff).toFixed(2)} ${b.distanceUnit} (${Math.abs(distPct).toFixed(1)}% ${distDiff >= 0 ? 'shorter' : 'longer'}).`,
      );
    } else {
      insights.push(
        `Route efficiency: Both algorithms converged to virtually identical total route distance (${b.totalDistance.toFixed(2)} ${b.distanceUnit}).`,
      );
    }

    const bHasCost = b.costSummary ? b.costSummary.configuredRoutes > 0 : b.totalCost > 0;
    const wHasCost = w.costSummary ? w.costSummary.configuredRoutes > 0 : w.totalCost > 0;
    if (bHasCost && wHasCost) {
      const bCost = b.costSummary?.totalEstimatedCost ?? b.totalCost;
      const wCost = w.costSummary?.totalEstimatedCost ?? w.totalCost;
      const cDiff = wCost - bCost;
      insights.push(
        `Operational cost: ${bestEntry.shortName} estimated ${formatINR(bCost)} versus ${formatINR(wCost)} for ${worstEntry.shortName} (${cDiff >= 0 ? `${formatINR(cDiff)} lower` : `${formatINR(Math.abs(cDiff))} higher`}).`,
      );
    }

    const utilDiff = b.vehicleUtilizationPct - w.vehicleUtilizationPct;
    insights.push(
      `Fleet utilisation: ${bestEntry.shortName} deployed ${b.routeCount} vehicle(s) at ${b.vehicleUtilizationPct.toFixed(1)}% capacity utilisation vs. ${w.routeCount} vehicle(s) at ${w.vehicleUtilizationPct.toFixed(1)}% for ${worstEntry.shortName} (${utilDiff >= 0 ? '+' : ''}${utilDiff.toFixed(1)} pp).`,
    );

    const timeRatio = w.runtimeMs > 0 ? b.runtimeMs / w.runtimeMs : 1;
    if (b.runtimeMs <= w.runtimeMs) {
      insights.push(
        `Execution time: ${bestEntry.shortName} was also faster (${(b.runtimeMs / 1000).toFixed(2)}s vs ${(w.runtimeMs / 1000).toFixed(2)}s).`,
      );
    } else {
      insights.push(
        `Execution time tradeoff: ${bestEntry.shortName} required ${(b.runtimeMs / 1000).toFixed(2)}s vs ${(w.runtimeMs / 1000).toFixed(2)}s for ${worstEntry.shortName} (${timeRatio.toFixed(1)}× runtime) to find its stronger solution.`,
      );
    }
  }

  const renderMetricCard = (
    title: string,
    entry: AlgorithmComparisonEntry,
    isBest: boolean,
  ) => {
    const r = entry.run!;
    const hasCost = r.costSummary ? r.costSummary.configuredRoutes > 0 : r.totalCost > 0;
    const served = r.routes.reduce((s, rt) => s + rt.customers.length, 0);
    return (
      <div
        className={`flex flex-col border p-5 ${
          isBest
            ? 'border-white bg-[#101010]'
            : 'border-neutral-800 bg-[#0d0d0d]'
        }`}
      >
        <div className="flex items-start justify-between gap-2 border-b border-neutral-800 pb-3">
          <div>
            <div className="flex items-center gap-1.5 text-[11px] uppercase tracking-wider text-neutral-400">
              {isBest && <Trophy className="h-3.5 w-3.5 text-white" />}
              <span>{title}</span>
            </div>
            <div className="mt-1 text-lg font-semibold text-white">{entry.name}</div>
          </div>
          <span
            className={`inline-flex shrink-0 items-center gap-1 text-xs font-medium ${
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
        </div>

        <div className="mt-4 grid grid-cols-2 gap-4 text-xs sm:grid-cols-3">
          <div>
            <div className="text-neutral-500">Total Distance</div>
            <div className="mt-0.5 font-mono text-base font-semibold text-white tabular">
              {r.totalDistance.toFixed(2)} {r.distanceUnit}
            </div>
          </div>
          <div>
            <div className="text-neutral-500">Operational Cost</div>
            <div className="mt-0.5 font-mono text-base font-semibold text-white tabular">
              {hasCost ? formatINR(r.costSummary?.totalEstimatedCost ?? r.totalCost) : '—'}
            </div>
          </div>
          <div>
            <div className="text-neutral-500">Execution Time</div>
            <div className="mt-0.5 font-mono text-base font-semibold text-white tabular">
              {(r.runtimeMs / 1000).toFixed(2)}s
            </div>
          </div>
          <div>
            <div className="text-neutral-500">Vehicles Used</div>
            <div className="mt-0.5 font-mono text-sm font-semibold text-neutral-200 tabular">
              {r.routeCount}
            </div>
          </div>
          <div>
            <div className="text-neutral-500">Customers Served</div>
            <div className="mt-0.5 font-mono text-sm font-semibold text-neutral-200 tabular">
              {served} / {customers.length}
            </div>
          </div>
          <div>
            <div className="text-neutral-500">Capacity Utilisation</div>
            <div className="mt-0.5 font-mono text-sm font-semibold text-neutral-200 tabular">
              {r.vehicleUtilizationPct.toFixed(1)}%
            </div>
          </div>
        </div>

        <div className="mt-5 flex items-center justify-between border-t border-neutral-800/80 pt-3">
          <span className="font-mono text-[11px] text-neutral-500">
            Unassigned: {r.unassignedCustomers.length} · Violations: {r.errors.length}
          </span>
          <button
            onClick={() => {
              onInspectRun(r);
              onNavigate('optimize');
            }}
            className="border border-neutral-700 px-3 py-1.5 text-[11px] text-neutral-200 transition hover:bg-neutral-800"
          >
            Inspect Routes
          </button>
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-8">
      <div className="flex flex-col justify-between gap-4 border-b border-neutral-800 pb-5 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-white">
            Final Results &amp; Best / Worst Analysis
          </h1>
          <p className="mt-1 text-sm text-neutral-400">
            Comparative ranking derived strictly from executed algorithm results, paired with fleet analytics.
          </p>
        </div>
        <button
          onClick={() => onNavigate('compare')}
          className="flex shrink-0 items-center gap-1.5 border border-neutral-700 px-3.5 py-2 text-xs font-medium text-neutral-200 transition hover:bg-neutral-900 whitespace-nowrap"
        >
          Algorithm Comparison
          <ArrowRight className="h-3.5 w-3.5" />
        </button>
      </div>

      {comparisonStale && executed.length > 0 && (
        <div className="flex items-center gap-2.5 border border-amber-900/70 bg-amber-950/20 px-4 py-3 text-xs text-amber-200">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          Dataset changed since the comparison was executed. Re-run all 6 algorithms on Page 4 to refresh rankings.
        </div>
      )}

      {bestEntry && worstEntry ? (
        <div className="space-y-6">
          <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
            {renderMetricCard('Best Performing Algorithm', bestEntry, true)}
            {renderMetricCard('Worst Performing Executed Algorithm', worstEntry, false)}
          </div>

          <div className="border border-neutral-800 bg-[#0d0d0d] p-5">
            <h2 className="border-b border-neutral-800 pb-3 text-sm font-semibold text-white">
              Why {bestEntry.shortName} Outperformed {worstEntry.shortName}
            </h2>
            <ul className="mt-4 space-y-2.5 text-xs leading-relaxed text-neutral-300">
              {insights.map((line, i) => (
                <li key={i} className="border-b border-neutral-800/60 pb-2.5 last:border-b-0 last:pb-0">
                  {line}
                </li>
              ))}
            </ul>
            {comparison.some((c) => c.status === 'error') && (
              <p className="mt-4 border-t border-neutral-800 pt-3 text-[11px] text-amber-300">
                Note: Excluded from best/worst ranking (did not complete):{' '}
                {comparison
                  .filter((c) => c.status === 'error')
                  .map((c) => c.shortName)
                  .join(', ')}
                .
              </p>
            )}
          </div>
        </div>
      ) : (
        <div className="border border-neutral-800 bg-[#0d0d0d] p-7">
          <h2 className="text-sm font-semibold text-white">
            Best vs. Worst comparison not yet available
          </h2>
          <p className="mt-1.5 text-xs text-neutral-400">
            Execute at least two algorithms on Page 4 (Algorithm Comparison) to compute a data-driven ranking with real distance, cost, utilisation, feasibility, and runtime deltas.
          </p>
          <button
            onClick={() => onNavigate('compare')}
            className="mt-4 inline-flex items-center gap-2 bg-white px-4 py-2 text-xs font-semibold text-black transition hover:bg-neutral-200"
          >
            Go to Algorithm Comparison
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Preserved Fleet Analytics Section (anchored to best or latest run) */}
      <div className="border-t border-neutral-800 pt-6">
        <AnalyticsView
          depots={depots}
          customers={customers}
          latestRun={activeRunForAnalytics}
          onRunOptimize={() => onNavigate('optimize')}
        />
      </div>
    </div>
  );
}
