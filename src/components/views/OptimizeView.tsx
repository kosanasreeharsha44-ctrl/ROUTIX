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
  { id: 'validation', label: 'Validate' },
  { id: 'depot-assignment', label: 'Depots' },
  { id: 'vehicle-allocation', label: 'Fleet' },
  { id: 'algorithm', label: 'Solver' },
  { id: 'route-generation', label: 'Routes' },
  { id: 'constraint-validation', label: 'Check' },
  { id: 'final-results', label: 'Done' },
];

const formatExecTime = (ms: number): string =>
  ms < 1000 ? `${Math.round(ms)}ms` : `${(ms / 1000).toFixed(3)}s`;

const formatTravelTime = (minutes: number): string => {
  const totalSec = Math.max(0, Math.round(minutes * 60));
  const h = Math.floor(totalSec / 3600);
  const m = Math.floor((totalSec % 3600) / 60);
  const s = totalSec % 60;
  if (h > 0) return `${h}h ${String(m).padStart(2, '0')}m ${String(s).padStart(2, '0')}s`;
  return `${m}m ${String(s).padStart(2, '0')}s`;
};

const inputCls =
  'w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-600 transition focus:border-zinc-500 focus:outline-none disabled:opacity-50';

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
  const [showAdaptive, setShowAdaptive] = useState(false);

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
      {/* Header */}
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <h1 className="text-xl font-semibold tracking-tight text-zinc-50">Optimize</h1>
        {activeRun && (
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <button
              onClick={() => exportRunJson(activeRun)}
              className="flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900/60 px-3 py-1.5 text-xs font-medium text-zinc-300 transition hover:border-zinc-700 hover:bg-zinc-800/70 hover:text-zinc-100 whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" />
              JSON
            </button>
            <button
              onClick={() => exportRunCsv(activeRun)}
              className="flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900/60 px-3 py-1.5 text-xs font-medium text-zinc-300 transition hover:border-zinc-700 hover:bg-zinc-800/70 hover:text-zinc-100 whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" />
              CSV
            </button>
            <button
              onClick={() => exportRunExcel(workspace, activeRun, depots, customers)}
              className="flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900/60 px-3 py-1.5 text-xs font-medium text-zinc-300 transition hover:border-zinc-700 hover:bg-zinc-800/70 hover:text-zinc-100 whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" />
              Excel
            </button>
          </div>
        )}
      </div>

      {/* Controls */}
      <div className="rounded-xl border border-zinc-800/80 bg-[#101013] p-5">
        <div className="grid grid-cols-1 gap-3.5 md:grid-cols-2 xl:grid-cols-6">
          <label className="block text-xs xl:col-span-2">
            <span className="mb-1.5 block text-[11px] text-zinc-500">Algorithm</span>
            <select
              value={mode}
              onChange={(e) => setMode(e.target.value as 'adaptive' | AlgorithmId)}
              disabled={busy}
              className={inputCls}
            >
              <option value="adaptive">Adaptive Auto-Select</option>
              {ALL_ALGORITHMS.map((alg) => {
                const avail = isAlgAvailable(alg.id);
                return (
                  <option key={alg.id} value={alg.id} disabled={!avail}>
                    {alg.name}{!avail ? ' (unavailable)' : ''}
                  </option>
                );
              })}
            </select>
          </label>

          <label className="block text-xs">
            <span className="mb-1.5 block text-[11px] text-zinc-500">Budget (sec)</span>
            <input
              type="number"
              min={1}
              max={60}
              value={seconds}
              disabled={busy}
              onChange={(e) => setSeconds(Math.max(1, Math.min(60, Number(e.target.value) || 3)))}
              className={`${inputCls} font-mono`}
            />
          </label>

          <label className="block text-xs">
            <span className="mb-1.5 block text-[11px] text-zinc-500">Seed</span>
            <input
              type="number"
              value={seed}
              disabled={busy}
              onChange={(e) => setSeed(Math.floor(Number(e.target.value) || 0))}
              className={`${inputCls} font-mono`}
            />
          </label>

          <label className="block text-xs xl:col-span-2">
            <span className="mb-1.5 block text-[11px] text-zinc-500">Label</span>
            <input
              value={label}
              disabled={busy}
              onChange={(e) => setLabel(e.target.value)}
              placeholder="Optional run label"
              className={inputCls}
            />
          </label>
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-4 border-t border-zinc-800/70 pt-4">
          <div className="flex flex-wrap items-center gap-5 text-xs text-zinc-400">
            {isGeo && (
              <>
                <label className="flex items-center gap-2 hover:text-zinc-200">
                  <input
                    type="checkbox"
                    checked={useOsrmMatrix}
                    disabled={busy}
                    onChange={(e) => setUseOsrmMatrix(e.target.checked)}
                    className="accent-zinc-100"
                  />
                  Road matrix
                </label>
                <label className="flex items-center gap-2 hover:text-zinc-200">
                  <input
                    type="checkbox"
                    checked={fetchRoadGeometry}
                    disabled={busy}
                    onChange={(e) => setFetchRoadGeometry(e.target.checked)}
                    className="accent-zinc-100"
                  />
                  Road geometry
                </label>
              </>
            )}
            {health && (
              <span className="font-mono text-[11px] text-zinc-500">
                {availableAlgCount}/6 engines · PyVRP {health.pythonPyvrpAvailable ? 'on' : 'off'} · OR-Tools {health.pythonOrtoolsAvailable ? 'on' : 'off'}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {busy ? (
              <button
                onClick={onCancel}
                className="flex items-center gap-1.5 rounded-lg border border-red-800/80 bg-red-950/30 px-4 py-2 text-xs font-medium text-red-200 transition hover:bg-red-900/40 whitespace-nowrap"
              >
                <Square className="h-3 w-3 fill-current" />
                Cancel
              </button>
            ) : (
              <>
                <button
                  onClick={handleCompare}
                  disabled={!canRun}
                  className="flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900/60 px-3.5 py-2 text-xs font-medium text-zinc-200 transition hover:border-zinc-700 hover:bg-zinc-800/70 disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap"
                >
                  <BarChart3 className="h-3.5 w-3.5" />
                  Compare All
                </button>
                <button
                  onClick={handleRun}
                  disabled={!canRun}
                  className="flex items-center gap-1.5 rounded-lg bg-zinc-100 px-4 py-2 text-xs font-semibold text-zinc-950 transition hover:bg-white disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap"
                >
                  {mode === 'adaptive' ? <Sparkles className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5 fill-current" />}
                  {mode === 'adaptive' ? 'Run Adaptive' : 'Run'}
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Error Banner */}
      {error && (
        <div className="flex flex-col justify-between gap-3 rounded-xl border border-red-900/60 bg-red-950/20 px-4 py-3 text-xs text-red-200 sm:flex-row sm:items-center">
          <div className="flex items-start gap-2.5">
            <XCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-400" />
            <div>
              <div className="font-medium">Optimization failed</div>
              <div className="mt-0.5 text-red-300/90">{error}</div>
            </div>
          </div>
          {!busy && canRun && (
            <button
              onClick={handleRun}
              className="flex shrink-0 items-center gap-1.5 rounded-lg border border-red-800/70 px-3 py-1.5 text-xs font-medium text-red-100 transition hover:bg-red-900/40 whitespace-nowrap"
            >
              <RotateCcw className="h-3 w-3" />
              Retry
            </button>
          )}
        </div>
      )}

      {/* Run Summary Strip */}
      {(busy || displayedStages.length > 0 || activeRun) && (
        <div className="overflow-hidden rounded-xl border border-zinc-800/80 bg-[#101013]">
          <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5">
            <div className="flex items-center gap-2.5">
              {busy ? (
                <Loader2 className="h-4 w-4 animate-spin text-zinc-200" />
              ) : activeRun?.feasible ? (
                <CheckCircle2 className="h-4 w-4 text-emerald-400" />
              ) : activeRun ? (
                <AlertTriangle className="h-4 w-4 text-amber-300" />
              ) : (
                <XCircle className="h-4 w-4 text-red-400" />
              )}
              <span className="text-sm font-medium text-zinc-100">
                {busy
                  ? comparing
                    ? `Comparing · ${liveProgress?.algorithm?.toUpperCase() || 'Preparing'}…`
                    : liveProgress?.message || 'Running…'
                  : activeRun
                    ? `${activeRun.algorithm.toUpperCase()}${activeRun.engineVersion ? ` v${activeRun.engineVersion}` : ''} · ${activeRun.feasible ? 'Feasible' : 'Incomplete'}`
                    : 'Stopped'}
              </span>
            </div>
            <span className="font-mono text-xs text-zinc-400 tabular">
              {liveProgress ? `${liveProgress.percent}%` : activeRun ? '100%' : '—'} ·{' '}
              {liveProgress
                ? formatExecTime(liveProgress.elapsedMs)
                : activeRun
                  ? formatExecTime(activeRun.runtimeMs)
                  : '0ms'}
            </span>
          </div>

          <div className="h-1 w-full bg-zinc-900">
            <div
              className={`h-full transition-all duration-150 ${!busy && activeRun && !activeRun.feasible ? 'bg-amber-400' : 'bg-zinc-100'}`}
              style={{
                width: `${liveProgress ? Math.min(100, liveProgress.percent) : activeRun ? 100 : 0}%`,
              }}
            />
          </div>

          <div className="grid grid-cols-2 divide-y divide-zinc-800/70 border-t border-zinc-800/70 sm:grid-cols-3 lg:grid-cols-6 lg:divide-x lg:divide-y-0">
            <div className="px-5 py-3.5">
              <div className="text-[11px] text-zinc-500">Algorithm</div>
              <div className="mt-1 font-mono text-sm font-semibold text-zinc-100">
                {(liveProgress?.selectedAlgorithm ?? liveProgress?.algorithm ?? activeRun?.algorithm ?? '—').toUpperCase()}
              </div>
            </div>
            <div className="px-5 py-3.5">
              <div className="text-[11px] text-zinc-500">Assigned</div>
              <div className="mt-1 font-mono text-sm font-semibold text-zinc-100 tabular">
                {liveProgress
                  ? `${liveProgress.customersAssigned} / ${liveProgress.customersTotal}`
                  : activeRun
                    ? `${activeRun.routes.reduce((a, r) => a + r.customers.length, 0)} / ${customers.length}`
                    : '—'}
              </div>
            </div>
            <div className="px-5 py-3.5">
              <div className="text-[11px] text-zinc-500">Unassigned</div>
              <div className={`mt-1 font-mono text-sm font-semibold tabular ${(liveProgress?.customersUnassigned ?? unassignedCount) > 0 ? 'text-red-400' : 'text-zinc-100'}`}>
                {liveProgress ? liveProgress.customersUnassigned : unassignedCount}
              </div>
            </div>
            <div className="px-5 py-3.5">
              <div className="text-[11px] text-zinc-500">Vehicles</div>
              <div className="mt-1 font-mono text-sm font-semibold text-zinc-100 tabular">
                {liveProgress
                  ? `${liveProgress.vehiclesAllocated} / ${liveProgress.vehiclesTotal}`
                  : activeRun
                    ? `${activeRun.routeCount} / ${activeRun.vehicleAllocations.filter((v) => v.status !== 'inactive').length}`
                    : '—'}
              </div>
            </div>
            <div className="px-5 py-3.5">
              <div className="text-[11px] text-zinc-500">Distance</div>
              <div className="mt-1 font-mono text-sm font-semibold text-zinc-100 tabular">
                {liveProgress?.bestDistance != null
                  ? `${liveProgress.bestDistance.toFixed(2)} ${workspace.distanceUnit}`
                  : activeRun
                    ? `${activeRun.totalDistance.toFixed(2)} ${activeRun.distanceUnit}`
                    : '—'}
              </div>
            </div>
            <div className="px-5 py-3.5">
              <div className="text-[11px] text-zinc-500">Travel Time</div>
              <div className="mt-1 font-mono text-sm font-semibold text-zinc-100 tabular">
                {activeRun ? formatTravelTime(activeRun.totalDurationMin) : '—'}
              </div>
            </div>
          </div>

          {displayedStages.length > 0 && (
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2 border-t border-zinc-800/70 px-5 py-3 text-[11px]">
              {DEFAULT_STAGE_LABELS.map((meta) => {
                const st = displayedStages.find((s) => s.id === meta.id);
                const status = st?.status ?? 'pending';
                return (
                  <span
                    key={meta.id}
                    title={st?.detail || ''}
                    className={`inline-flex items-center gap-1.5 ${
                      status === 'running'
                        ? 'text-zinc-100'
                        : status === 'error'
                          ? 'text-red-400'
                          : status === 'warning'
                            ? 'text-amber-300'
                            : status === 'done'
                              ? 'text-zinc-400'
                              : 'text-zinc-600'
                    }`}
                  >
                    {status === 'running' && <Loader2 className="h-3 w-3 animate-spin" />}
                    {status === 'done' && <CheckCircle2 className="h-3 w-3 text-emerald-400/80" />}
                    {status === 'warning' && <AlertTriangle className="h-3 w-3" />}
                    {status === 'error' && <XCircle className="h-3 w-3" />}
                    {status === 'pending' && <Clock className="h-3 w-3" />}
                    {meta.label}
                  </span>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Warnings / Unassigned */}
      {activeRun && (activeRun.unsupportedConstraints?.length ?? 0) > 0 && (
        <div className="rounded-xl border border-amber-900/50 bg-amber-950/15 px-5 py-3.5 text-xs">
          <div className="flex items-center gap-2 font-medium text-amber-300">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            Constraint limitations
          </div>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-[11px] text-amber-100/85">
            {activeRun.unsupportedConstraints!.map((note, idx) => (
              <li key={idx}>{note}</li>
            ))}
          </ul>
        </div>
      )}

      {activeRun && unassignedCount > 0 && (
        <div className="overflow-hidden rounded-xl border border-amber-900/50 bg-amber-950/15 text-xs">
          <div className="flex items-center gap-2 px-5 py-3 font-medium text-amber-300">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            {unassignedCount} unassigned stop{unassignedCount === 1 ? '' : 's'}
          </div>
          <div className="overflow-x-auto border-t border-amber-900/40">
            <table className="w-full text-left font-mono text-[11px]">
              <thead>
                <tr className="border-b border-amber-900/40 text-amber-200/70">
                  <th className="px-5 py-2 font-medium">Stop</th>
                  <th className="px-3 py-2 text-right font-medium">Demand</th>
                  <th className="px-3 py-2 font-medium">Depots</th>
                  <th className="px-5 py-2 font-sans font-medium">Reason</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-amber-900/30 text-amber-100">
                {activeRun.unassignedCustomers.map((u) => (
                  <tr key={u.code}>
                    <td className="px-5 py-2 font-semibold">{u.code}</td>
                    <td className="px-3 py-2 text-right tabular">{u.demand}</td>
                    <td className="px-3 py-2">{u.eligibleDepots.length ? u.eligibleDepots.join(', ') : 'Any'}</td>
                    <td className="px-5 py-2 font-sans">{u.reason}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* Map + Convergence & Log */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <div className="flex flex-col overflow-hidden rounded-xl border border-zinc-800/80 bg-[#101013] xl:col-span-2">
          <div className="flex items-center justify-between border-b border-zinc-800/70 px-5 py-3 text-xs">
            <span className="text-zinc-300">
              {selectedRouteIndex !== null
                ? `Route #${selectedRouteIndex}`
                : activeRun
                  ? `${activeRun.routeCount} routes · ${activeRun.totalDistance.toFixed(2)} ${activeRun.distanceUnit} · ${activeRun.distanceSource}`
                  : depots.length === 0 || customers.length === 0
                    ? 'Route Map'
                    : `${depots.length} depots · ${customers.length} stops`}
            </span>
            {selectedRouteIndex !== null && (
              <button
                onClick={() => setSelectedRouteIndex(null)}
                className="text-xs text-zinc-200 underline underline-offset-4 hover:text-white"
              >
                Show all
              </button>
            )}
          </div>
          <div className="p-2">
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
        </div>

        <div className="flex flex-col gap-6">
          <div className="rounded-xl border border-zinc-800/80 bg-[#101013] p-5">
            <div className="flex items-center justify-between border-b border-zinc-800/70 pb-3">
              <h2 className="text-xs font-medium text-zinc-200">Convergence</h2>
              <span className="font-mono text-[11px] text-zinc-500 tabular">
                {activeRun ? formatExecTime(activeRun.runtimeMs) : '—'}
              </span>
            </div>
            <div className="mt-4 h-[200px] w-full">
              {!activeRun || activeRun.history.length === 0 ? (
                <div className="flex h-full items-center justify-center text-xs text-zinc-500">
                  No run data yet.
                </div>
              ) : (
                <ResponsiveContainer width="100%" height="100%">
                  <LineChart data={activeRun.history} margin={{ top: 6, right: 8, left: -12, bottom: 0 }}>
                    <CartesianGrid stroke="#27272a" strokeDasharray="3 3" vertical={false} />
                    <XAxis dataKey="timeSec" tick={{ fill: '#71717a', fontSize: 10 }} axisLine={{ stroke: '#27272a' }} tickLine={false} unit="s" />
                    <YAxis domain={['auto', 'auto']} tick={{ fill: '#71717a', fontSize: 10 }} axisLine={false} tickLine={false} />
                    <Tooltip
                      contentStyle={{ background: '#111114', border: '1px solid #27272a', borderRadius: '8px', fontSize: '11px', color: '#f4f4f5' }}
                    />
                    <Line type="stepAfter" dataKey="cost" name={`Distance (${activeRun.distanceUnit})`} stroke="#f4f4f5" strokeWidth={1.75} dot={{ r: 2, fill: '#f4f4f5' }} />
                  </LineChart>
                </ResponsiveContainer>
              )}
            </div>
          </div>

          <div className="flex-1 rounded-xl border border-zinc-800/80 bg-[#101013] p-5">
            <div className="flex items-center justify-between border-b border-zinc-800/70 pb-3">
              <h2 className="text-xs font-medium text-zinc-200">Cost &amp; Notes</h2>
              {runCapViolations > 0 && (
                <span className="font-mono text-[11px] text-amber-300">{runCapViolations} cap viol.</span>
              )}
            </div>
            {!activeRun ? (
              <p className="mt-4 text-xs text-zinc-500">Run an optimization to view cost breakdown and notes.</p>
            ) : (
              <div className="mt-4 space-y-4 text-xs">
                {cs && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="flex items-center gap-1.5 text-zinc-400">
                        <Fuel className="h-3.5 w-3.5" /> Total est. cost
                      </span>
                      <span className="font-mono text-sm font-semibold text-zinc-100 tabular">
                        {hasConfiguredCost ? formatINR(cs.totalEstimatedCost) : '—'}
                      </span>
                    </div>
                    <div className="grid grid-cols-2 gap-x-4 gap-y-1.5 border-t border-zinc-800/60 pt-2.5 text-[11px]">
                      <div className="flex justify-between">
                        <span className="text-zinc-500">Fuel</span>
                        <span className="font-mono text-zinc-300 tabular">{formatINR(cs.totalFuelCost)}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-zinc-500">Driver</span>
                        <span className="font-mono text-zinc-300 tabular">{formatINR(cs.totalDriverCost)}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-zinc-500">Maint.</span>
                        <span className="font-mono text-zinc-300 tabular">{formatINR(cs.totalMaintenanceCost)}</span>
                      </div>
                      <div className="flex justify-between">
                        <span className="text-zinc-500">Fixed</span>
                        <span className="font-mono text-zinc-300 tabular">{formatINR(cs.totalFixedCost + cs.totalOtherExpense)}</span>
                      </div>
                    </div>
                  </div>
                )}

                {activeRun.errors.length > 0 && (
                  <div className="rounded-lg border border-red-900/50 bg-red-950/20 p-3 text-red-300">
                    <div className="mb-1 font-medium">Issues</div>
                    <ul className="list-disc space-y-0.5 pl-4 text-[11px]">
                      {activeRun.errors.slice(0, 6).map((err, i) => (
                        <li key={i}>{err}</li>
                      ))}
                    </ul>
                  </div>
                )}

                {activeRun.log.length > 0 && (
                  <div className="max-h-[120px] space-y-1 overflow-y-auto border-t border-zinc-800/60 pt-3 font-mono text-[11px] leading-relaxed text-zinc-500">
                    {activeRun.log.map((line, i) => (
                      <div key={i}>{line}</div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Collapsible Adaptive Diagnostics */}
      {(shownAnalysis || shownEvaluations.length > 0 || shownSwitches.length > 0) && (
        <div className="overflow-hidden rounded-xl border border-zinc-800/80 bg-[#101013]">
          <button
            onClick={() => setShowAdaptive((v) => !v)}
            className="flex w-full items-center justify-between px-5 py-3.5 text-left text-xs transition hover:bg-zinc-800/30"
          >
            <div className="flex items-center gap-2 font-medium text-zinc-200">
              {showAdaptive ? <ChevronDown className="h-3.5 w-3.5 text-zinc-400" /> : <ChevronRight className="h-3.5 w-3.5 text-zinc-400" />}
              <span>Adaptive Selection Details</span>
              {activeRun?.adaptiveReport && (
                <span className="font-mono text-[11px] font-normal text-zinc-500">
                  {activeRun.adaptiveReport.initialAlgorithm.toUpperCase()} → {activeRun.adaptiveReport.finalAlgorithm.toUpperCase()}
                </span>
              )}
            </div>
            {bestFeasibleEntry?.run && comparison.length > 0 && (
              <span className="font-mono text-[11px] text-zinc-500">
                Compare best: {bestFeasibleEntry.shortName} ({bestFeasibleEntry.run.totalDistance.toFixed(2)} {bestFeasibleEntry.run.distanceUnit})
              </span>
            )}
          </button>

          {showAdaptive && (
            <div className="grid grid-cols-1 gap-6 border-t border-zinc-800/70 p-5 xl:grid-cols-3">
              {shownAnalysis && (
                <div className="space-y-3 text-xs">
                  <div className="grid grid-cols-2 gap-x-4 gap-y-2.5 font-mono text-[11px]">
                    <div>
                      <div className="text-zinc-500">Depots / Stops</div>
                      <div className="mt-0.5 text-zinc-100">{shownAnalysis.activeDepotCount} / {shownAnalysis.customerCount}</div>
                    </div>
                    <div>
                      <div className="text-zinc-500">Demand / Cap</div>
                      <div className="mt-0.5 text-zinc-100">
                        {shownAnalysis.demandToCapacityRatio > 99 ? '∞' : `${(shownAnalysis.demandToCapacityRatio * 100).toFixed(1)}%`}
                      </div>
                    </div>
                    <div>
                      <div className="text-zinc-500">Clustering</div>
                      <div className="mt-0.5 text-zinc-100">{(shownAnalysis.clusteringIndex * 100).toFixed(0)}%</div>
                    </div>
                    <div>
                      <div className="text-zinc-500">Complexity</div>
                      <div className="mt-0.5 text-zinc-100">{shownAnalysis.complexityScore}/100</div>
                    </div>
                  </div>
                  <ul className="space-y-1 border-t border-zinc-800/60 pt-3 text-[11px] text-zinc-400">
                    {shownAnalysis.summaryLines.map((line, i) => (
                      <li key={i}>{line}</li>
                    ))}
                  </ul>
                </div>
              )}

              {shownEvaluations.length > 0 && (
                <div className="space-y-3 text-xs xl:col-span-2">
                  <div className="grid grid-cols-2 gap-x-6 gap-y-3 sm:grid-cols-3">
                    {shownEvaluations.map((ev) => {
                      const isFinal = activeRun?.adaptiveReport?.finalAlgorithm === ev.algorithm;
                      return (
                        <div key={ev.algorithm}>
                          <div className="flex items-center justify-between">
                            <span className={isFinal ? 'font-medium text-zinc-50' : 'text-zinc-300'}>{ev.shortName}</span>
                            <span className="font-mono text-[11px] text-zinc-400 tabular">{ev.score}</span>
                          </div>
                          <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-zinc-800">
                            <div className={`h-full rounded-full ${isFinal ? 'bg-zinc-100' : 'bg-zinc-500'}`} style={{ width: `${ev.score}%` }} />
                          </div>
                        </div>
                      );
                    })}
                  </div>

                  {shownSwitches.length > 0 && (
                    <div className="border-t border-zinc-800/60 pt-3">
                      <div className="mb-2 flex items-center gap-1.5 text-[11px] font-medium text-zinc-300">
                        <GitBranch className="h-3.5 w-3.5" />
                        Switches ({shownSwitches.length})
                      </div>
                      <div className="space-y-1 font-mono text-[11px] text-zinc-400">
                        {shownSwitches.map((sw) => (
                          <div key={sw.step} className="flex flex-wrap items-center justify-between gap-2">
                            <span>
                              #{sw.step} {sw.fromAlgorithm} → {sw.toAlgorithm}{' '}
                              <span className="font-sans text-zinc-500">{sw.reason}</span>
                            </span>
                            <span className="text-zinc-500">{formatExecTime(sw.elapsedMs)}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Detailed Route / Depot / Vehicle / Unassigned Table */}
      {activeRun && (
        <div className="overflow-hidden rounded-xl border border-zinc-800/80 bg-[#101013]">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800/70 px-5 py-3">
            <div className="inline-flex flex-wrap items-center gap-0.5 rounded-lg border border-zinc-800/80 bg-zinc-950 p-0.5">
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
                  className={`rounded-md px-3 py-1.5 text-xs font-medium transition whitespace-nowrap ${
                    detailTab === tab.id
                      ? 'bg-zinc-100 text-zinc-950'
                      : 'text-zinc-400 hover:text-zinc-100'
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
                  <tr className="border-b border-zinc-800/70 text-[11px] text-zinc-500">
                    <th className="w-10 px-4 py-3" />
                    <th className="px-3 py-3 font-medium">Route</th>
                    <th className="px-3 py-3 font-medium">Depot</th>
                    <th className="px-3 py-3 font-medium">Vehicle</th>
                    <th className="px-3 py-3 text-right font-medium">Stops</th>
                    <th className="px-3 py-3 text-right font-medium">Load / Cap</th>
                    <th className="px-3 py-3 text-right font-medium">Util.</th>
                    <th className="px-3 py-3 text-right font-medium">Distance</th>
                    <th className="px-3 py-3 text-right font-medium">Time</th>
                    <th className="px-3 py-3 text-right font-medium">Cost (₹)</th>
                    <th className="px-5 py-3 text-right font-medium">Status</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-800/50">
                  {activeRun.routes.map((rt) => {
                    const isSel = selectedRouteIndex === rt.routeIndex;
                    const isExp = expandedRoute === rt.routeIndex;
                    const cb = rt.costBreakdown;
                    const shownDist = rt.geometrySource === 'osrm' && rt.roadDistance != null ? rt.roadDistance : rt.distance;
                    const shownDur = rt.geometrySource === 'osrm' && rt.roadDurationMin != null ? rt.roadDurationMin : rt.durationMin;
                    const routeOk = rt.feasible ?? rt.load <= rt.vehicleCapacity + 1e-6;
                    return (
                      <Fragment key={rt.routeIndex}>
                        <tr
                          onClick={() => setSelectedRouteIndex(isSel ? null : rt.routeIndex)}
                          className={`cursor-pointer transition ${isSel ? 'bg-zinc-800/60' : 'hover:bg-zinc-800/30'}`}
                        >
                          <td
                            className="px-4 py-2.5 text-zinc-400"
                            onClick={(e) => {
                              e.stopPropagation();
                              setExpandedRoute(isExp ? null : rt.routeIndex);
                            }}
                          >
                            {isExp ? <ChevronDown className="h-3.5 w-3.5 text-zinc-100" /> : <ChevronRight className="h-3.5 w-3.5" />}
                          </td>
                          <td className="px-3 py-2.5 font-mono font-medium text-zinc-100">#{rt.routeIndex}</td>
                          <td className="px-3 py-2.5 font-mono text-zinc-300">{rt.depotCode}</td>
                          <td className="px-3 py-2.5 font-mono text-zinc-200 whitespace-nowrap">{rt.vehicleCode}</td>
                          <td className="px-3 py-2.5 text-right font-mono text-zinc-300 tabular">{rt.customers.length}</td>
                          <td className="px-3 py-2.5 text-right font-mono text-zinc-100 tabular whitespace-nowrap">{rt.load} / {rt.vehicleCapacity}</td>
                          <td className="px-3 py-2.5 text-right font-mono text-zinc-300 tabular">{rt.utilizationPct.toFixed(0)}%</td>
                          <td className="px-3 py-2.5 text-right font-mono text-zinc-100 tabular whitespace-nowrap">{shownDist.toFixed(2)} {activeRun.distanceUnit}</td>
                          <td className="px-3 py-2.5 text-right font-mono text-zinc-300 tabular whitespace-nowrap">{formatTravelTime(shownDur)}</td>
                          <td className="px-3 py-2.5 text-right font-mono text-zinc-100 tabular whitespace-nowrap">
                            {cb ? (cb.isConfigured ? formatINR(cb.totalEstimatedCost) : '—') : formatINR(rt.totalCost)}
                          </td>
                          <td className="px-5 py-2.5 text-right">
                            <span className={`font-medium ${routeOk ? 'text-emerald-400' : 'text-red-400'}`}>
                              {routeOk ? 'Valid' : 'Over'}
                            </span>
                          </td>
                        </tr>
                        {isExp && (
                          <tr className="bg-zinc-950/80">
                            <td colSpan={11} className="px-6 py-4">
                              <div className="mb-3 flex flex-wrap items-center justify-between gap-2 text-[11px] text-zinc-400">
                                <span className="font-mono text-zinc-200">{rt.depotCode} → {rt.customers.join(' → ')} → {rt.depotCode}</span>
                                {cb && (
                                  <span className="font-mono text-zinc-400">
                                    Fuel {formatINR(cb.fuelCost)} · Driver {formatINR(cb.driverCost)} · Maint {formatINR(cb.maintenanceCost)} · Fixed {formatINR(cb.fixedCost)}
                                  </span>
                                )}
                              </div>
                              <div className="overflow-x-auto rounded-lg border border-zinc-800/70">
                                <table className="w-full text-left font-mono text-[11px]">
                                  <thead>
                                    <tr className="border-b border-zinc-800/70 bg-zinc-900/50 text-zinc-500">
                                      <th className="px-3 py-2 font-medium">#</th>
                                      <th className="px-3 py-2 font-medium">Stop</th>
                                      <th className="px-3 py-2 font-sans font-medium">Name</th>
                                      <th className="px-3 py-2 text-right font-medium">Demand</th>
                                      <th className="px-3 py-2 text-right font-medium">Load</th>
                                      <th className="px-3 py-2 text-right font-medium">Leg</th>
                                      <th className="px-3 py-2 text-right font-medium">Time</th>
                                      <th className="px-3 py-2 text-right font-medium">Window</th>
                                    </tr>
                                  </thead>
                                  <tbody className="divide-y divide-zinc-800/50">
                                    {rt.stops.map((s, sIdx) => (
                                      <tr key={`${rt.routeIndex}-${s.code}-${sIdx}`}>
                                        <td className="px-3 py-1.5 text-zinc-500">{sIdx + 1}</td>
                                        <td className="px-3 py-1.5 font-semibold text-zinc-100">{s.code}</td>
                                        <td className="px-3 py-1.5 font-sans text-zinc-300">{s.name}</td>
                                        <td className="px-3 py-1.5 text-right text-zinc-300 tabular">{s.demand}</td>
                                        <td className="px-3 py-1.5 text-right text-zinc-100 tabular">{s.cumulativeLoad} / {rt.vehicleCapacity}</td>
                                        <td className="px-3 py-1.5 text-right text-zinc-300 tabular">{s.legDistance.toFixed(2)} {activeRun.distanceUnit}</td>
                                        <td className="px-3 py-1.5 text-right text-zinc-400 tabular">
                                          {s.legDurationMin.toFixed(1)}m{s.serviceDurationMin ? ` (+${s.serviceDurationMin}m)` : ''}
                                        </td>
                                        <td className={`px-3 py-1.5 text-right tabular ${s.timeWindowStatus === 'late' ? 'text-red-400' : 'text-zinc-400'}`}>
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
                  <tr className="border-b border-zinc-800/70 text-[11px] text-zinc-500">
                    <th className="px-5 py-3 font-medium">Depot</th>
                    <th className="px-4 py-3 text-right font-medium">Vehicles</th>
                    <th className="px-4 py-3 text-right font-medium">Stops</th>
                    <th className="px-4 py-3 text-right font-medium">Demand / Cap</th>
                    <th className="px-5 py-3 font-medium">Assigned</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-800/50">
                  {activeRun.depotAssignments.map((d) => (
                    <tr key={d.depotCode} className="hover:bg-zinc-800/30">
                      <td className="px-5 py-2.5 font-mono font-medium text-zinc-100">
                        {d.depotCode} <span className="font-sans font-normal text-zinc-500">· {d.depotName}</span>
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono text-zinc-300 tabular">{d.vehicleCount}</td>
                      <td className="px-4 py-2.5 text-right font-mono text-zinc-100 tabular">{d.customerCodes.length}</td>
                      <td className="px-4 py-2.5 text-right font-mono text-zinc-300 tabular">
                        {d.assignedDemand} / {d.availableCapacity}
                      </td>
                      <td className="px-5 py-2.5 font-mono text-[11px] text-zinc-400">
                        {d.customerCodes.length > 0 ? d.customerCodes.join(', ') : '—'}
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
                  <tr className="border-b border-zinc-800/70 text-[11px] text-zinc-500">
                    <th className="px-5 py-3 font-medium">Vehicle</th>
                    <th className="px-4 py-3 font-medium">Depot</th>
                    <th className="px-4 py-3 font-medium">Status</th>
                    <th className="px-4 py-3 text-right font-medium">Load / Cap</th>
                    <th className="px-4 py-3 text-right font-medium">Util.</th>
                    <th className="px-5 py-3 font-medium">Note</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-zinc-800/50">
                  {activeRun.vehicleAllocations.map((v) => (
                    <tr key={v.vehicleCode} className="hover:bg-zinc-800/30">
                      <td className="px-5 py-2.5 font-mono font-medium text-zinc-100">{v.vehicleCode}</td>
                      <td className="px-4 py-2.5 font-mono text-zinc-300">{v.depotCode}</td>
                      <td className="px-4 py-2.5 capitalize">
                        <span className={v.status === 'allocated' ? 'text-emerald-400' : v.status === 'idle' ? 'text-zinc-400' : 'text-zinc-600'}>
                          {v.status === 'allocated' ? `Route #${v.assignedRouteIndex}` : v.status}
                        </span>
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono text-zinc-300 tabular">
                        {v.assignedLoad} / {v.capacity}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono text-zinc-300 tabular">
                        {v.utilizationPct.toFixed(0)}%
                      </td>
                      <td className="px-5 py-2.5 text-zinc-500">{v.note || '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {detailTab === 'unassigned' && (
            <div className="p-5 text-xs">
              {unassignedCount === 0 ? (
                <div className="flex items-center gap-2 text-emerald-400">
                  <CheckCircle2 className="h-4 w-4" />
                  All stops assigned.
                </div>
              ) : (
                <ul className="space-y-2">
                  {activeRun.unassignedCustomers.map((u) => (
                    <li key={u.code} className="rounded-lg border border-amber-900/50 bg-amber-950/15 px-4 py-2.5 text-amber-200">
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
