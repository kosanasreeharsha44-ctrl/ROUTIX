import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { onAuthStateChanged, type User } from 'firebase/auth';
import {
  BarChart3,
  Cloud,
  Database,
  History,
  LayoutDashboard,
  LogIn,
  Menu,
  Play,
  Route,
  Settings,
  Trophy,
  X,
} from 'lucide-react';
import { CompareView } from './components/views/CompareView.tsx';
import { HistoryView } from './components/views/HistoryView.tsx';
import { InputsView } from './components/views/InputsView.tsx';
import { OptimizeView } from './components/views/OptimizeView.tsx';
import { OverviewView } from './components/views/OverviewView.tsx';
import { ResultsView } from './components/views/ResultsView.tsx';
import { SettingsView } from './components/views/SettingsView.tsx';
import demoDatasetJson from '../ROUTIX/datasets/DEMO.json';
import { fetchJsonWithRetry, streamOptimization } from './lib/api.ts';
import { applyCostEngineToRun } from './lib/costEngine.ts';
import { createEmptyWorkspace } from './lib/demoData.ts';
import {
  auth,
  deleteRunFromCloud,
  loadUserWorkspaces,
  loadWorkspaceBundle,
  saveRunToCloud,
  saveWorkspaceToCloud,
  signInWithGoogle,
  signOutUser,
  testFirestoreConnection,
} from './lib/firebase.ts';
import type { ParsedDataset } from './lib/io.ts';
import { loadLocalState, saveLocalState, type LocalWorkspaceData, type PersistedState } from './lib/storage.ts';
import {
  ALL_ALGORITHMS,
  type AlgorithmComparisonEntry,
  type AlgorithmEvaluation,
  type AlgorithmId,
  type AlgorithmSwitchEvent,
  type CoordinateMode,
  type Customer,
  type DatasetAnalysis,
  type Depot,
  type DistanceUnit,
  type FuelPriceApiResponse,
  type FuelPriceConfig,
  type LiveProgressEvent,
  type NavSection,
  type OptimizationRun,
  type PipelineStageState,
  type ServerHealth,
  type Vehicle,
  type Workspace,
} from './types/routix.ts';

const PRIMARY_NAV: Array<{ id: NavSection; label: string; icon: typeof LayoutDashboard }> = [
  { id: 'overview', label: 'Overview', icon: LayoutDashboard },
  { id: 'inputs', label: 'Input Data', icon: Database },
  { id: 'optimize', label: 'Route Optimisation', icon: Route },
  { id: 'compare', label: 'Algorithm Comparison', icon: BarChart3 },
  { id: 'results', label: 'Final Results', icon: Trophy },
];

const UTILITY_NAV: Array<{ id: NavSection; label: string; icon: typeof LayoutDashboard }> = [
  { id: 'history', label: 'Run History', icon: History },
  { id: 'settings', label: 'Settings & Sync', icon: Settings },
];

const ALL_NAV = [...PRIMARY_NAV, ...UTILITY_NAV];

function initialPipelineStages(): PipelineStageState[] {
  return [
    { id: 'validation', label: '1. Dataset validation', status: 'pending', detail: 'Waiting' },
    { id: 'depot-assignment', label: '2. Customer-to-depot assignment', status: 'pending', detail: 'Waiting' },
    { id: 'vehicle-allocation', label: '3. Vehicle allocation', status: 'pending', detail: 'Waiting' },
    { id: 'algorithm', label: '4. Algorithm execution', status: 'pending', detail: 'Waiting' },
    { id: 'route-generation', label: '5. Route generation', status: 'pending', detail: 'Waiting' },
    { id: 'constraint-validation', label: '6. Constraint validation', status: 'pending', detail: 'Waiting' },
    { id: 'final-results', label: '7. Final optimization results', status: 'pending', detail: 'Waiting' },
  ];
}

