import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Database,
  Play,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  getAlgorithmShortName,
  type Customer,
  type Depot,
  type MapProviderConfig,
  type NavSection,
  type OptimizationRun,
  type Vehicle,
  type Workspace,
} from '../../types/routix.ts';
import { RouteCanvas } from '../RouteCanvas.tsx';

interface OverviewViewProps {
  workspace: Workspace;
  depots: Depot[];
  vehicles: Vehicle[];
  customers: Customer[];
  runs: OptimizationRun[];
  latestRun: OptimizationRun | null;
  datasetStale: boolean;
  onNavigate: (section: NavSection) => void;
  onQuickOptimize: () => void;
  optimizing: boolean;
  mapConfig?: MapProviderConfig;
}

export function OverviewView({
  workspace,
  depots,
  vehicles,
  customers,
  runs,
  latestRun,
  datasetStale,
  onNavigate,
  onQuickOptimize,
  optimizing,
  mapConfig,
}: OverviewViewProps) {
  const activeDepots = depots.filter((d) => d.active);
  const activeVehicles = vehicles.filter((v) => v.active);
  const totalVehicleCount =
    activeVehicles.length > 0
      ? activeVehicles.length
      : activeDepots.reduce((a, d) => a + d.vehicles, 0);
  const totalDemand = customers.reduce((s, c) => s + c.demand, 0);

  const totalCapacity = activeDepots.reduce((sum, dep) => {
    const custom = activeVehicles.filter((v) => v.depotCode === dep.code);
    if (custom.length > 0) return sum + custom.reduce((a, v) => a + v.capacity, 0);
    return sum + dep.vehicles * dep.capacity;
  }, 0);

  const demandRatioPct = totalCapacity > 0 ? (totalDemand / totalCapacity) * 100 : 0;

  const depotChartData = activeDepots.map((d) => {
    const custom = activeVehicles.filter((v) => v.depotCode === d.code);
    const capacity =
      custom.length > 0
        ? custom.reduce((a, v) => a + v.capacity, 0)
        : d.vehicles * d.capacity;
    const assigned = latestRun
      ? latestRun.routes
          .filter((r) => r.depotCode === d.code)
          .reduce((a, r) => a + r.load, 0)
      : 0;
    return {
      name: d.code,
      capacity: Number(capacity.toFixed(1)),
      assigned: Number(assigned.toFixed(1)),
    };
  });

  const feasibleRuns = runs.filter((r) => r.feasible);
  const bestRun =
    feasibleRuns.length > 0
      ? [...feasibleRuns].sort((a, b) => a.totalDistance - b.totalDistance)[0]
      : null;

  const deliveriesAssigned = latestRun
    ? latestRun.routes.reduce((sum, r) => sum + r.customers.length, 0)
    : 0;
  const isEmpty = depots.length === 0 && customers.length === 0;

  const statusLabel = !latestRun
    ? 'Idle'
    : datasetStale
      ? 'Stale'
      : latestRun.feasible
        ? 'Feasible'
        : 'Infeasible';

  const statusTone = !latestRun
    ? 'text-zinc-400'
    : datasetStale
      ? 'text-amber-300'
      : latestRun.feasible
        ? 'text-emerald-400'
        : 'text-red-400';

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <h1 className="text-xl font-semibold tracking-tight text-zinc-50">
          {workspace.name}
        </h1>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <button
            onClick={() => onNavigate('inputs')}
            className="flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900/60 px-3.5 py-2 text-xs font-medium text-zinc-200 transition hover:border-zinc-700 hover:bg-zinc-800/70 whitespace-nowrap"
          >
            <Database className="h-3.5 w-3.5" />
            Manage Data
          </button>
          <button
            onClick={onQuickOptimize}
            disabled={optimizing || activeDepots.length === 0 || customers.length === 0}
            className="flex items-center gap-1.5 rounded-lg bg-zinc-100 px-4 py-2 text-xs font-semibold text-zinc-950 transition hover:bg-white disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap"
          >
            <Play className="h-3 w-3 fill-current" />
            {optimizing ? 'Running…' : 'Optimize'}
          </button>
        </div>
      </div>

      {isEmpty && (
        <div className="flex flex-col items-start justify-between gap-4 rounded-xl border border-zinc-800/80 bg-[#101013] p-6 sm:flex-row sm:items-center">
          <div>
            <h2 className="text-sm font-medium text-zinc-100">No dataset loaded</h2>
            <p className="mt-1 text-xs text-zinc-500">
              Add depots, vehicles, and stops or import a CSV, Excel, or JSON file.
            </p>
          </div>
          <button
            onClick={() => onNavigate('inputs')}
            className="flex shrink-0 items-center gap-1.5 rounded-lg bg-zinc-100 px-4 py-2 text-xs font-semibold text-zinc-950 transition hover:bg-white whitespace-nowrap"
          >
            Add Data
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {/* Flat 5-stat strip */}
      <div className="grid grid-cols-2 divide-y divide-zinc-800/70 overflow-hidden rounded-xl border border-zinc-800/80 bg-[#101013] sm:grid-cols-3 lg:grid-cols-5 lg:divide-x lg:divide-y-0">
        <button
          onClick={() => onNavigate('inputs')}
          className="p-5 text-left transition hover:bg-zinc-800/30"
        >
          <div className="text-xs text-zinc-500">Depots</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold text-zinc-50 tabular">
            {depots.length}
          </div>
          <div className="mt-1 text-[11px] text-zinc-500 tabular">
            {activeDepots.length} active
          </div>
        </button>

        <button
          onClick={() => onNavigate('inputs')}
          className="p-5 text-left transition hover:bg-zinc-800/30"
        >
          <div className="text-xs text-zinc-500">Stops</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold text-zinc-50 tabular">
            {customers.length}
          </div>
          <div className="mt-1 text-[11px] text-zinc-500 tabular">
            {customers.filter((c) => c.priority === 'critical' || c.priority === 'high').length} priority
          </div>
        </button>

        <button
          onClick={() => onNavigate('inputs')}
          className="p-5 text-left transition hover:bg-zinc-800/30"
        >
          <div className="text-xs text-zinc-500">Vehicles</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold text-zinc-50 tabular">
            {totalVehicleCount}
          </div>
          <div className="mt-1 text-[11px] text-zinc-500 tabular">
            {totalCapacity.toLocaleString('en-IN')} cap
          </div>
        </button>

        <button
          onClick={() => onNavigate('optimize')}
          className="p-5 text-left transition hover:bg-zinc-800/30"
        >
          <div className="text-xs text-zinc-500">Demand</div>
          <div className="mt-1.5 font-mono text-2xl font-semibold text-zinc-50 tabular">
            {totalDemand.toLocaleString('en-IN')}
          </div>
          <div className="mt-1 text-[11px] text-zinc-500 tabular">
            {latestRun ? `${deliveriesAssigned}/${customers.length} routed` : `${Math.min(999, demandRatioPct).toFixed(0)}% load`}
          </div>
        </button>

        <button
          onClick={() => onNavigate(latestRun ? 'results' : 'optimize')}
          className="col-span-2 p-5 text-left transition hover:bg-zinc-800/30 sm:col-span-1"
        >
          <div className="text-xs text-zinc-500">Status</div>
          <div className={`mt-1.5 flex items-center gap-1.5 text-xl font-semibold ${statusTone}`}>
            {latestRun?.feasible && !datasetStale ? (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            ) : latestRun ? (
              <AlertTriangle className="h-4 w-4 shrink-0" />
            ) : null}
            <span>{statusLabel}</span>
          </div>
          <div className="mt-1 text-[11px] text-zinc-500 tabular">
            {bestRun ? `Best ${bestRun.totalDistance.toFixed(2)} ${bestRun.distanceUnit}` : 'No run yet'}
          </div>
        </button>
      </div>

      {/* Main Split: Map + Capacity */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <div className="xl:col-span-2">
          <div className="mb-2.5 flex items-center justify-between gap-2">
            <h2 className="text-sm font-medium text-zinc-200">Map</h2>
            <button
              onClick={() => onNavigate('optimize')}
              className="flex items-center gap-1 text-xs text-zinc-400 transition hover:text-zinc-100 whitespace-nowrap"
            >
              Open Optimize
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
          <RouteCanvas
            mode={workspace.coordinateMode}
            depots={depots}
            customers={customers}
            vehicles={vehicles}
            routes={latestRun ? latestRun.routes : []}
            selectedRouteIndex={null}
            onSelectRoute={() => onNavigate('optimize')}
            unassignedCodes={
              latestRun ? latestRun.unassignedCustomers.map((u) => u.code) : []
            }
            distanceUnit={latestRun?.distanceUnit ?? workspace.distanceUnit}
            mapConfig={mapConfig}
            heightClass="h-[430px]"
          />
        </div>

        <div className="flex flex-col rounded-xl border border-zinc-800/80 bg-[#101013] p-5">
          <div className="flex items-center justify-between">
            <h2 className="text-sm font-medium text-zinc-200">Capacity vs. Load</h2>
            <span className="font-mono text-[11px] text-zinc-500">
              {latestRun ? getAlgorithmShortName(latestRun.algorithm) : '—'}
            </span>
          </div>
          <div className="mt-4 h-[230px] w-full">
            {depotChartData.length === 0 ? (
              <div className="flex h-full items-center justify-center text-xs text-zinc-600">
                No depot data
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={depotChartData}
                  margin={{ top: 8, right: 8, left: -18, bottom: 0 }}
                >
                  <CartesianGrid stroke="rgba(255,255,255,0.06)" strokeDasharray="3 3" vertical={false} />
                  <XAxis
                    dataKey="name"
                    tick={{ fill: '#a1a1aa', fontSize: 11 }}
                    axisLine={{ stroke: 'rgba(255,255,255,0.08)' }}
                    tickLine={false}
                  />
                  <YAxis
                    tick={{ fill: '#71717a', fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    contentStyle={{
                      background: '#141418',
                      border: '1px solid rgba(255,255,255,0.12)',
                      borderRadius: '8px',
                      fontSize: '12px',
                      color: '#f4f4f5',
                    }}
                  />
                  <Bar dataKey="capacity" name="Capacity" fill="#3f3f46" radius={[4, 4, 0, 0]} />
                  <Bar dataKey="assigned" name="Load" fill="#f4f4f5" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>

          <div className="mt-auto space-y-4 border-t border-zinc-800/70 pt-4 text-xs">
            <div className="grid grid-cols-2 gap-3 text-[11px]">
              <div>
                <div className="text-zinc-500">Routes</div>
                <div className="mt-0.5 font-mono text-sm font-semibold text-zinc-100 tabular">
                  {latestRun ? latestRun.routeCount : '—'}
                </div>
              </div>
              <div>
                <div className="text-zinc-500">Utilisation</div>
                <div className="mt-0.5 font-mono text-sm font-semibold text-zinc-100 tabular">
                  {latestRun ? `${latestRun.vehicleUtilizationPct.toFixed(1)}%` : '—'}
                </div>
              </div>
              <div>
                <div className="text-zinc-500">Unassigned</div>
                <div
                  className={`mt-0.5 font-mono text-sm font-semibold tabular ${
                    latestRun && latestRun.unassignedCustomers.length > 0
                      ? 'text-red-400'
                      : 'text-zinc-100'
                  }`}
                >
                  {latestRun ? latestRun.unassignedCustomers.length : '—'}
                </div>
              </div>
              <div>
                <div className="text-zinc-500">Avg. Demand</div>
                <div className="mt-0.5 font-mono text-sm font-semibold text-zinc-100 tabular">
                  {customers.length > 0
                    ? (totalDemand / customers.length).toFixed(1)
                    : '—'}
                </div>
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between text-[11px]">
                <span className="text-zinc-500">Fleet load ratio</span>
                <span
                  className={`font-mono font-medium tabular ${
                    totalDemand > totalCapacity ? 'text-red-400' : 'text-zinc-200'
                  }`}
                >
                  {demandRatioPct.toFixed(1)}%
                </span>
              </div>
              <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-zinc-800">
                <div
                  className={`h-full rounded-full transition-all duration-300 ${
                    totalDemand > totalCapacity ? 'bg-red-500' : 'bg-zinc-100'
                  }`}
                  style={{ width: `${Math.min(100, demandRatioPct)}%` }}
                />
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
