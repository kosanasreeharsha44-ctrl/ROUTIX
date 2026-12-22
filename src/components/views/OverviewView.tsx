import {
  AlertTriangle,
  ArrowRight,
  CheckCircle2,
  Database,
  MapPin,
  Package,
  Play,
  Route,
  Truck,
  Users,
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
    ? 'Not Run'
    : datasetStale
      ? 'Needs Re-Run'
      : latestRun.feasible
        ? 'Feasible'
        : 'Infeasible';

  const statusTone = !latestRun
    ? 'text-neutral-400'
    : datasetStale
      ? 'text-amber-300'
      : latestRun.feasible
        ? 'text-white'
        : 'text-red-400';

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 border-b border-neutral-800 pb-5 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-white">
            {workspace.name}
          </h1>
          <p className="mt-1 max-w-2xl text-sm text-neutral-400">
            Operational overview of depots, fleet capacity, delivery locations, and current routing status.
          </p>
        </div>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <button
            onClick={() => onNavigate('inputs')}
            className="flex items-center gap-2 border border-neutral-700 px-3.5 py-2 text-xs font-medium text-neutral-200 transition hover:bg-neutral-900 whitespace-nowrap"
          >
            <Database className="h-3.5 w-3.5" />
            Manage Inputs
          </button>
          <button
            onClick={onQuickOptimize}
            disabled={optimizing || activeDepots.length === 0 || customers.length === 0}
            className="flex items-center gap-2 bg-white px-4 py-2 text-xs font-semibold text-black transition hover:bg-neutral-200 disabled:cursor-not-allowed disabled:opacity-40 whitespace-nowrap"
          >
            <Play className="h-3.5 w-3.5 fill-current" />
            {optimizing ? 'Optimising…' : 'Run Optimisation'}
          </button>
        </div>
      </div>

      {isEmpty && (
        <div className="border border-neutral-800 bg-[#0d0d0d] p-7">
          <h2 className="text-base font-semibold text-white">No operational dataset loaded</h2>
          <p className="mt-1.5 max-w-xl text-sm text-neutral-400">
            Add depots, vehicles, and delivery locations manually or import CSV, Excel, or JSON files on Page 2 (Input Data Management).
          </p>
          <div className="mt-5">
            <button
              onClick={() => onNavigate('inputs')}
              className="flex items-center gap-2 bg-white px-4 py-2.5 text-xs font-semibold text-black transition hover:bg-neutral-200"
            >
              Open Input Data Management
              <ArrowRight className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      )}

      {/* Primary KPI Strip (5 core dashboard metrics) */}
      <div className="grid grid-cols-2 border border-neutral-800 bg-[#0d0d0d] sm:grid-cols-3 lg:grid-cols-5">
        <button
          onClick={() => onNavigate('inputs')}
          className="border-b border-r border-neutral-800 p-5 text-left transition hover:bg-neutral-900/60 lg:border-b-0"
        >
          <div className="flex items-center justify-between text-xs text-neutral-400">
            <span>Total Depots</span>
            <MapPin className="h-3.5 w-3.5 text-neutral-500" />
          </div>
          <div className="mt-2 font-mono text-2xl font-semibold text-white tabular">
            {depots.length}
          </div>
          <div className="mt-1 text-xs text-neutral-500 tabular">
            {activeDepots.length} active
          </div>
        </button>

        <button
          onClick={() => onNavigate('inputs')}
          className="border-b border-r border-neutral-800 p-5 text-left transition hover:bg-neutral-900/60 lg:border-b-0"
        >
          <div className="flex items-center justify-between text-xs text-neutral-400">
            <span>Delivery Locations</span>
            <Users className="h-3.5 w-3.5 text-neutral-500" />
          </div>
          <div className="mt-2 font-mono text-2xl font-semibold text-white tabular">
            {customers.length}
          </div>
          <div className="mt-1 text-xs text-neutral-500 tabular">
            {customers.filter((c) => c.priority === 'critical' || c.priority === 'high').length} priority stops
          </div>
        </button>

        <button
          onClick={() => onNavigate('inputs')}
          className="border-b border-r border-neutral-800 p-5 text-left transition hover:bg-neutral-900/60 lg:border-b-0"
        >
          <div className="flex items-center justify-between text-xs text-neutral-400">
            <span>Total Vehicles</span>
            <Truck className="h-3.5 w-3.5 text-neutral-500" />
          </div>
          <div className="mt-2 font-mono text-2xl font-semibold text-white tabular">
            {totalVehicleCount}
          </div>
          <div className="mt-1 text-xs text-neutral-500 tabular">
            {totalCapacity.toLocaleString('en-IN')} total cap
          </div>
        </button>

        <button
          onClick={() => onNavigate('optimize')}
          className="border-b border-r border-neutral-800 p-5 text-left transition hover:bg-neutral-900/60 sm:border-b-0"
        >
          <div className="flex items-center justify-between text-xs text-neutral-400">
            <span>Total Deliveries</span>
            <Package className="h-3.5 w-3.5 text-neutral-500" />
          </div>
          <div className="mt-2 font-mono text-2xl font-semibold text-white tabular">
            {totalDemand.toLocaleString('en-IN')}
          </div>
          <div className="mt-1 text-xs text-neutral-500 tabular">
            {latestRun ? `${deliveriesAssigned}/${customers.length} routed` : `${Math.min(999, demandRatioPct).toFixed(0)}% of cap`}
          </div>
        </button>

        <button
          onClick={() => onNavigate(latestRun ? 'results' : 'optimize')}
          className="col-span-2 p-5 text-left transition hover:bg-neutral-900/60 sm:col-span-1"
        >
          <div className="flex items-center justify-between text-xs text-neutral-400">
            <span>Optimisation Status</span>
            <Route className="h-3.5 w-3.5 text-neutral-500" />
          </div>
          <div className={`mt-2 flex items-center gap-2 text-xl font-semibold ${statusTone}`}>
            {latestRun?.feasible && !datasetStale ? (
              <CheckCircle2 className="h-4 w-4 shrink-0" />
            ) : latestRun ? (
              <AlertTriangle className="h-4 w-4 shrink-0" />
            ) : null}
            <span>{statusLabel}</span>
          </div>
          <div className="mt-1 text-xs text-neutral-500 tabular">
            {bestRun
              ? `Best: ${bestRun.totalDistance.toFixed(2)} ${bestRun.distanceUnit}`
              : 'No feasible route yet'}
          </div>
        </button>
      </div>

      {/* Main Split: Operational Map + Operational Statistics */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-3">
        <div className="xl:col-span-2">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="text-sm font-semibold text-white">
                Operational Map
              </h2>
              <p className="text-[11px] text-neutral-500">
                Real coordinates for depots (squares) and delivery locations (circles). Click markers for details.
              </p>
            </div>
            <button
              onClick={() => onNavigate('optimize')}
              className="flex items-center gap-1 text-xs text-neutral-400 transition hover:text-white whitespace-nowrap"
            >
              Open Route Optimisation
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
            heightClass="h-[420px]"
          />
        </div>

        <div className="flex flex-col border border-neutral-800 bg-[#0d0d0d] p-5">
          <div className="flex items-center justify-between border-b border-neutral-800 pb-3">
            <h2 className="text-sm font-semibold text-white">Depot Capacity vs. Load</h2>
            <span className="font-mono text-[11px] text-neutral-500">
              {latestRun ? getAlgorithmShortName(latestRun.algorithm) : '—'}
            </span>
          </div>
          <div className="mt-4 h-[230px] w-full">
            {depotChartData.length === 0 ? (
              <div className="flex h-full items-center justify-center text-xs text-neutral-500">
                No depot data available.
              </div>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={depotChartData}
                  margin={{ top: 8, right: 8, left: -16, bottom: 0 }}
                >
                  <CartesianGrid stroke="#1f1f1f" strokeDasharray="3 3" vertical={false} />
                  <XAxis
                    dataKey="name"
                    tick={{ fill: '#a3a3a3', fontSize: 11 }}
                    axisLine={{ stroke: '#2a2a2a' }}
                    tickLine={false}
                  />
                  <YAxis
                    tick={{ fill: '#737373', fontSize: 11 }}
                    axisLine={false}
                    tickLine={false}
                  />
                  <Tooltip
                    contentStyle={{
                      background: '#111111',
                      border: '1px solid #333333',
                      fontSize: '12px',
                      color: '#fff',
                    }}
                  />
                  <Bar dataKey="capacity" name="Capacity" fill="#3a3a3a" />
                  <Bar dataKey="assigned" name="Assigned Load" fill="#ffffff" />
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>

          <div className="mt-auto space-y-3 border-t border-neutral-800 pt-4 text-xs">
            <div className="grid grid-cols-2 gap-3 text-[11px]">
              <div>
                <div className="text-neutral-500">Routes Generated</div>
                <div className="mt-0.5 font-mono text-sm font-semibold text-white tabular">
                  {latestRun ? latestRun.routeCount : '—'}
                </div>
              </div>
              <div>
                <div className="text-neutral-500">Fleet Utilisation</div>
                <div className="mt-0.5 font-mono text-sm font-semibold text-white tabular">
                  {latestRun ? `${latestRun.vehicleUtilizationPct.toFixed(1)}%` : '—'}
                </div>
              </div>
              <div>
                <div className="text-neutral-500">Unassigned Stops</div>
                <div
                  className={`mt-0.5 font-mono text-sm font-semibold tabular ${
                    latestRun && latestRun.unassignedCustomers.length > 0
                      ? 'text-red-400'
                      : 'text-white'
                  }`}
                >
                  {latestRun ? latestRun.unassignedCustomers.length : '—'}
                </div>
              </div>
              <div>
                <div className="text-neutral-500">Avg. Demand / Stop</div>
                <div className="mt-0.5 font-mono text-sm font-semibold text-white tabular">
                  {customers.length > 0
                    ? (totalDemand / customers.length).toFixed(1)
                    : '—'}
                </div>
              </div>
            </div>

            <div>
              <div className="flex items-center justify-between py-1">
                <span className="text-neutral-400">Demand / Fleet Capacity</span>
                <span
                  className={`font-mono font-medium tabular ${
                    totalDemand > totalCapacity ? 'text-red-400' : 'text-white'
                  }`}
                >
                  {demandRatioPct.toFixed(1)}%
                </span>
              </div>
              <div className="mt-1 h-1.5 w-full overflow-hidden bg-neutral-800">
                <div
                  className={`h-full transition-all duration-300 ${
                    totalDemand > totalCapacity ? 'bg-red-500' : 'bg-white'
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