export default function App() {
  const [state, setState] = useState<PersistedState>(() => loadLocalState());
  const [activeNav, setActiveNav] = useState<NavSection>('overview');
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [activeRunId, setActiveRunId] = useState<string | null>(null);
  const [optimizing, setOptimizing] = useState(false);
  const [comparing, setComparing] = useState(false);
  const [liveProgress, setLiveProgress] = useState<LiveProgressEvent | null>(null);
  const [liveStages, setLiveStages] = useState<PipelineStageState[]>([]);
  const [liveAnalysis, setLiveAnalysis] = useState<DatasetAnalysis | null>(null);
  const [liveEvaluations, setLiveEvaluations] = useState<AlgorithmEvaluation[]>([]);
  const [liveSwitchEvents, setLiveSwitchEvents] = useState<AlgorithmSwitchEvent[]>([]);
  const [comparison, setComparison] = useState<AlgorithmComparisonEntry[]>([]);
  const [optError, setOptError] = useState('');
  const [toast, setToast] = useState<string | null>(null);
  const [health, setHealth] = useState<ServerHealth | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const [user, setUser] = useState<User | null>(null);
  const [syncing, setSyncing] = useState(false);

  const showToast = useCallback((message: string) => {
    setToast(message);
    window.setTimeout(() => {
      setToast((prev) => (prev === message ? null : prev));
    }, 3600);
  }, []);

  useEffect(() => {
    saveLocalState(state);
  }, [state]);

  useEffect(() => {
    fetchJsonWithRetry<ServerHealth>('/api/health', { timeoutMs: 8000, retries: 2 })
      .then((data) => {
        setHealth(data);
        const nowAvailable = new Set(data.algorithms ?? []);
        if (nowAvailable.has('ortools') || nowAvailable.has('pyvrp')) {
          setComparison((prev) =>
            prev.map((entry) =>
              entry.status === 'error' &&
              nowAvailable.has(entry.algorithm) &&
              /not installed|unavailable in current runtime/i.test(entry.error ?? '')
                ? {
                    algorithm: entry.algorithm,
                    name: entry.name,
                    shortName: entry.shortName,
                    status: 'pending',
                  }
                : entry,
            ),
          );
          setState((prev) => ({
            ...prev,
            workspaces: Object.fromEntries(
              Object.entries(prev.workspaces).map(([wsId, wsData]) => {
                if (!wsData.comparison?.length) return [wsId, wsData];
                const nextComp = wsData.comparison.map((entry) =>
                  entry.status === 'error' &&
                  nowAvailable.has(entry.algorithm) &&
                  /not installed|unavailable in current runtime/i.test(entry.error ?? '')
                    ? {
                        algorithm: entry.algorithm,
                        name: entry.name,
                        shortName: entry.shortName,
                        status: 'pending' as const,
                      }
                    : entry,
                );
                return [wsId, { ...wsData, comparison: nextComp }];
              }),
            ),
          }));
        }
      })
      .catch(() => {
        // Backend health check failed gracefully
      });
    void testFirestoreConnection();
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (nextUser) => {
      setUser(nextUser);
      if (!nextUser) return;
      try {
        setSyncing(true);
        const cloudWorkspaces = await loadUserWorkspaces(nextUser.uid);
        if (cloudWorkspaces.length === 0) {
          setSyncing(false);
          return;
        }
        const bundles = await Promise.all(cloudWorkspaces.map((ws) => loadWorkspaceBundle(nextUser.uid, ws)));
        setState((prev) => {
          const merged = { ...prev.workspaces };
          for (const b of bundles) merged[b.workspace.id] = b;
          return {
            ...prev,
            activeWorkspaceId: merged[prev.activeWorkspaceId] ? prev.activeWorkspaceId : bundles[0].workspace.id,
            workspaces: merged,
          };
        });
        showToast(`Loaded ${bundles.length} workspace(s) from Cloud Firestore.`);
      } catch (err) {
        console.error(err);
        showToast('Cloud sync failed. Continuing in local mode.');
      } finally {
        setSyncing(false);
      }
    });
    return unsub;
  }, [showToast]);

  const current: LocalWorkspaceData = useMemo(() => {
    return state.workspaces[state.activeWorkspaceId] || Object.values(state.workspaces)[0];
  }, [state]);

  const allWorkspaces = useMemo(() => Object.values(state.workspaces).map((w) => w.workspace), [state.workspaces]);

  const activeRun: OptimizationRun | null = useMemo(() => {
    if (activeRunId) {
      const found = current.runs.find((r) => r.id === activeRunId);
      if (found) return found;
    }
    return current.runs[0] ?? null;
  }, [current.runs, activeRunId]);

  // Keep comparison state synced with active workspace persisted comparison
  const activeComparison = comparison.length > 0 ? comparison : (current.comparison ?? []);
  const datasetStale = Boolean(
    activeRun && current.workspace.updatedAt && current.workspace.updatedAt > activeRun.createdAt,
  );
  const comparisonStale = Boolean(
    activeComparison.some((c) => c.status === 'success') &&
      current.comparisonDatasetUpdatedAt &&
      current.workspace.updatedAt > current.comparisonDatasetUpdatedAt,
  );

  const mutateCurrent = useCallback((updater: (prev: LocalWorkspaceData) => LocalWorkspaceData) => {
    setState((prev) => {
      const wsId = prev.activeWorkspaceId;
      const target = prev.workspaces[wsId];
      if (!target) return prev;
      return {
        ...prev,
        workspaces: {
          ...prev.workspaces,
          [wsId]: updater(target),
        },
      };
    });
  }, []);

  const applyProgressEvent = useCallback((evt: LiveProgressEvent) => {
    setLiveProgress(evt);
    if (evt.analysis) setLiveAnalysis(evt.analysis);
    if (evt.evaluations && evt.evaluations.length > 0) setLiveEvaluations(evt.evaluations);
    if (evt.switchEvent) {
      setLiveSwitchEvents((prev) =>
        prev.some((s) => s.step === evt.switchEvent!.step) ? prev : [...prev, evt.switchEvent!],
      );
    }
    if (evt.stage && evt.stageStatus) {
      setLiveStages((prev) => {
        const base = prev.length > 0 ? prev : initialPipelineStages();
        return base.map((st) =>
          st.id === evt.stage
            ? {
                ...st,
                status: evt.stageStatus!,
                detail: evt.message,
                elapsedMs: evt.elapsedMs,
              }
            : st,
        );
      });
    }
  }, []);

  const handleUpdateFuelConfig = useCallback((updated: FuelPriceConfig) => {
    setState((prev) => ({
      ...prev,
      fuelConfig: updated,
    }));
    showToast('Fuel price configuration updated.');
  }, [showToast]);

  const handleFetchLiveFuelPrices = useCallback(async (): Promise<{ ok: boolean; message: string }> => {
    try {
      const data = await fetchJsonWithRetry<FuelPriceApiResponse>('/api/fuel-prices', {
        timeoutMs: 9000,
        retries: 0,
      });
      if (data.status === 'live') {
        setState((prev) => ({
          ...prev,
          fuelConfig: {
            prices: data.prices,
            source: 'live',
            sourceName: data.sourceName,
            location: data.location,
            lastUpdated: data.lastUpdated,
            note: data.message,
          },
        }));
        showToast('Live INR fuel prices updated.');
        return { ok: true, message: data.message };
      }
      return { ok: false, message: data.message };
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to fetch live fuel prices.';
      return { ok: false, message: msg };
    }
  }, [showToast]);

  // CRUD handlers
  const handleAddDepot = (depot: Depot) => {
    mutateCurrent((prev) => ({
      ...prev,
      depots: [...prev.depots, depot],
      workspace: { ...prev.workspace, updatedAt: new Date().toISOString() },
    }));
    showToast(`Added depot ${depot.code}.`);
  };

  const handleUpdateDepot = (depot: Depot) => {
    mutateCurrent((prev) => ({
      ...prev,
      depots: prev.depots.map((d) => (d.id === depot.id ? depot : d)),
      workspace: { ...prev.workspace, updatedAt: new Date().toISOString() },
    }));
    showToast(`Updated depot ${depot.code}.`);
  };

  const handleDeleteDepot = (id: string) => {
    mutateCurrent((prev) => {
      const target = prev.depots.find((d) => d.id === id);
      return {
        ...prev,
        depots: prev.depots.filter((d) => d.id !== id),
        vehicles: target ? prev.vehicles.filter((v) => v.depotCode !== target.code) : prev.vehicles,
        customers: target
          ? prev.customers.map((c) => ({ ...c, eligibleDepots: c.eligibleDepots.filter((dc) => dc !== target.code) }))
          : prev.customers,
        workspace: { ...prev.workspace, updatedAt: new Date().toISOString() },
      };
    });
    showToast('Depot removed.');
  };

  const handleBulkAddDepots = (items: Depot[]) => {
    mutateCurrent((prev) => ({
      ...prev,
      depots: [...prev.depots, ...items],
      workspace: { ...prev.workspace, updatedAt: new Date().toISOString() },
    }));
    showToast(`Imported ${items.length} validated depot(s).`);
  };

  const handleBulkAddVehicles = (items: Vehicle[]) => {
    mutateCurrent((prev) => ({
      ...prev,
      vehicles: [...prev.vehicles, ...items],
      workspace: { ...prev.workspace, updatedAt: new Date().toISOString() },
    }));
    showToast(`Imported ${items.length} validated vehicle(s).`);
  };

  const handleBulkAddCustomers = (items: Customer[]) => {
    mutateCurrent((prev) => ({
      ...prev,
      customers: [...prev.customers, ...items],
      workspace: { ...prev.workspace, updatedAt: new Date().toISOString() },
    }));
    showToast(`Imported ${items.length} validated customer(s).`);
  };

  const handleLoadSampleData = () => {
    const ws = createEmptyWorkspace('SAMPLE DATA — DEMO (Planar)', 'planar');
    ws.description = 'Optional sample benchmark dataset from ROUTIX/datasets/DEMO.json (kept separate from real user datasets).';
    ws.sourceLabel = 'SAMPLE DATA';
    const depots: Depot[] = demoDatasetJson.depots.map((d, idx) => ({
      id: `sample-dep-${d.id}-${idx}`,
      code: d.id,
      name: `Sample Depot ${d.id}`,
      x: d.x,
      y: d.y,
      vehicles: d.vehicles,
      capacity: d.capacity,
      address: `Planar grid (${d.x}, ${d.y})`,
      active: true,
    }));
    const customers: Customer[] = demoDatasetJson.customers.map((c, idx) => ({
      id: `sample-cust-${c.id}-${idx}`,
      code: c.id,
      name: `Sample Stop ${c.id}`,
      x: c.x,
      y: c.y,
      demand: c.demand,
      eligibleDepots: [],
      address: `Planar grid (${c.x}, ${c.y})`,
      priority: 'standard',
    }));
    setState((prev) => ({
      ...prev,
      activeWorkspaceId: ws.id,
      workspaces: {
        ...prev.workspaces,
        [ws.id]: { workspace: ws, depots, vehicles: [], customers, runs: [], comparison: [] },
      },
    }));
    setActiveRunId(null);
    setComparison([]);
    setLiveStages([]);
    setLiveProgress(null);
    setOptError('');
    showToast('Loaded SAMPLE DATA into a separate workspace.');
  };

  const handleAddVehicle = (vehicle: Vehicle) => {
    mutateCurrent((prev) => ({
      ...prev,
      vehicles: [...prev.vehicles, vehicle],
      workspace: { ...prev.workspace, updatedAt: new Date().toISOString() },
    }));
    showToast(`Added vehicle ${vehicle.code}.`);
  };

  const handleUpdateVehicle = (vehicle: Vehicle) => {
    mutateCurrent((prev) => ({
      ...prev,
      vehicles: prev.vehicles.map((v) => (v.id === vehicle.id ? vehicle : v)),
      workspace: { ...prev.workspace, updatedAt: new Date().toISOString() },
    }));
    showToast(`Updated vehicle ${vehicle.code}.`);
  };

  const handleDeleteVehicle = (id: string) => {
    mutateCurrent((prev) => ({
      ...prev,
      vehicles: prev.vehicles.filter((v) => v.id !== id),
      workspace: { ...prev.workspace, updatedAt: new Date().toISOString() },
    }));
    showToast('Vehicle removed.');
  };

  const handleSyncVehiclesFromDepots = () => {
    mutateCurrent((prev) => ({
      ...prev,
      vehicles: prev.depots.flatMap((d) =>
        Array.from({ length: Math.max(0, Math.floor(d.vehicles)) }, (_, i) => ({
          id: `veh-${d.code.toLowerCase().replace(/[^a-z0-9_-]/g, '-')}-${i + 1}`,
          code: `${d.code}-V${i + 1}`,
          name: `${d.code} Unit ${i + 1}`,
          depotCode: d.code,
          capacity: d.capacity,
          costPerUnit: prev.workspace.costPerUnit,
          fixedCost: prev.workspace.fixedVehicleCost,
          active: d.active,
        })),
      ),
    }));
    showToast('Vehicle slots generated from depot definitions.');
  };

  const handleAddCustomer = (c: Customer) => {
    mutateCurrent((prev) => ({
      ...prev,
      customers: [...prev.customers, c],
      workspace: { ...prev.workspace, updatedAt: new Date().toISOString() },
    }));
    showToast(`Added customer ${c.code}.`);
  };

  const handleUpdateCustomer = (c: Customer) => {
    mutateCurrent((prev) => ({
      ...prev,
      customers: prev.customers.map((x) => (x.id === c.id ? c : x)),
      workspace: { ...prev.workspace, updatedAt: new Date().toISOString() },
    }));
    showToast(`Updated customer ${c.code}.`);
  };

  const handleDeleteCustomer = (id: string) => {
    mutateCurrent((prev) => ({
      ...prev,
      customers: prev.customers.filter((x) => x.id !== id),
      workspace: { ...prev.workspace, updatedAt: new Date().toISOString() },
    }));
    showToast('Customer removed.');
  };

  const handleImportDataset = (parsed: ParsedDataset) => {
    mutateCurrent((prev) => ({
      ...prev,
      workspace: {
        ...prev.workspace,
        coordinateMode: parsed.detectedMode,
        distanceUnit: parsed.detectedMode === 'geo' ? 'km' : 'units',
        sourceLabel: 'Imported Dataset',
        updatedAt: new Date().toISOString(),
      },
      depots: parsed.depots,
      vehicles: parsed.vehicles,
      customers: parsed.customers,
      runs: [],
    }));
    setActiveRunId(null);
    setComparison([]);
    setLiveStages([]);
    setLiveProgress(null);
    showToast(`Imported ${parsed.depots.length} depot(s), ${parsed.vehicles.length} vehicle(s), ${parsed.customers.length} customer(s).`);
  };

  const buildHistoricalMetrics = useCallback(() => {
    return current.runs.slice(0, 60).map((r) => ({
      algorithm: r.algorithm,
      customerCount: r.routes.reduce((a, rt) => a + rt.customers.length, 0) + (r.unassignedCustomers?.length ?? 0),
      depotCount: r.depotAssignments?.length ?? current.depots.filter((d) => d.active).length,
      coordinateMode: r.coordinateMode,
      feasible: r.feasible,
      totalDistance: r.totalDistance,
      runtimeMs: r.runtimeMs,
    }));
  }, [current.runs, current.depots]);

  // Adaptive auto-select streaming optimization (default mode)
  const handleRunAdaptive = async (params?: {
    seconds?: number;
    seed?: number;
    useOsrmMatrix?: boolean;
    fetchRoadGeometry?: boolean;
    label?: string;
  }) => {
    if (optimizing || comparing) return;
    if (current.depots.length === 0 || current.customers.length === 0) {
      setOptError('Import a dataset or add at least one depot and one customer.');
      setActiveNav('optimize');
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    setOptimizing(true);
    setOptError('');
    setLiveStages(initialPipelineStages());
    setLiveProgress(null);
    setLiveAnalysis(null);
    setLiveEvaluations([]);
    setLiveSwitchEvents([]);
    setActiveNav('optimize');

    const isGeo = current.workspace.coordinateMode === 'geo';
    const payload = {
      depots: current.depots,
      vehicles: current.vehicles,
      customers: current.customers,
      coordinateMode: current.workspace.coordinateMode,
      distanceUnit: current.workspace.distanceUnit,
      costPerUnit: current.workspace.costPerUnit,
      fixedVehicleCost: current.workspace.fixedVehicleCost,
      avgSpeedKmh: current.workspace.avgSpeedKmh,
      algorithm: 'hybrid' as AlgorithmId,
      seconds: params?.seconds ?? 3,
      seed: params?.seed ?? current.runs.length,
      fuelPrices: state.fuelConfig,
      historicalRuns: buildHistoricalMetrics(),
      useOsrmMatrix: params?.useOsrmMatrix ?? isGeo,
      fetchRoadGeometry: params?.fetchRoadGeometry ?? isGeo,
      label: params?.label || undefined,
    };

    try {
      const result = await streamOptimization(payload, applyProgressEvent, {
        signal: controller.signal,
        endpoint: '/api/optimize/adaptive/stream',
      });
      const run: OptimizationRun = {
        ...result,
        workspaceId: current.workspace.id,
        synced: false,
      };
      setLiveStages(run.stages);
      if (run.datasetAnalysis) setLiveAnalysis(run.datasetAnalysis);
      if (run.adaptiveReport?.evaluations) setLiveEvaluations(run.adaptiveReport.evaluations);
      if (run.adaptiveReport?.switchEvents) setLiveSwitchEvents(run.adaptiveReport.switchEvents);
      mutateCurrent((prev) => ({ ...prev, runs: [run, ...prev.runs] }));
      setActiveRunId(run.id);

      if (user) {
        try {
          await saveWorkspaceToCloud(user.uid, current);
          await saveRunToCloud(user.uid, current.workspace.id, run);
          mutateCurrent((prev) => ({
            ...prev,
            workspace: { ...prev.workspace, synced: true },
            runs: prev.runs.map((r) => (r.id === run.id ? { ...r, synced: true } : r)),
          }));
          showToast(`Adaptive (${run.algorithm}): ${run.totalDistance.toFixed(2)} ${run.distanceUnit}`);
        } catch (cloudErr) {
          console.error(cloudErr);
          showToast(`Saved locally. Cloud sync failed.`);
        }
      } else {
        showToast(
          run.feasible
            ? `Feasible (${run.algorithm}): ${run.totalDistance.toFixed(2)} ${run.distanceUnit}`
            : `Infeasible: ${run.unassignedCustomers.length} unassigned customer(s).`,
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Adaptive optimization failed.';
      setOptError(msg);
      showToast(msg);
    } finally {
      setOptimizing(false);
      abortRef.current = null;
    }
  };

  // Single-algorithm streaming optimization
  const handleRunOptimize = async (params?: {
    algorithm?: AlgorithmId;
    seconds?: number;
    seed?: number;
    useOsrmMatrix?: boolean;
    fetchRoadGeometry?: boolean;
    label?: string;
  }) => {
    if (optimizing || comparing) return;
    if (current.depots.length === 0 || current.customers.length === 0) {
      setOptError('Import a dataset or add at least one depot and one customer.');
      setActiveNav('optimize');
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    setOptimizing(true);
    setOptError('');
    setLiveStages(initialPipelineStages());
    setLiveProgress(null);
    setLiveAnalysis(null);
    setLiveEvaluations([]);
    setLiveSwitchEvents([]);
    setActiveNav('optimize');

    const isGeo = current.workspace.coordinateMode === 'geo';
    const payload = {
      depots: current.depots,
      vehicles: current.vehicles,
      customers: current.customers,
      coordinateMode: current.workspace.coordinateMode,
      distanceUnit: current.workspace.distanceUnit,
      costPerUnit: current.workspace.costPerUnit,
      fixedVehicleCost: current.workspace.fixedVehicleCost,
      avgSpeedKmh: current.workspace.avgSpeedKmh,
      algorithm: params?.algorithm ?? 'hybrid',
      seconds: params?.seconds ?? 3,
      seed: params?.seed ?? current.runs.length,
      fuelPrices: state.fuelConfig,
      useOsrmMatrix: params?.useOsrmMatrix ?? isGeo,
      fetchRoadGeometry: params?.fetchRoadGeometry ?? isGeo,
      label: params?.label || undefined,
    };

    try {
      const result = await streamOptimization(payload, applyProgressEvent, { signal: controller.signal });
      const run: OptimizationRun = {
        ...result,
        workspaceId: current.workspace.id,
        synced: false,
      };
      setLiveStages(run.stages);
      if (run.datasetAnalysis) setLiveAnalysis(run.datasetAnalysis);
      mutateCurrent((prev) => ({ ...prev, runs: [run, ...prev.runs] }));
      setActiveRunId(run.id);

      if (user) {
        try {
          await saveWorkspaceToCloud(user.uid, current);
          await saveRunToCloud(user.uid, current.workspace.id, run);
          mutateCurrent((prev) => ({
            ...prev,
            workspace: { ...prev.workspace, synced: true },
            runs: prev.runs.map((r) => (r.id === run.id ? { ...r, synced: true } : r)),
          }));
          showToast(`Saved: ${run.totalDistance.toFixed(2)} ${run.distanceUnit}`);
        } catch (cloudErr) {
          console.error(cloudErr);
          showToast(`Saved locally. Cloud sync failed.`);
        }
      } else {
        showToast(
          run.feasible
            ? `Feasible: ${run.totalDistance.toFixed(2)} ${run.distanceUnit} (${run.routeCount} routes)`
            : `Infeasible: ${run.unassignedCustomers.length} unassigned customer(s).`,
        );
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Optimization failed.';
      setOptError(msg);
      showToast(msg);
    } finally {
      setOptimizing(false);
      abortRef.current = null;
    }
  };

  // Run ALL 6 real algorithms independently with error isolation
  const handleCompareAll = async (params: {
    seconds: number;
    seed: number;
    useOsrmMatrix: boolean;
    fetchRoadGeometry: boolean;
  }) => {
    if (optimizing || comparing) return;
    if (current.depots.length === 0 || current.customers.length === 0) {
      setOptError('Please import a real dataset or add at least one depot and one customer.');
      return;
    }

    const controller = new AbortController();
    abortRef.current = controller;
    setComparing(true);
    setOptError('');
    setActiveNav('compare');

    const datasetStamp = current.workspace.updatedAt;
    let liveHealth = health;
    try {
      liveHealth = await fetchJsonWithRetry<ServerHealth>('/api/health', { timeoutMs: 8000, retries: 1 });
      setHealth(liveHealth);
    } catch {
      // Proceed and let each solver endpoint report its real status
    }

    const isInstalled = (id: AlgorithmId) =>
      liveHealth?.algorithms?.length ? liveHealth.algorithms.includes(id) : true;

    // Always account for ALL 6 required algorithms honestly
    const initialEntries: AlgorithmComparisonEntry[] = ALL_ALGORITHMS.map((alg) => {
      if (!isInstalled(alg.id)) {
        return {
          algorithm: alg.id,
          name: alg.name,
          shortName: alg.shortName,
          status: 'error',
          error:
            alg.id === 'ortools' || alg.id === 'pyvrp'
              ? `Official ${alg.shortName} Python package is not installed in this runtime.`
              : 'Engine unavailable in current runtime.',
        };
      }
      return {
        algorithm: alg.id,
        name: alg.name,
        shortName: alg.shortName,
        status: 'pending',
      };
    });
    setComparison(initialEntries);
    let workingEntries = [...initialEntries];

    let bestRun: OptimizationRun | null = null;
    const collectedRuns: OptimizationRun[] = [];
    const runnableCount = ALL_ALGORITHMS.filter((a) => isInstalled(a.id)).length;
    let completedRunnable = 0;

    for (let i = 0; i < ALL_ALGORITHMS.length; i++) {
      if (controller.signal.aborted) break;
      const alg = ALL_ALGORITHMS[i];
      if (!isInstalled(alg.id)) continue;

      setLiveStages(initialPipelineStages());
      workingEntries = workingEntries.map((e) => (e.algorithm === alg.id ? { ...e, status: 'running' } : e));
      setComparison(workingEntries);

      try {
        const result = await streamOptimization(
          {
            depots: current.depots,
            vehicles: current.vehicles,
            customers: current.customers,
            coordinateMode: current.workspace.coordinateMode,
            distanceUnit: current.workspace.distanceUnit,
            costPerUnit: current.workspace.costPerUnit,
            fixedVehicleCost: current.workspace.fixedVehicleCost,
            avgSpeedKmh: current.workspace.avgSpeedKmh,
            algorithm: alg.id,
            seconds: alg.supportsTimeBudget ? Math.max(1, params.seconds) : 1,
            seed: params.seed,
            fuelPrices: state.fuelConfig,
            useOsrmMatrix: params.useOsrmMatrix,
            fetchRoadGeometry: false,
            label: `${alg.shortName} · Compare #${params.seed}`,
          },
          (evt) => {
            applyProgressEvent({
              ...evt,
              percent: Math.round(((completedRunnable + evt.percent / 100) / Math.max(1, runnableCount)) * 100),
            });
          },
          { signal: controller.signal },
        );

        const run: OptimizationRun = {
          ...result,
          workspaceId: current.workspace.id,
          synced: false,
        };
        collectedRuns.push(run);
        if (!bestRun || (run.feasible && (!bestRun.feasible || run.totalDistance < bestRun.totalDistance))) {
          bestRun = run;
        }
        workingEntries = workingEntries.map((e) => (e.algorithm === alg.id ? { ...e, status: 'success', run } : e));
        setComparison(workingEntries);
      } catch (err) {
        const msg = err instanceof Error ? err.message : `${alg.shortName} failed.`;
        workingEntries = workingEntries.map((e) => (e.algorithm === alg.id ? { ...e, status: 'error', error: msg } : e));
        setComparison(workingEntries);
        if (controller.signal.aborted) break;
      }
      completedRunnable++;
    }

    mutateCurrent((prev) => ({
      ...prev,
      runs: collectedRuns.length > 0 ? [...collectedRuns.reverse(), ...prev.runs] : prev.runs,
      comparison: workingEntries,
      comparisonDatasetUpdatedAt: datasetStamp,
    }));

    if (bestRun) {
      setActiveRunId(bestRun.id);
      setLiveStages(bestRun.stages);
      showToast(
        `Comparison complete (${collectedRuns.length}/6 ran). Best: ${bestRun.algorithm.toUpperCase()} (${bestRun.totalDistance.toFixed(2)} ${bestRun.distanceUnit}).`,
      );
    }

    setComparing(false);
    abortRef.current = null;
  };

  const handleCancelExecution = () => {
    abortRef.current?.abort();
    showToast('Cancelling optimization…');
  };

  const handleUpdateRouteGeometry = useCallback(
    (
      runId: string,
      routeIndex: number,
      patch: {
        geometry: [number, number][];
        geometrySource: 'osrm';
        roadDistance: number;
        roadDurationMin: number;
        geometryError?: undefined;
      },
    ) => {
      mutateCurrent((prev) => ({
        ...prev,
        runs: prev.runs.map((run) => {
          if (run.id !== runId) return run;
          const patchedRoutes = run.routes.map((rt) =>
            rt.routeIndex !== routeIndex ? rt : { ...rt, ...patch },
          );
          return applyCostEngineToRun(
            { ...run, routes: patchedRoutes },
            prev.vehicles,
            state.fuelConfig,
            prev.workspace.costPerUnit,
            prev.workspace.fixedVehicleCost,
          );
        }),
      }));
      showToast(`Updated OSRM road route & cost for Route #${routeIndex}.`);
    },
    [mutateCurrent, showToast, state.fuelConfig],
  );

  const handleDeleteRun = async (runId: string) => {
    const target = current.runs.find((r) => r.id === runId);
    mutateCurrent((prev) => ({ ...prev, runs: prev.runs.filter((r) => r.id !== runId) }));
    if (activeRunId === runId) setActiveRunId(null);
    if (user && target?.synced) {
      try {
        await deleteRunFromCloud(current.workspace.id, runId);
      } catch (err) {
        console.error(err);
      }
    }
    showToast('Run deleted.');
  };

  const handleSwitchWorkspace = (id: string) => {
    setState((prev) => (prev.workspaces[id] ? { ...prev, activeWorkspaceId: id } : prev));
    setActiveRunId(null);
    setComparison([]);
    setLiveStages([]);
    setLiveProgress(null);
    setOptError('');
    showToast('Switched workspace.');
  };

  const handleUpdateWorkspace = (updated: Workspace) => {
    mutateCurrent((prev) => ({ ...prev, workspace: updated }));
    showToast('Workspace updated.');
  };

  const handleCreateWorkspace = (name: string, mode: CoordinateMode, unit: DistanceUnit) => {
    const ws = createEmptyWorkspace(name, mode);
    ws.distanceUnit = unit;
    setState((prev) => ({
      ...prev,
      activeWorkspaceId: ws.id,
      workspaces: {
        ...prev.workspaces,
        [ws.id]: { workspace: ws, depots: [], vehicles: [], customers: [], runs: [] },
      },
    }));
    setActiveRunId(null);
    setComparison([]);
    setActiveNav('inputs');
    showToast(`Created workspace "${name}".`);
  };

  const handleDeleteWorkspace = (id: string) => {
    setState((prev) => {
      const keys = Object.keys(prev.workspaces);
      if (keys.length <= 1) return prev;
      const next = { ...prev.workspaces };
      delete next[id];
      return {
        ...prev,
        activeWorkspaceId: prev.activeWorkspaceId === id ? Object.keys(next)[0] : prev.activeWorkspaceId,
        workspaces: next,
      };
    });
    setActiveRunId(null);
    showToast('Workspace removed.');
  };

  const handleSignIn = async () => {
    try {
      await signInWithGoogle();
      showToast('Signed in with Google.');
    } catch (err) {
      showToast(err instanceof Error ? err.message : 'Sign-in cancelled or failed.');
    }
  };

  const handleSignOut = async () => {
    await signOutUser();
    showToast('Signed out.');
  };

  const handlePushToCloud = async () => {
    if (!user) return;
    setSyncing(true);
    try {
      await saveWorkspaceToCloud(user.uid, current);
      for (const run of current.runs.filter((r) => !r.synced).slice(0, 10)) {
        await saveRunToCloud(user.uid, current.workspace.id, run);
      }
      mutateCurrent((prev) => ({
        ...prev,
        workspace: { ...prev.workspace, synced: true },
        runs: prev.runs.map((r) => ({ ...r, synced: true })),
      }));
      showToast('Workspace synced to Cloud Firestore.');
    } catch (err) {
      console.error(err);
      showToast('Failed to sync workspace to Firestore.');
    } finally {
      setSyncing(false);
    }
  };

  const currentNavLabel = ALL_NAV.find((n) => n.id === activeNav)?.label ?? 'Overview';

  return (
    <div className="flex min-h-screen w-full bg-[#070707] text-[#f5f5f5]">
      <aside className="hidden w-60 shrink-0 flex-col border-r border-neutral-800 bg-[#0a0a0a] lg:flex">
        <div className="flex h-14 items-center border-b border-neutral-800 px-5">
          <button
            onClick={() => setActiveNav('overview')}
            className="text-left text-base font-semibold tracking-[0.22em] text-white whitespace-nowrap"
          >
            ROUTIX
          </button>
        </div>

        <div className="border-b border-neutral-800 px-4 py-3">
          <label className="block">
            <span className="mb-1 block text-[11px] text-neutral-500">Workspace</span>
            <select
              value={current.workspace.id}
              onChange={(e) => handleSwitchWorkspace(e.target.value)}
              className="w-full truncate border border-neutral-800 bg-[#111111] px-2.5 py-1.5 text-xs text-neutral-200 focus:border-neutral-500 focus:outline-none"
            >
              {allWorkspaces.map((ws) => (
                <option key={ws.id} value={ws.id}>
                  {ws.name}
                </option>
              ))}
            </select>
          </label>
        </div>

        <nav className="flex-1 p-3">
          <div className="space-y-0.5">
            {PRIMARY_NAV.map((item, idx) => {
              const Icon = item.icon;
              const active = activeNav === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => setActiveNav(item.id)}
                  className={`flex w-full items-center gap-3 px-3 py-2.5 text-left text-xs font-medium transition whitespace-nowrap ${
                    active ? 'bg-white text-black' : 'text-neutral-400 hover:bg-neutral-900 hover:text-white'
                  }`}
                >
                  <Icon className="h-4 w-4 shrink-0" />
                  <span className="flex-1 truncate">{item.label}</span>
                  <span className={`font-mono text-[10px] ${active ? 'text-neutral-600' : 'text-neutral-600'}`}>
                    {idx + 1}
                  </span>
                </button>
              );
            })}
          </div>
          <div className="mt-4 border-t border-neutral-800/80 pt-3 space-y-0.5">
            {UTILITY_NAV.map((item) => {
              const Icon = item.icon;
              const active = activeNav === item.id;
              return (
                <button
                  key={item.id}
                  onClick={() => setActiveNav(item.id)}
                  className={`flex w-full items-center gap-3 px-3 py-2 text-left text-xs font-medium transition whitespace-nowrap ${
                    active ? 'bg-white text-black' : 'text-neutral-500 hover:bg-neutral-900 hover:text-neutral-200'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5 shrink-0" />
                  <span>{item.label}</span>
                </button>
              );
            })}
          </div>
        </nav>

        <div className="border-t border-neutral-800 p-4 text-[11px] text-neutral-500">
          <div className="flex items-center justify-between">
            <span>{current.depots.filter((d) => d.active).length} depots</span>
            <span>{current.customers.length} stops</span>
          </div>
          <div className="mt-1 font-mono text-neutral-400">
            {current.workspace.coordinateMode === 'geo' ? 'Geo · MapLibre + OSRM' : 'Planar · Euclidean'}
          </div>
        </div>
      </aside>

      {mobileMenuOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div className="fixed inset-0 bg-black/70" onClick={() => setMobileMenuOpen(false)} />
          <aside className="relative z-10 flex w-64 flex-col border-r border-neutral-800 bg-[#0a0a0a]">
            <div className="flex h-14 items-center justify-between border-b border-neutral-800 px-5">
              <span className="text-base font-semibold tracking-[0.22em] text-white">ROUTIX</span>
              <button onClick={() => setMobileMenuOpen(false)} aria-label="Close navigation" className="text-neutral-400 hover:text-white">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="border-b border-neutral-800 px-4 py-3">
              <select
                value={current.workspace.id}
                onChange={(e) => {
                  handleSwitchWorkspace(e.target.value);
                  setMobileMenuOpen(false);
                }}
                className="w-full border border-neutral-800 bg-[#111111] px-2.5 py-1.5 text-xs text-neutral-200"
              >
                {allWorkspaces.map((ws) => (
                  <option key={ws.id} value={ws.id}>{ws.name}</option>
                ))}
              </select>
            </div>
            <nav className="flex-1 p-3">
              <div className="space-y-0.5">
                {PRIMARY_NAV.map((item, idx) => {
                  const Icon = item.icon;
                  const active = activeNav === item.id;
                  return (
                    <button
                      key={item.id}
                      onClick={() => {
                        setActiveNav(item.id);
                        setMobileMenuOpen(false);
                      }}
                      className={`flex w-full items-center gap-3 px-3 py-2.5 text-left text-xs font-medium transition ${
                        active ? 'bg-white text-black' : 'text-neutral-400 hover:bg-neutral-900 hover:text-white'
                      }`}
                    >
                      <Icon className="h-4 w-4 shrink-0" />
                      <span className="flex-1">{item.label}</span>
                      <span className="font-mono text-[10px] text-neutral-600">{idx + 1}</span>
                    </button>
                  );
                })}
              </div>
              <div className="mt-4 border-t border-neutral-800/80 pt-3 space-y-0.5">
                {UTILITY_NAV.map((item) => {
                  const Icon = item.icon;
                  const active = activeNav === item.id;
                  return (
                    <button
                      key={item.id}
                      onClick={() => {
                        setActiveNav(item.id);
                        setMobileMenuOpen(false);
                      }}
                      className={`flex w-full items-center gap-3 px-3 py-2 text-left text-xs font-medium transition ${
                        active ? 'bg-white text-black' : 'text-neutral-500 hover:bg-neutral-900 hover:text-neutral-200'
                      }`}
                    >
                      <Icon className="h-3.5 w-3.5 shrink-0" />
                      <span>{item.label}</span>
                    </button>
                  );
                })}
              </div>
            </nav>
          </aside>
        </div>
      )}

      <div className="flex min-w-0 flex-1 flex-col">
        <header className="sticky top-0 z-30 flex h-14 items-center justify-between gap-4 border-b border-neutral-800 bg-[#070707]/95 px-4 backdrop-blur sm:px-6">
          <div className="flex min-w-0 items-center gap-3">
            <button onClick={() => setMobileMenuOpen(true)} aria-label="Open menu" className="p-1.5 text-neutral-300 hover:text-white lg:hidden">
              <Menu className="h-5 w-5" />
            </button>
            <div className="flex min-w-0 items-center gap-2 text-xs text-neutral-400">
              <span className="hidden truncate sm:inline">{current.workspace.name}</span>
              <span className="hidden text-neutral-600 sm:inline">/</span>
              <span className="truncate font-semibold text-white">{currentNavLabel}</span>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {user ? (
              <button
                onClick={handlePushToCloud}
                disabled={syncing}
                className="flex items-center gap-1.5 border border-neutral-700 px-3 py-1.5 text-xs font-medium text-neutral-200 hover:bg-neutral-900 disabled:opacity-40 whitespace-nowrap"
              >
                <Cloud className="h-3.5 w-3.5" />
                {syncing ? 'Syncing…' : 'Sync Cloud'}
              </button>
            ) : (
              <button
                onClick={handleSignIn}
                className="flex items-center gap-1.5 border border-neutral-700 px-3 py-1.5 text-xs font-medium text-neutral-200 hover:bg-neutral-900 whitespace-nowrap"
              >
                <LogIn className="h-3.5 w-3.5" />
                <span className="hidden sm:inline">Sign In</span>
              </button>
            )}
            <button
              onClick={() => void handleRunAdaptive()}
              disabled={optimizing || comparing || current.depots.length === 0 || current.customers.length === 0}
              className="flex items-center gap-1.5 bg-white px-3.5 py-1.5 text-xs font-semibold text-black hover:bg-neutral-200 disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap"
            >
              <Play className="h-3 w-3 fill-current" />
              {optimizing || comparing ? 'Running…' : 'Auto-Optimize'}
            </button>
          </div>
        </header>

        <main className="mx-auto w-full max-w-[1440px] flex-1 px-4 py-6 sm:px-6 lg:px-8">
          {activeNav === 'overview' && (
            <OverviewView
              workspace={current.workspace}
              depots={current.depots}
              vehicles={current.vehicles}
              customers={current.customers}
              runs={current.runs}
              latestRun={activeRun}
              datasetStale={datasetStale}
              onNavigate={setActiveNav}
              onQuickOptimize={() => void handleRunAdaptive()}
              optimizing={optimizing || comparing}
              mapConfig={health?.mapConfig}
            />
          )}

          {activeNav === 'inputs' && (
            <InputsView
              workspace={current.workspace}
              depots={current.depots}
              vehicles={current.vehicles}
              customers={current.customers}
              onAddDepot={handleAddDepot}
              onUpdateDepot={handleUpdateDepot}
              onDeleteDepot={handleDeleteDepot}
              onBulkAddDepots={handleBulkAddDepots}
              onAddVehicle={handleAddVehicle}
              onUpdateVehicle={handleUpdateVehicle}
              onDeleteVehicle={handleDeleteVehicle}
              onBulkAddVehicles={handleBulkAddVehicles}
              onSyncVehiclesFromDepots={handleSyncVehiclesFromDepots}
              onAddCustomer={handleAddCustomer}
              onUpdateCustomer={handleUpdateCustomer}
              onDeleteCustomer={handleDeleteCustomer}
              onBulkAddCustomers={handleBulkAddCustomers}
              onImportDataset={handleImportDataset}
              onLoadSampleData={handleLoadSampleData}
            />
          )}

          {activeNav === 'optimize' && (
            <OptimizeView
              workspace={current.workspace}
              depots={current.depots}
              vehicles={current.vehicles}
              customers={current.customers}
              activeRun={activeRun}
              optimizing={optimizing}
              comparing={comparing}
              liveProgress={liveProgress}
              liveStages={liveStages}
              liveAnalysis={liveAnalysis}
              liveEvaluations={liveEvaluations}
              liveSwitchEvents={liveSwitchEvents}
              comparison={activeComparison}
              error={optError}
              health={health}
              mapConfig={health?.mapConfig}
              onRunAdaptive={(params) => void handleRunAdaptive(params)}
              onRunOptimize={(params) => void handleRunOptimize(params)}
              onCompareAll={(params) => void handleCompareAll(params)}
              onCancel={handleCancelExecution}
              onInspectRun={(run) => {
                setActiveRunId(run.id);
                setLiveStages(run.stages);
                setLiveAnalysis(run.datasetAnalysis ?? run.adaptiveReport?.analysis ?? null);
                setLiveEvaluations(run.adaptiveReport?.evaluations ?? []);
                setLiveSwitchEvents(run.adaptiveReport?.switchEvents ?? []);
              }}
              onRouteGeometryUpdated={handleUpdateRouteGeometry}
            />
          )}

          {activeNav === 'compare' && (
            <CompareView
              workspace={current.workspace}
              depots={current.depots}
              customers={current.customers}
              comparison={activeComparison}
              comparisonStale={comparisonStale}
              comparing={comparing}
              health={health}
              onCompareAll={(params) => void handleCompareAll(params)}
              onCancel={handleCancelExecution}
              onInspectRun={(run) => {
                setActiveRunId(run.id);
                setLiveStages(run.stages);
                setLiveAnalysis(run.datasetAnalysis ?? run.adaptiveReport?.analysis ?? null);
                setLiveEvaluations(run.adaptiveReport?.evaluations ?? []);
                setLiveSwitchEvents(run.adaptiveReport?.switchEvents ?? []);
              }}
              onNavigate={setActiveNav}
            />
          )}

          {activeNav === 'results' && (
            <ResultsView
              depots={current.depots}
              customers={current.customers}
              latestRun={activeRun}
              comparison={activeComparison}
              comparisonStale={comparisonStale}
              onNavigate={setActiveNav}
              onInspectRun={(run) => {
                setActiveRunId(run.id);
                setLiveStages(run.stages);
                setLiveAnalysis(run.datasetAnalysis ?? run.adaptiveReport?.analysis ?? null);
                setLiveEvaluations(run.adaptiveReport?.evaluations ?? []);
                setLiveSwitchEvents(run.adaptiveReport?.switchEvents ?? []);
              }}
            />
          )}

          {activeNav === 'history' && (
            <HistoryView
              runs={current.runs}
              activeRunId={activeRun?.id ?? null}
              onInspectRun={(run) => {
                setActiveRunId(run.id);
                setLiveStages(run.stages ?? []);
                setLiveAnalysis(run.datasetAnalysis ?? run.adaptiveReport?.analysis ?? null);
                setLiveEvaluations(run.adaptiveReport?.evaluations ?? []);
                setLiveSwitchEvents(run.adaptiveReport?.switchEvents ?? []);
                setActiveNav('optimize');
              }}
              onDeleteRun={(id) => void handleDeleteRun(id)}
            />
          )}

          {activeNav === 'settings' && (
            <SettingsView
              workspace={current.workspace}
              workspaces={allWorkspaces}
              fuelConfig={state.fuelConfig}
              user={user}
              syncing={syncing}
              health={health}
              onUpdateWorkspace={handleUpdateWorkspace}
              onUpdateFuelConfig={handleUpdateFuelConfig}
              onFetchLiveFuelPrices={handleFetchLiveFuelPrices}
              onSwitchWorkspace={handleSwitchWorkspace}
              onCreateWorkspace={handleCreateWorkspace}
              onDeleteWorkspace={handleDeleteWorkspace}
              onSignIn={() => void handleSignIn()}
              onSignOut={() => void handleSignOut()}
              onPushToCloud={() => void handlePushToCloud()}
            />
          )}
        </main>

        <footer className="border-t border-neutral-800/80 px-6 py-3 text-[11px] text-neutral-500">
          <div className="mx-auto flex max-w-[1440px] flex-wrap items-center justify-between gap-2">
            <span>ROUTIX — Multi-Depot Vehicle Routing Platform</span>
            <span>OpenFreeMap · MapLibre GL · OpenStreetMap · OSRM · Nominatim</span>
          </div>
        </footer>
      </div>

      {toast && (
        <div className="fixed bottom-5 right-5 z-50 border border-neutral-700 bg-[#141414] px-4 py-2.5 text-xs text-white shadow-xl">
          {toast}
        </div>
      )}
    </div>
  );
}
