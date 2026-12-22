import { Fragment, useState } from 'react';
import {
  AlertTriangle,
  BarChart3,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Clock,
  Download,
  Fuel,
  GitBranch,
  Loader2,
  Play,
  RotateCcw,
  Sparkles,
  Square,
  XCircle,
} from 'lucide-react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { countCapacityViolations, formatINR } from '../../lib/costEngine.ts';
import { exportRunCsv, exportRunExcel, exportRunJson } from '../../lib/io.ts';
import {
  ALL_ALGORITHMS,
  type AlgorithmComparisonEntry,
  type AlgorithmEvaluation,
  type AlgorithmId,
  type AlgorithmSwitchEvent,
  type Customer,
  type DatasetAnalysis,
  type Depot,
  type LiveProgressEvent,
  type MapProviderConfig,
  type OptimizationRun,
  type PipelineStageState,
  type ServerHealth,
  type Vehicle,
  type Workspace,
} from '../../types/routix.ts';
import { RouteCanvas } from '../RouteCanvas.tsx';

interface OptimizeViewProps {
  workspace: Workspace;
  depots: Depot[];
  vehicles: Vehicle[];
  customers: Customer[];
  activeRun: OptimizationRun | null;
  optimizing: boolean;
  comparing: boolean;
  liveProgress: LiveProgressEvent | null;
  liveStages: PipelineStageState[];
  liveAnalysis: DatasetAnalysis | null;
  liveEvaluations: AlgorithmEvaluation[];
  liveSwitchEvents: AlgorithmSwitchEvent[];
  comparison: AlgorithmComparisonEntry[];
  error: string;
  health: ServerHealth | null;
  onRunAdaptive: (params: {
    seconds: number;
    seed: number;
    useOsrmMatrix: boolean;
    fetchRoadGeometry: boolean;
    label: string;
  }) => void;
  onRunOptimize: (params: {
    algorithm: AlgorithmId;
    seconds: number;
    seed: number;
    useOsrmMatrix: boolean;
    fetchRoadGeometry: boolean;
    label: string;
  }) => void;
  onCompareAll: (params: {
    seconds: number;
    seed: number;
    useOsrmMatrix: boolean;
    fetchRoadGeometry: boolean;
  }) => void;
  mapConfig?: MapProviderConfig;
  onCancel: () => void;
  onInspectRun: (run: OptimizationRun) => void;
  onRouteGeometryUpdated?: (
    runId: string,
    routeIndex: number,
    patch: {
      geometry: [number, number][];
      geometrySource: 'osrm';
      roadDistance: number;
      roadDurationMin: number;
      geometryError?: undefined;
    },
  ) => void;
}

const DEFAULT_STAGE_LABELS: Array<{ id: PipelineStageState['id']; label: string }> = [
  { id: 'validation', label: '1. Validation' },
  { id: 'depot-assignment', label: '2. Depot Assign' },
  { id: 'vehicle-allocation', label: '3. Fleet Alloc' },
  { id: 'algorithm', label: '4. Algorithm' },
  { id: 'route-generation', label: '5. Routes' },
  { id: 'constraint-validation', label: '6. Constraints' },
  { id: 'final-results', label: '7. Final Result' },
];

export function OptimizeView({
  workspace,
  depots,
  vehicles,
  customers,
  activeRun,
  optimizing,
  comparing,
  liveProgress,
  liveStages,
  liveAnalysis,
  liveEvaluations,
  liveSwitchEvents,
  comparison,
  error,
  health,
  onRunAdaptive,
  onRunOptimize,
  onCompareAll,
  mapConfig,
  onCancel,
  onInspectRun,
  onRouteGeometryUpdated,
}: OptimizeViewProps) {
  const [mode, setMode] = useState<'adaptive' | AlgorithmId>('adaptive');
  const [seconds, setSeconds] = useState(3);
  const [seed, setSeed] = useState(0);
  const [useOsrmMatrix, setUseOsrmMatrix] = useState(workspace.coordinateMode === 'geo');
  const [fetchRoadGeometry, setFetchRoadGeometry] = useState(workspace.coordinateMode === 'geo');
  const [label, setLabel] = useState('');
  const [selectedRouteIndex, setSelectedRouteIndex] = useState<number | null>(null);
  const [expandedRoute, setExpandedRoute] = useState<number | null>(null);
  const [detailTab, setDetailTab] = useState<'routes' | 'depots' | 'vehicles' | 'unassigned'>('routes');

  const isGeo = workspace.coordinateMode === 'geo';
  const busy = optimizing || comparing;
  const canRun = depots.length > 0 && customers.length > 0;
  const isAlgAvailable = (id: AlgorithmId) => {
    if (health?.algorithms?.length) return health.algorithms.includes(id);
    return id !== 'pyvrp' && id !== 'ortools';
  };
  const availableAlgCount = ALL_ALGORITHMS.filter((a) => isAlgAvailable(a.id)).length;

  const handleRun = () => {
    setSelectedRouteIndex(null);
    setExpandedRoute(null);
    if (mode === 'adaptive') {
      onRunAdaptive({
        seconds,
        seed,
        useOsrmMatrix: isGeo && useOsrmMatrix,
        fetchRoadGeometry: isGeo && fetchRoadGeometry,
        label,
      });
    } else {
      onRunOptimize({
        algorithm: mode,
        seconds,
        seed,
        useOsrmMatrix: isGeo && useOsrmMatrix,
        fetchRoadGeometry: isGeo && fetchRoadGeometry,
        label,
      });
    }
  };

  const handleCompare = () => {
    setSelectedRouteIndex(null);
    setExpandedRoute(null);
    onCompareAll({
      seconds: Math.max(1, Math.min(8, seconds)),
      seed,
      useOsrmMatrix: isGeo && useOsrmMatrix,
      fetchRoadGeometry: false,
    });
  };

  const displayedStages: PipelineStageState[] =
    liveStages.length > 0
      ? liveStages
      : activeRun?.stages?.length
        ? activeRun.stages
        : [];

  const shownAnalysis = liveAnalysis ?? activeRun?.datasetAnalysis ?? activeRun?.adaptiveReport?.analysis ?? null;
  const shownEvaluations =
    liveEvaluations.length > 0
      ? liveEvaluations
      : activeRun?.adaptiveReport?.evaluations ?? [];
  const shownSwitches =
    liveSwitchEvents.length > 0
      ? liveSwitchEvents
      : activeRun?.adaptiveReport?.switchEvents ?? [];

  const successfulComparison = comparison.filter((c) => c.status === 'success' && c.run);
  const feasibleComparison = successfulComparison.filter((c) => c.run!.feasible);
  const bestFeasibleEntry =
    feasibleComparison.length > 0
      ? [...feasibleComparison].sort((a, b) => a.run!.totalDistance - b.run!.totalDistance)[0]
      : null;

  const unassignedCount = activeRun?.unassignedCustomers?.length ?? 0;
  const runCapViolations = activeRun ? (activeRun.capacityViolations ?? countCapacityViolations(activeRun.errors)) : 0;
  const cs = activeRun?.costSummary;
  const hasConfiguredCost = cs ? cs.configuredRoutes > 0 : (activeRun?.totalCost ?? 0) > 0;

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 border-b border-neutral-800 pb-5 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-white">Route Optimisation</h1>
          <p className="mt-1 text-sm text-neutral-400">
            Vehicle allocation, real-world route sequencing, constraint verification, and stop-by-stop manifests.
          </p>
        </div>
        {activeRun && (
          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              onClick={() => exportRunJson(activeRun)}
              className="flex items-center gap-1.5 border border-neutral-700 px-3 py-2 text-xs text-neutral-200 transition hover:bg-neutral-900 whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" />
              JSON
            </button>
            <button
              onClick={() => exportRunCsv(activeRun)}
              className="flex items-center gap-1.5 border border-neutral-700 px-3 py-2 text-xs text-neutral-200 transition hover:bg-neutral-900 whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" />
              CSV
            </button>
            <button
              onClick={() => exportRunExcel(workspace, activeRun, depots, customers)}
              className="flex items-center gap-1.5 border border-neutral-700 px-3 py-2 text-xs text-neutral-200 transition hover:bg-neutral-900 whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" />
              Excel (.xlsx)
            </button>
          </div>
        )}
      </div>

      {/* Controls Bar */}
      <div className="border border-neutral-800 bg-[#0d0d0d] p-5">
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-6">
          <label className="block text-xs xl:col-span-2">
            <span className="mb-1.5 block text-neutral-400">Selection Mode</span>
            <select
              value={mode}
              onChange={(e) => setMode(e.target.value as 'adaptive' | AlgorithmId)}
              disabled={busy}
              className="w-full border border-neutral-700 bg-[#070707] px-3 py-2 text-white focus:border-white focus:outline-none disabled:opacity-50"
            >
              <option value="adaptive">Adaptive Auto-Select (Recommended)</option>
              {ALL_ALGORITHMS.map((alg) => {
                const avail = isAlgAvailable(alg.id);
                return (
                  <option key={alg.id} value={alg.id} disabled={!avail}>
                    Manual: {alg.name}{!avail ? ' (not installed)' : ''}
                  </option>
                );
              })}
            </select>
          </label>

          <label className="block text-xs">
            <span className="mb-1.5 block text-neutral-400">Time Budget (sec)</span>
            <input
              type="number"
              min={1}
              max={60}
              value={seconds}
              disabled={busy}
              onChange={(e) => setSeconds(Math.max(1, Math.min(60, Number(e.target.value) || 3)))}
              className="w-full border border-neutral-700 bg-[#070707] px-3 py-2 font-mono text-white focus:border-white focus:outline-none disabled:opacity-50"
            />
          </label>

          <label className="block text-xs">
            <span className="mb-1.5 block text-neutral-400">Seed</span>
            <input
              type="number"
              value={seed}
              disabled={busy}
              onChange={(e) => setSeed(Math.floor(Number(e.target.value) || 0))}
              className="w-full border border-neutral-700 bg-[#070707] px-3 py-2 font-mono text-white focus:border-white focus:outline-none disabled:opacity-50"
            />
          </label>

          <label className="block text-xs xl:col-span-2">
            <span className="mb-1.5 block text-neutral-400">Run Label</span>
            <input
              value={label}
              disabled={busy}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="Optional label"
              className="w-full border border-neutral-700 bg-[#070707] px-3 py-2 text-white placeholder:text-neutral-600 focus:border-white focus:outline-none disabled:opacity-50"
            />
          </label>
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-4 border-t border-neutral-800/80 pt-4">
          <div className="flex flex-wrap items-center gap-5 text-xs text-neutral-300">
            {isGeo && (
              <>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={useOsrmMatrix}
                    disabled={busy}
                    onChange={(e) => setUseOsrmMatrix(e.target.checked)}
                    className="accent-white"
                  />
                  OSRM road matrix
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={fetchRoadGeometry}
                    disabled={busy}
                    onChange={(e) => setFetchRoadGeometry(e.target.checked)}
                    className="accent-white"
                  />
                  OSRM road polylines
                </label>
              </>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {busy ? (
              <button
                onClick={onCancel}
                className="flex items-center gap-2 border border-red-700 bg-red-950/40 px-4 py-2 text-xs font-semibold text-red-200 transition hover:bg-red-900/50 whitespace-nowrap"
              >
                <Square className="h-3 w-3 fill-current" />
                Cancel
              </button>
            ) : (
              <>
                <button
                  onClick={handleCompare}
                  disabled={!canRun}
                  className="flex items-center gap-2 border border-neutral-600 bg-transparent px-4 py-2 text-xs font-medium text-white transition hover:bg-neutral-900 disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap"
                >
                  <BarChart3 className="h-3.5 w-3.5" />
                  Compare All 6 Algorithms
                </button>
                <button
                  onClick={handleRun}
                  disabled={!canRun}
                  className="flex items-center gap-2 bg-white px-5 py-2 text-xs font-semibold text-black transition hover:bg-neutral-200 disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap"
                >
                  {mode === 'adaptive' ? <Sparkles className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5 fill-current" />}
                  {mode === 'adaptive' ? 'Run Adaptive' : 'Run Selected'}
                </button>
              </>
            )}
          </div>
        </div>
        {health && (
          <div className="mt-2.5 flex flex-wrap gap-x-4 gap-y-1 font-mono text-[11px] text-neutral-500">
            <span>{availableAlgCount} engines active</span>
            <span>
              PyVRP: {health.pythonPyvrpAvailable ? `v${health.pythonPyvrpVersion || 'installed'} (MIT)` : 'unavailable'}
            </span>
            <span>
              OR-Tools: {health.pythonOrtoolsAvailable ? `v${health.pythonOrtoolsVersion || 'installed'} (Apache-2.0)` : 'unavailable'}
            </span>
          </div>
        )}
      </div>

      {/* Error Banner */}
      {error && (
        <div className="flex flex-col justify-between gap-3 border border-red-900/70 bg-red-950/30 px-4 py-3 text-xs text-red-200 sm:flex-row sm:items-center">
          <div className="flex items-start gap-2.5">
            <XCircle className="mt-0.5 h-4 w-4 shrink-0" />
            <div>
              <div className="font-semibold">Optimization Failed</div>
              <div className="mt-0.5 text-red-300">{error}</div>
            </div>
          </div>
          {!busy && canRun && (
            <button
              onClick={handleRun}
              className="flex items-center gap-1.5 border border-red-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-900/40 shrink-0 whitespace-nowrap"
            >
              <RotateCcw className="h-3 w-3" />
              Retry
            </button>
          )}
        </div>
      )}

      {/* Live Execution Status & Real Counters */}
      {(busy || displayedStages.length > 0 || activeRun) && (
        <div className="border border-neutral-800 bg-[#0d0d0d] p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2.5">
              {busy ? (
                <Loader2 className="h-4 w-4 animate-spin text-white" />
              ) : activeRun?.feasible ? (
                <CheckCircle2 className="h-4 w-4 text-white" />
              ) : activeRun ? (
                <AlertTriangle className="h-4 w-4 text-amber-300" />
              ) : (
                <XCircle className="h-4 w-4 text-red-400" />
              )}
              <h2 className="text-sm font-semibold text-white">
                {busy
                  ? comparing
                    ? `Comparing ${comparison.length || availableAlgCount} Algorithms — ${liveProgress?.algorithm?.toUpperCase() || 'Preparing'}…`
                    : liveProgress?.message || 'Executing…'
                  : activeRun
                    ? activeRun.feasible
                      ? `Feasible Solution — ${activeRun.algorithm.toUpperCase()}${activeRun.engineVersion ? ` v${activeRun.engineVersion}` : ''}`
                      : `Incomplete / Infeasible — ${activeRun.algorithm.toUpperCase()}${activeRun.engineVersion ? ` v${activeRun.engineVersion}` : ''}`
                    : 'Execution Halted'}
              </h2>
            </div>
            <span className="font-mono text-xs text-neutral-300 tabular">
              {liveProgress ? `${liveProgress.percent}%` : activeRun ? '100%' : '—'} ·{' '}
              {liveProgress
                ? `${(liveProgress.elapsedMs / 1000).toFixed(2)}s`
                : activeRun
                  ? `${(activeRun.runtimeMs / 1000).toFixed(2)}s`
                  : '0.00s'}
            </span>
          </div>

          <div className="mt-3 h-1.5 w-full overflow-hidden bg-neutral-800">
            <div
              className={`h-full transition-all duration-150 ${!busy && activeRun && !activeRun.feasible ? 'bg-amber-400' : 'bg-white'}`}
              style={{
                width: `${liveProgress ? Math.min(100, liveProgress.percent) : activeRun ? 100 : 0}%`,
              }}
            />
          </div>

          <div className="mt-4 grid grid-cols-2 gap-3 border border-neutral-800 bg-[#080808] p-3.5 text-xs sm:grid-cols-6">
            <div>
              <div className="text-[11px] text-neutral-500">Algorithm</div>
              <div className="mt-0.5 font-mono text-xs font-semibold text-white">
                {(liveProgress?.selectedAlgorithm ?? liveProgress?.algorithm ?? activeRun?.algorithm ?? '—').toUpperCase()}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-neutral-500">Assigned</div>
              <div className="mt-0.5 font-mono text-sm font-semibold text-white tabular">
                {liveProgress
                  ? `${liveProgress.customersAssigned} / ${liveProgress.customersTotal}`
                  : activeRun
                    ? `${activeRun.routes.reduce((a, r) => a + r.customers.length, 0)} / ${customers.length}`
                    : '—'}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-neutral-500">Unassigned</div>
              <div className={`mt-0.5 font-mono text-sm font-semibold tabular ${(liveProgress?.customersUnassigned ?? unassignedCount) > 0 ? 'text-red-400' : 'text-white'}`}>
                {liveProgress ? liveProgress.customersUnassigned : unassignedCount}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-neutral-500">Vehicles</div>
              <div className="mt-0.5 font-mono text-sm font-semibold text-white tabular">
                {liveProgress
                  ? `${liveProgress.vehiclesAllocated} / ${liveProgress.vehiclesTotal}`
                  : activeRun
                    ? `${activeRun.routeCount} / ${activeRun.vehicleAllocations.filter((v) => v.status !== 'inactive').length}`
                    : '—'}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-neutral-500">Distance</div>
              <div className="mt-0.5 font-mono text-sm font-semibold text-white tabular">
                {liveProgress?.bestDistance != null
                  ? `${liveProgress.bestDistance.toFixed(2)} ${workspace.distanceUnit}`
                  : activeRun
                    ? `${activeRun.totalDistance.toFixed(2)} ${activeRun.distanceUnit}`
                    : '—'}
              </div>
            </div>
            <div>
              <div className="text-[11px] text-neutral-500">Validation</div>
              <div className={`mt-0.5 font-mono text-xs font-semibold ${activeRun?.feasible ? 'text-white' : runCapViolations > 0 || unassignedCount > 0 ? 'text-amber-300' : 'text-neutral-400'}`}>
                {busy ? 'Running' : activeRun ? (activeRun.feasible ? 'Feasible' : `${runCapViolations} cap / ${unassignedCount} unassg.`) : '—'}
              </div>
            </div>
          </div>

          {displayedStages.length > 0 && (
            <div className="mt-4 grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7">
              {DEFAULT_STAGE_LABELS.map((meta) => {
                const st = displayedStages.find((s) => s.id === meta.id);
                const status = st?.status ?? 'pending';
                return (
                  <div
                    key={meta.id}
                    className={`border p-2.5 text-[11px] ${
                      status === 'running'
                        ? 'border-white bg-neutral-900'
                        : status === 'error'
                          ? 'border-red-800 bg-red-950/30'
                          : status === 'warning'
                            ? 'border-amber-800 bg-amber-950/20'
                            : status === 'done'
                              ? 'border-neutral-700 bg-[#0b0b0b]'
                              : 'border-neutral-800/80 bg-[#090909] opacity-60'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1 font-medium text-white">
                      <span className="truncate">{meta.label}</span>
                      {status === 'running' && <Loader2 className="h-3 w-3 shrink-0 animate-spin" />}
                      {status === 'done' && <CheckCircle2 className="h-3 w-3 shrink-0 text-white" />}
                      {status === 'warning' && <AlertTriangle className="h-3 w-3 shrink-0 text-amber-300" />}
                      {status === 'error' && <XCircle className="h-3 w-3 shrink-0 text-red-400" />}
                      {status === 'pending' && <Clock className="h-3 w-3 shrink-0 text-neutral-600" />}
                    </div>
                    <div className="mt-1 line-clamp-2 text-[10px] text-neutral-400">
                      {st?.detail || 'Waiting'}
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Adaptive Dataset Analysis, 6-Algorithm Suitability Scores & Switch Log */}
      {(shownAnalysis || shownEvaluations.length > 0 || shownSwitches.length > 0) && (
        <div className="grid grid-cols-1 gap-6 border border-neutral-800 bg-[#0d0d0d] p-5 xl:grid-cols-3">
          {shownAnalysis && (
            <div className="space-y-3 text-xs">
              <h2 className="border-b border-neutral-800 pb-2 text-sm font-semibold text-white">Dataset Analysis</h2>
              <div className="grid grid-cols-2 gap-2 font-mono text-[11px]">
                <div className="border border-neutral-800 bg-[#080808] p-2.5">
                  <div className="text-neutral-500">Depots / Stops</div>
                  <div className="mt-0.5 text-white">{shownAnalysis.activeDepotCount} / {shownAnalysis.customerCount}</div>
                </div>
                <div className="border border-neutral-800 bg-[#080808] p-2.5">
                  <div className="text-neutral-500">Demand / Cap</div>
                  <div className="mt-0.5 text-white">
                    {shownAnalysis.demandToCapacityRatio > 99 ? '∞' : `${(shownAnalysis.demandToCapacityRatio * 100).toFixed(1)}%`}
                  </div>
                </div>
                <div className="border border-neutral-800 bg-[#080808] p-2.5">
                  <div className="text-neutral-500">Clustering</div>
                  <div className="mt-0.5 text-white">{(shownAnalysis.clusteringIndex * 100).toFixed(0)}%</div>
                </div>
                <div className="border border-neutral-800 bg-[#080808] p-2.5">
                  <div className="text-neutral-500">Complexity</div>
                  <div className="mt-0.5 text-white">{shownAnalysis.complexityScore}/100 ({shownAnalysis.sizeTier})</div>
                </div>
              </div>
              <ul className="space-y-1 text-[11px] text-neutral-400">
                {shownAnalysis.summaryLines.map((line, i) => (
                  <li key={i}>{line}</li>
                ))}
              </ul>
            </div>
          )}

          {shownEvaluations.length > 0 && (
            <div className="space-y-3 text-xs xl:col-span-2">
              <div className="flex items-center justify-between border-b border-neutral-800 pb-2">
                <h2 className="text-sm font-semibold text-white">Adaptive Algorithm Evaluation</h2>
                {activeRun?.adaptiveReport && (
                  <span className="font-mono text-[11px] text-neutral-400">
                    Selected: {activeRun.adaptiveReport.initialAlgorithm.toUpperCase()} → Final: {activeRun.adaptiveReport.finalAlgorithm.toUpperCase()}
                  </span>
                )}
              </div>
              <div className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-3">
                {shownEvaluations.map((ev, idx) => {
                  const isFinal = activeRun?.adaptiveReport?.finalAlgorithm === ev.algorithm;
                  return (
                    <div
                      key={ev.algorithm}
                      className={`border p-3 ${isFinal ? 'border-white bg-neutral-900/70' : idx === 0 ? 'border-neutral-600 bg-[#0a0a0a]' : 'border-neutral-800 bg-[#080808]'}`}
                    >
                      <div className="flex items-center justify-between">
                        <span className="font-medium text-white">{ev.shortName}</span>
                        <span className="font-mono text-xs text-white tabular">{ev.score}/100</span>
                      </div>
                      <div className="mt-1.5 h-1 w-full bg-neutral-800">
                        <div className="h-full bg-white" style={{ width: `${ev.score}%` }} />
                      </div>
                      {ev.reasons[0] && (
                        <div className="mt-2 line-clamp-2 text-[10px] text-neutral-400">{ev.reasons[0]}</div>
                      )}
                    </div>
                  );
                })}
              </div>

              {shownSwitches.length > 0 && (
                <div className="mt-3 border border-neutral-800 bg-[#080808] p-3">
                  <div className="mb-2 flex items-center gap-1.5 text-[11px] font-semibold text-white">
                    <GitBranch className="h-3.5 w-3.5" />
                    Algorithm Switch Events ({shownSwitches.length})
                  </div>
                  <div className="space-y-1.5 font-mono text-[11px] text-neutral-300">
                    {shownSwitches.map((sw) => (
                      <div key={sw.step} className="flex flex-wrap items-center justify-between gap-2 border-t border-neutral-800/70 pt-1.5 first:border-t-0 first:pt-0">
                        <span>
                          #{sw.step} {sw.fromAlgorithm} → {sw.toAlgorithm}
                          <span className="ml-2 font-sans text-neutral-400">{sw.reason}</span>
                        </span>
                        <span className="text-neutral-500">
                          {(sw.elapsedMs / 1000).toFixed(2)}s{sw.bestDistanceSoFar != null ? ` · best ${sw.bestDistanceSoFar.toFixed(2)}` : ''}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Real INR Cost Breakdown Card */}
      {activeRun && cs && (
        <div className="border border-neutral-800 bg-[#0d0d0d] p-5 text-xs">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-neutral-800 pb-3">
            <div className="flex items-center gap-2">
              <Fuel className="h-4 w-4 text-neutral-300" />
              <h2 className="text-sm font-semibold text-white">Estimated Route Cost (₹ INR)</h2>
            </div>
            <span className="font-mono text-[11px] text-neutral-400">
              {cs.priceSourceName}
              {cs.priceLocation ? ` · ${cs.priceLocation}` : ''}
              {cs.priceLastUpdated ? ` · ${new Date(cs.priceLastUpdated).toLocaleString('en-IN')}` : ''}
            </span>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
            <div className="border border-neutral-800 bg-[#080808] p-3">
              <div className="text-neutral-500">Total Est. Cost</div>
              <div className="mt-1 font-mono text-base font-semibold text-white tabular">
                {hasConfiguredCost ? formatINR(cs.totalEstimatedCost) : '—'}
              </div>
            </div>
            <div className="border border-neutral-800 bg-[#080808] p-3">
              <div className="text-neutral-500">Cost / km</div>
              <div className="mt-1 font-mono text-base font-semibold text-white tabular">
                {cs.costPerKm != null ? formatINR(cs.costPerKm) : '—'}
              </div>
            </div>
            <div className="border border-neutral-800 bg-[#080808] p-3">
              <div className="text-neutral-500">Fuel Cost</div>
              <div className="mt-1 font-mono text-sm text-neutral-200 tabular">{formatINR(cs.totalFuelCost)}</div>
            </div>
            <div className="border border-neutral-800 bg-[#080808] p-3">
              <div className="text-neutral-500">Driver Cost</div>
              <div className="mt-1 font-mono text-sm text-neutral-200 tabular">{formatINR(cs.totalDriverCost)}</div>
            </div>
            <div className="border border-neutral-800 bg-[#080808] p-3">
              <div className="text-neutral-500">Maintenance</div>
              <div className="mt-1 font-mono text-sm text-neutral-200 tabular">{formatINR(cs.totalMaintenanceCost)}</div>
            </div>
            <div className="border border-neutral-800 bg-[#080808] p-3">
              <div className="text-neutral-500">Fixed / Other</div>
              <div className="mt-1 font-mono text-sm text-neutral-200 tabular">
                {formatINR(cs.totalFixedCost + cs.totalOtherExpense)}
              </div>
            </div>
          </div>

          <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-neutral-500">
            <span>{cs.disclaimer}</span>
            <span className="font-mono">
              {Object.entries(cs.totalFuelConsumedByUnit)
                .filter(([, v]) => (v ?? 0) > 0)
                .map(([u, v]) => `Fuel: ${Number(v).toFixed(2)} ${u}`)
                .join(' · ') || 'No fuel mileage configured'}
              {cs.unconfiguredVehicles.length > 0 ? ` · Unconfigured: ${cs.unconfiguredVehicles.length} vehicle(s)` : ''}
            </span>
          </div>
        </div>
      )}

      {/* Comparison Status Summary (full 6-algorithm table & charts on Page 4) */}
      {comparison.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 border border-neutral-800 bg-[#0d0d0d] px-5 py-3.5 text-xs">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-neutral-300">
            <span className="font-semibold text-white">6-Algorithm Comparison</span>
            <span className="font-mono text-[11px] text-neutral-400">
              {successfulComparison.length} / {comparison.length} executed
              {bestFeasibleEntry?.run
                ? ` · Best feasible: ${bestFeasibleEntry.shortName} (${bestFeasibleEntry.run.totalDistance.toFixed(2)} ${bestFeasibleEntry.run.distanceUnit})`
                : ''}
            </span>
          </div>
          <span className="font-mono text-[11px] text-neutral-500">
            Open Algorithm Comparison (Page 4) for full metrics and charts.
          </span>
        </div>
      )}

      {/* Explicit Unsupported / Post-Hoc Constraint Notices */}
      {activeRun && (activeRun.unsupportedConstraints?.length ?? 0) > 0 && (
        <div className="border border-amber-900/70 bg-amber-950/15 px-5 py-3.5 text-xs">
          <div className="flex items-center gap-2 font-semibold text-amber-200">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            Solver Constraint Limitations
          </div>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-[11px] text-amber-100/90">
            {activeRun.unsupportedConstraints!.map((note, idx) => (
              <li key={idx}>{note}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Unassigned Customer Diagnostics */}
      {activeRun && unassignedCount > 0 && (
        <div className="border border-amber-800/80 bg-amber-950/20 p-5 text-xs">
          <div className="flex items-center gap-2 text-sm font-semibold text-amber-200">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            {unassignedCount} Unassigned Customer(s)
          </div>
          <div className="mt-3 overflow-x-auto border border-amber-900/60">
            <table className="w-full text-left font-mono text-[11px]">
              <thead>
                <tr className="border-b border-amber-900/60 bg-amber-950/40 text-amber-200/80">
                  <th className="px-3 py-2">Customer</th>
                  <th className="px-3 py-2 text-right">Demand</th>
                  <th className="px-3 py-2">Eligible Depots</th>
                  <th className="px-3 py-2 font-sans">Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-amber-900/40 text-amber-100">
                {activeRun.unassignedCustomers.map((u) => (
                  <tr key={u.code}>
                    <td className="px-3 py-2 font-semibold">{u.code}</td>
                    <td className="px-3 py-2 text-right tabular">{u.demand}</td>
                    <td className="px-3 py-2">{u.eligibleDepots.length ? u.eligibleDepots.join(', ') : 'Any'}</td>
                    <td className="px-3 py-2 font-sans">{u.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Map + Convergence */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <div className="xl:col-span-2">
          <div className="mb-2 flex items-center justify-between text-xs text-neutral-400">
            <span>
              {selectedRouteIndex !== null
                ? `Route #${selectedRouteIndex}`
                : activeRun
                  ? `${activeRun.algorithm.toUpperCase()} · ${activeRun.routeCount} routes · ${activeRun.totalDistance.toFixed(2)} ${activeRun.distanceUnit} (${activeRun.distanceSource})`
                  : depots.length === 0 || customers.length === 0
                    ? 'No locations loaded'
                    : 'Locations loaded'}
            </span>
            {selectedRouteIndex !== null && (
              <button onClick={() => setSelectedRouteIndex(null)} className="text-white underline underline-offset-4">
                Show All
              </button>
            )}
          </div>
          <RouteCanvas
            mode={workspace.coordinateMode}
            depots={depots}
            customers={customers}
            vehicles={vehicles}
            routes={activeRun ? activeRun.routes : []}
            selectedRouteIndex={selectedRouteIndex}
            onSelectRoute={setSelectedRouteIndex}
            unassignedCodes={activeRun ? activeRun.unassignedCustomers.map((u) => u.code) : []}
            distanceUnit={activeRun?.distanceUnit ?? workspace.distanceUnit}
            mapConfig={mapConfig}
            heightClass="h-[460px]"
            onRouteGeometryUpdated={
              activeRun && onRouteGeometryUpdated
                ? (routeIndex, patch) => onRouteGeometryUpdated(activeRun.id, routeIndex, patch)
                : undefined
            }
          />
        </div>

        <div className="flex flex-col gap-6">
          <div className="border border-neutral-800 bg-[#0d0d0d] p-5">
            <div className="flex items-center justify-between border-b border-neutral-800 pb-3">
              <h2 className="text-sm font-semibold text-white">Convergence</h2>
              <span className="font-mono text-[11px] text-neutral-500">
                {activeRun ? `${(activeRun.runtimeMs / 1000).toFixed(2)}s` : '—'}
              </span>
            </div>
            <div className="mt-4 h-[210px] w-full">
              {!activeRun || activeRun.history.length === 0 ? (
                <div className="flex h-full items-center justify-center text-xs text-neutral-500">
                  No run data yet.
                </div>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={activeRun.history} margin={{ top: 6, right: 8, left: -12, bottom: 0 }}>
                    <CartesianGrid stroke="#1f1f1f" strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="timeSec" tick={{ fill: '#8a8a8a', fontSize: 10 }} axisLine={{ stroke: '#2a2a2a' }} tickLine={false} unit="s" />
                    <YAxis domain={['auto', 'auto']} tick={{ fill: '#8a8a8a', fontSize: 10 }} axisLine={false} tickLine={false} />
                    <Tooltip contentStyle={{ background: '#111111', border: '1px solid #333333', fontSize: '11px', color: '#fff' }} />
                    <Line type="stepAfter" dataKey="cost" name={`Distance (${activeRun.distanceUnit})`} stroke="#ffffff" strokeWidth={2} dot={{ r: 2.5, fill: '#ffffff' }} />
                  </LineChart>
                </ResponsiveContainer>
              )}
            </div>
          </div>

          <div className="flex-1 border border-neutral-800 bg-[#0d0d0d] p-5">
            <h2 className="border-b border-neutral-800 pb-3 text-sm font-semibold text-white">Execution Log</h2>
            {!activeRun ? (
              <p className="mt-3 text-xs text-neutral-500">No execution log.</p>
            ) : (
              <div className="mt-3 max-h-[220px] space-y-1 overflow-y-auto font-mono text-[11px] leading-relaxed text-neutral-300">
                {activeRun.log.map((line, i) => (
                  <div key={i}>{line}</div>
                ))}
                {activeRun.errors.length > 0 && (
                  <div className="mt-3 border border-red-900/60 bg-red-950/30 p-3 font-sans text-red-300">
                    <div className="mb-1 font-semibold">Constraint Issues</div>
                    <ul className="list-disc space-y-0.5 pl-4 text-[11px]">
                      {activeRun.errors.map((err, i) => (
                        <li key={i}>{err}</li>
                      ))}
                    </ul>
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Detailed Tabs */}
      {activeRun && (
        <div className="border border-neutral-800 bg-[#0d0d0d]">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-neutral-800 px-5 py-3">
            <div className="flex items-center gap-1 bg-[#141414] p-1">
              {(
                [
                  { id: 'routes', label: `Routes (${activeRun.routes.length})` },
                  { id: 'depots', label: `Depots (${activeRun.depotAssignments.length})` },
                  { id: 'vehicles', label: `Vehicles (${activeRun.vehicleAllocations.length})` },
                  { id: 'unassigned', label: `Unassigned (${unassignedCount})` },
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  onClick={() => setDetailTab(tab.id)}
                  className={`px-3 py-1.5 text-xs font-medium transition whitespace-nowrap ${
                    detailTab === tab.id ? 'bg-white text-black' : 'text-neutral-400 hover:text-white'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>
          </div>

          {detailTab === 'routes' && (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-neutral-800 text-neutral-500">
                    <th className="w-10 px-4 py-3" />
                    <th className="px-3 py-3 font-medium">Route</th>
                    <th className="px-3 py-3 font-medium">Depot</th>
                    <th className="px-3 py-3 font-medium">Vehicle</th>
                    <th className="px-3 py-3 text-right font-medium">Stops</th>
                    <th className="px-3 py-3 text-right font-medium">Load / Cap</th>
                    <th className="px-3 py-3 text-right font-medium">Spare</th>
                    <th className="px-3 py-3 text-right font-medium">Util.</th>
                    <th className="px-3 py-3 text-right font-medium">Distance</th>
                    <th className="px-3 py-3 text-right font-medium">Time</th>
                    <th className="px-3 py-3 text-right font-medium">Est. Cost (₹)</th>
                    <th className="px-5 py-3 text-right font-medium">Feasible</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-800/80">
                  {activeRun.routes.map((rt) => {
                    const isSel = selectedRouteIndex === rt.routeIndex;
                    const isExp = expandedRoute === rt.routeIndex;
                    const cb = rt.costBreakdown;
                    const shownDist = rt.geometrySource === 'osrm' && rt.roadDistance != null ? rt.roadDistance : rt.distance;
                    const shownDur = rt.geometrySource === 'osrm' && rt.roadDurationMin != null ? rt.roadDurationMin : rt.durationMin;
                    const spare = rt.remainingCapacity ?? Math.max(0, Number((rt.vehicleCapacity - rt.load).toFixed(2)));
                    const routeOk = rt.feasible ?? rt.load <= rt.vehicleCapacity + 1e-6;
                    return (
                      <Fragment key={rt.routeIndex}>
                        <tr
                          onClick={() => setSelectedRouteIndex(isSel ? null : rt.routeIndex)}
                          className={`cursor-pointer transition ${isSel ? 'bg-neutral-800/80' : 'hover:bg-neutral-900/60'}`}
                        >
                          <td
                            className="px-4 py-3 text-neutral-400"
                            onClick={(e) => {
                              e.stopPropagation();
                              setExpandedRoute(isExp ? null : rt.routeIndex);
                            }}
                          >
                            {isExp ? <ChevronDown className="h-3.5 w-3.5 text-white" /> : <ChevronRight className="h-3.5 w-3.5" />}
                          </td>
                          <td className="px-3 py-3 font-mono font-semibold text-white">#{rt.routeIndex}</td>
                          <td className="px-3 py-3 font-mono text-neutral-300">{rt.depotCode}</td>
                          <td className="px-3 py-3 font-mono text-neutral-200">
                            {rt.vehicleCode}
                            {rt.vehicleType ? <span className="ml-1.5 font-sans text-[10px] text-neutral-500">{rt.vehicleType}</span> : null}
                          </td>
                          <td className="px-3 py-3 text-right font-mono text-neutral-300 tabular">{rt.customers.length}</td>
                          <td className="px-3 py-3 text-right font-mono text-white tabular">{rt.load} / {rt.vehicleCapacity}</td>
                          <td className="px-3 py-3 text-right font-mono text-neutral-400 tabular">{spare}</td>
                          <td className="px-3 py-3 text-right font-mono text-neutral-200 tabular">{rt.utilizationPct.toFixed(0)}%</td>
                          <td className="px-3 py-3 text-right font-mono text-white tabular">{shownDist.toFixed(2)} {activeRun.distanceUnit}</td>
                          <td className="px-3 py-3 text-right font-mono text-neutral-300 tabular">{shownDur.toFixed(0)}m</td>
                          <td className="px-3 py-3 text-right font-mono text-white tabular">
                            {cb ? (cb.isConfigured ? formatINR(cb.totalEstimatedCost) : '—') : formatINR(rt.totalCost)}
                          </td>
                          <td className="px-5 py-3 text-right">
                            <span className={`font-medium ${routeOk ? 'text-white' : 'text-red-400'}`}>
                              {routeOk ? 'Yes' : 'No'}
                            </span>
                          </td>
                        </tr>
                        {isExp && (
                          <tr className="bg-[#080808]">
                            <td colSpan={12} className="px-6 py-4">
                              <div className="mb-3 space-y-1.5 text-[11px] text-neutral-400">
                                <div className="flex flex-wrap items-center justify-between gap-2">
                                  <span className="font-mono text-neutral-200">{rt.depotCode} → {rt.customers.join(' → ')} → {rt.depotCode}</span>
                                  {cb && (
                                    <span className="font-mono text-neutral-300">
                                      Fuel {formatINR(cb.fuelCost)} · Driver {formatINR(cb.driverCost)} · Maint {formatINR(cb.maintenanceCost)} · Fixed {formatINR(cb.fixedCost)}
                                      {cb.costPerKm != null ? ` · ${formatINR(cb.costPerKm)}/km` : ''}
                                    </span>
                                  )}
                                </div>
                                {rt.allocationReason && (
                                  <div className="border border-neutral-800 bg-[#0d0d0d] px-3 py-2 text-neutral-300">
                                    <span className="font-semibold text-white">Allocation rationale: </span>
                                    {rt.allocationReason}
                                  </div>
                                )}
                              </div>
                              <div className="overflow-x-auto border border-neutral-800">
                                <table className="w-full text-left font-mono text-[11px]">
                                  <thead>
                                    <tr className="border-b border-neutral-800 bg-[#101010] text-neutral-500">
                                      <th className="px-3 py-2">#</th>
                                      <th className="px-3 py-2">Customer</th>
                                      <th className="px-3 py-2">Name</th>
                                      <th className="px-3 py-2 text-right">Demand</th>
                                      <th className="px-3 py-2 text-right">Cum. Load</th>
                                      <th className="px-3 py-2 text-right">Leg Dist</th>
                                      <th className="px-3 py-2 text-right">Leg Time</th>
                                      <th className="px-3 py-2 text-right">Window</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-neutral-800/60">
                                    {rt.stops.map((s, sIdx) => (
                                      <tr key={`${rt.routeIndex}-${s.code}-${sIdx}`}>
                                        <td className="px-3 py-1.5 text-neutral-500">{sIdx + 1}</td>
                                        <td className="px-3 py-1.5 font-semibold text-white">{s.code}</td>
                                        <td className="px-3 py-1.5 font-sans text-neutral-300">{s.name}</td>
                                        <td className="px-3 py-1.5 text-right text-neutral-300 tabular">{s.demand}</td>
                                        <td className="px-3 py-1.5 text-right text-white tabular">{s.cumulativeLoad} / {rt.vehicleCapacity}</td>
                                        <td className="px-3 py-1.5 text-right text-neutral-300 tabular">{s.legDistance.toFixed(2)} {activeRun.distanceUnit}</td>
                                        <td className="px-3 py-1.5 text-right text-neutral-400 tabular">
                                          {s.legDurationMin.toFixed(1)}m{s.serviceDurationMin ? ` (+${s.serviceDurationMin}m)` : ''}
                                        </td>
                                        <td className={`px-3 py-1.5 text-right tabular ${s.timeWindowStatus === 'late' ? 'text-red-400' : 'text-neutral-400'}`}>
                                          {s.timeWindowStart || s.timeWindowEnd ? `${s.timeWindowStart ?? '—'}–${s.timeWindowEnd ?? '—'}` : '—'}
                                        </td>
                                      </tr>
                                    ))}
                                  </tbody>
                                </table>
                              </div>
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}

          {detailTab === 'depots' && (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-neutral-800 text-neutral-500">
                    <th className="px-5 py-3 font-medium">Depot</th>
                    <th className="px-4 py-3 text-right font-medium">Vehicles</th>
                    <th className="px-4 py-3 text-right font-medium">Customers</th>
                    <th className="px-4 py-3 text-right font-medium">Demand / Cap</th>
                    <th className="px-5 py-3 font-medium">Assigned IDs</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-800/80">
                  {activeRun.depotAssignments.map((d) => (
                    <tr key={d.depotCode}>
                      <td className="px-5 py-3 font-mono font-semibold text-white">
                        {d.depotCode} <span className="font-sans font-normal text-neutral-400">· {d.depotName}</span>
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-neutral-300 tabular">{d.vehicleCount}</td>
                      <td className="px-4 py-3 text-right font-mono text-white tabular">{d.customerCodes.length}</td>
                      <td className="px-4 py-3 text-right font-mono text-neutral-300 tabular">
                        {d.assignedDemand} / {d.availableCapacity}
                      </td>
                      <td className="px-5 py-3 font-mono text-[11px] text-neutral-400">
                        {d.customerCodes.length > 0 ? d.customerCodes.join(', ') : 'None'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {detailTab === 'vehicles' && (
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead>
                  <tr className="border-b border-neutral-800 text-neutral-500">
                    <th className="px-5 py-3 font-medium">Vehicle</th>
                    <th className="px-4 py-3 font-medium">Depot</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                    <th className="px-4 py-3 text-right font-medium">Load / Cap</th>
                    <th className="px-4 py-3 text-right font-medium">Util.</th>
                    <th className="px-5 py-3 font-medium">Note</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-neutral-800/80">
                  {activeRun.vehicleAllocations.map((v) => (
                    <tr key={v.vehicleCode}>
                      <td className="px-5 py-2.5 font-mono font-semibold text-white">{v.vehicleCode}</td>
                      <td className="px-4 py-2.5 font-mono text-neutral-300">{v.depotCode}</td>
                      <td className="px-4 py-2.5 capitalize">
                        <span className={v.status === 'allocated' ? 'text-white' : v.status === 'idle' ? 'text-neutral-400' : 'text-neutral-600'}>
                          {v.status === 'allocated' ? `Route #${v.assignedRouteIndex}` : v.status}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono text-neutral-300 tabular">
                        {v.assignedLoad} / {v.capacity}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono text-neutral-300 tabular">
                        {v.utilizationPct.toFixed(0)}%
                      </td>
                      <td className="px-5 py-2.5 text-neutral-500">{v.note || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {detailTab === 'unassigned' && (
            <div className="p-5 text-xs">
              {unassignedCount === 0 ? (
                <div className="flex items-center gap-2 text-white">
                  <CheckCircle2 className="h-4 w-4" />
                  All customers assigned once with zero duplicates.
                </div>
              ) : (
                <ul className="space-y-2">
                  {activeRun.unassignedCustomers.map((u) => (
                    <li key={u.code} className="border border-amber-900/60 bg-amber-950/20 px-4 py-2.5 text-amber-200">
                      <span className="font-mono font-semibold">{u.code}</span> (demand {u.demand}): {u.reason}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
