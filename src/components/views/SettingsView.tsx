import { useEffect, useState, type FormEvent } from 'react';
import type { User } from 'firebase/auth';
import { CloudUpload, Fuel, LogIn, LogOut, Plus, RefreshCw, Trash2 } from 'lucide-react';
import { createEmptyFuelPriceConfig, FUEL_TYPES } from '../../lib/costEngine.ts';
import type {
  CoordinateMode,
  DistanceUnit,
  FuelPriceConfig,
  FuelType,
  ServerHealth,
  Workspace,
} from '../../types/routix.ts';

interface SettingsViewProps {
  workspace: Workspace;
  workspaces: Workspace[];
  fuelConfig: FuelPriceConfig;
  user: User | null;
  syncing: boolean;
  health: ServerHealth | null;
  onUpdateWorkspace: (updated: Workspace) => void;
  onUpdateFuelConfig: (updated: FuelPriceConfig) => void;
  onFetchLiveFuelPrices: () => Promise<{ ok: boolean; message: string }>;
  onSwitchWorkspace: (id: string) => void;
  onCreateWorkspace: (name: string, mode: CoordinateMode, unit: DistanceUnit) => void;
  onDeleteWorkspace: (id: string) => void;
  onSignIn: () => void;
  onSignOut: () => void;
  onPushToCloud: () => void;
}

export function SettingsView({
  workspace,
  workspaces,
  fuelConfig,
  user,
  syncing,
  health,
  onUpdateWorkspace,
  onUpdateFuelConfig,
  onFetchLiveFuelPrices,
  onSwitchWorkspace,
  onCreateWorkspace,
  onDeleteWorkspace,
  onSignIn,
  onSignOut,
  onPushToCloud,
}: SettingsViewProps) {
  const [name, setName] = useState(workspace.name);
  const [costPerUnit, setCostPerUnit] = useState(String(workspace.costPerUnit));
  const [fixedVehicleCost, setFixedVehicleCost] = useState(String(workspace.fixedVehicleCost));
  const [avgSpeedKmh, setAvgSpeedKmh] = useState(String(workspace.avgSpeedKmh));
  const [distanceUnit, setDistanceUnit] = useState<DistanceUnit>(workspace.distanceUnit);
  const [savedMsg, setSavedMsg] = useState('');

  // Fuel price state (manual verified ₹/unit entries)
  const [fuelInputs, setFuelInputs] = useState<Record<FuelType, string>>({
    diesel: fuelConfig.prices.diesel != null ? String(fuelConfig.prices.diesel) : '',
    petrol: fuelConfig.prices.petrol != null ? String(fuelConfig.prices.petrol) : '',
    cng: fuelConfig.prices.cng != null ? String(fuelConfig.prices.cng) : '',
    ev: fuelConfig.prices.ev != null ? String(fuelConfig.prices.ev) : '',
  });
  const [fuelLocation, setFuelLocation] = useState(fuelConfig.location ?? '');
  const [fuelStatusMsg, setFuelStatusMsg] = useState('');
  const [fetchingFuel, setFetchingFuel] = useState(false);

  const [newWsName, setNewWsName] = useState('');
  const [newWsMode, setNewWsMode] = useState<CoordinateMode>('geo');

  useEffect(() => {
    setName(workspace.name);
    setCostPerUnit(String(workspace.costPerUnit));
    setFixedVehicleCost(String(workspace.fixedVehicleCost));
    setAvgSpeedKmh(String(workspace.avgSpeedKmh));
    setDistanceUnit(workspace.distanceUnit);
  }, [workspace.id, workspace.name, workspace.costPerUnit, workspace.fixedVehicleCost, workspace.avgSpeedKmh, workspace.distanceUnit]);

  useEffect(() => {
    setFuelInputs({
      diesel: fuelConfig.prices.diesel != null ? String(fuelConfig.prices.diesel) : '',
      petrol: fuelConfig.prices.petrol != null ? String(fuelConfig.prices.petrol) : '',
      cng: fuelConfig.prices.cng != null ? String(fuelConfig.prices.cng) : '',
      ev: fuelConfig.prices.ev != null ? String(fuelConfig.prices.ev) : '',
    });
    setFuelLocation(fuelConfig.location ?? '');
  }, [
    fuelConfig.prices.diesel,
    fuelConfig.prices.petrol,
    fuelConfig.prices.cng,
    fuelConfig.prices.ev,
    fuelConfig.location,
  ]);

  const handleSave = (e: FormEvent) => {
    e.preventDefault();
    onUpdateWorkspace({
      ...workspace,
      name: name.trim() || workspace.name,
      costPerUnit: Math.max(0, Number(costPerUnit) || 0),
      fixedVehicleCost: Math.max(0, Number(fixedVehicleCost) || 0),
      avgSpeedKmh: Math.max(1, Number(avgSpeedKmh) || 40),
      distanceUnit,
      updatedAt: new Date().toISOString(),
    });
    setSavedMsg('Saved.');
    setTimeout(() => setSavedMsg(''), 2500);
  };

  const handleSaveFuel = (e: FormEvent) => {
    e.preventDefault();
    const parseOpt = (raw: string): number | null => {
      if (!raw.trim()) return null;
      const n = Number(raw);
      return Number.isFinite(n) && n > 0 ? Number(n.toFixed(2)) : null;
    };
    const prices = {
      diesel: parseOpt(fuelInputs.diesel),
      petrol: parseOpt(fuelInputs.petrol),
      cng: parseOpt(fuelInputs.cng),
      ev: parseOpt(fuelInputs.ev),
    };
    const hasAny = Object.values(prices).some((v) => v != null);
    if (!hasAny) {
      onUpdateFuelConfig(createEmptyFuelPriceConfig());
      setFuelStatusMsg('Cleared fuel rates.');
      return;
    }
    onUpdateFuelConfig({
      prices,
      source: 'manual',
      sourceName: 'Manual entry (verified by user)',
      location: fuelLocation.trim() || undefined,
      lastUpdated: new Date().toISOString(),
      note: 'Estimated costs use these user-entered ₹/unit prices.',
    });
    setFuelStatusMsg('Saved manual ₹ fuel rates.');
    setTimeout(() => setFuelStatusMsg(''), 3000);
  };

  const handleRefreshLiveFuel = async () => {
    setFetchingFuel(true);
    setFuelStatusMsg('');
    try {
      const res = await onFetchLiveFuelPrices();
      setFuelStatusMsg(res.message);
    } finally {
      setFetchingFuel(false);
    }
  };

  const handleClearFuel = () => {
    setFuelInputs({ diesel: '', petrol: '', cng: '', ev: '' });
    setFuelLocation('');
    onUpdateFuelConfig(createEmptyFuelPriceConfig());
    setFuelStatusMsg('Fuel prices reset to unconfigured.');
  };

  const handleCreate = (e: FormEvent) => {
    e.preventDefault();
    if (!newWsName.trim()) return;
    onCreateWorkspace(newWsName.trim(), newWsMode, newWsMode === 'geo' ? 'km' : 'units');
    setNewWsName('');
  };

  return (
    <div className="space-y-6">
      <div className="border-b border-neutral-800 pb-5">
        <h1 className="text-2xl font-semibold tracking-tight text-white">Settings</h1>
      </div>

      {/* INR Fuel Price Configuration */}
      <form onSubmit={handleSaveFuel} className="space-y-4 border border-neutral-800 bg-[#0d0d0d] p-6 text-xs">
        <div className="flex flex-col justify-between gap-3 border-b border-neutral-800 pb-3 sm:flex-row sm:items-center">
          <div className="flex items-center gap-2">
            <Fuel className="h-4 w-4 text-neutral-300" />
            <h2 className="text-sm font-semibold text-white">Fuel Price Configuration (₹ / unit)</h2>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void handleRefreshLiveFuel()}
              disabled={fetchingFuel}
              className="flex items-center gap-1.5 border border-neutral-700 px-3 py-1.5 text-neutral-200 hover:bg-neutral-900 disabled:opacity-40"
            >
              <RefreshCw className={`h-3 w-3 ${fetchingFuel ? 'animate-spin' : ''}`} />
              Fetch Live API
            </button>
            <button
              type="button"
              onClick={handleClearFuel}
              className="border border-neutral-800 px-3 py-1.5 text-neutral-400 hover:border-neutral-600 hover:text-white"
            >
              Clear
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-4 sm:grid-cols-5">
          {FUEL_TYPES.map((ft) => (
            <label key={ft.id} className="block">
              <span className="mb-1 block text-neutral-400">
                {ft.label} (₹/{ft.unit})
              </span>
              <input
                type="number"
                min="0"
                step="0.01"
                placeholder="Not set"
                value={fuelInputs[ft.id]}
                onChange={(e) => setFuelInputs({ ...fuelInputs, [ft.id]: e.target.value })}
                className="w-full border border-neutral-700 bg-[#070707] px-2.5 py-2 font-mono text-white placeholder:text-neutral-600 focus:border-white focus:outline-none"
              />
            </label>
          ))}
          <label className="block">
            <span className="mb-1 block text-neutral-400">City / State</span>
            <input
              value={fuelLocation}
              onChange={(e) => setFuelLocation(e.target.value)}
              placeholder="e.g. Bengaluru, KA"
              className="w-full border border-neutral-700 bg-[#070707] px-2.5 py-2 text-white placeholder:text-neutral-600 focus:border-white focus:outline-none"
            />
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-neutral-800 pt-3">
          <div className="space-y-0.5 text-[11px] text-neutral-400">
            <div>
              Source:{' '}
              <span className="font-mono text-neutral-200">{fuelConfig.sourceName}</span>
              {fuelConfig.location ? ` · ${fuelConfig.location}` : ''}
              {fuelConfig.lastUpdated
                ? ` · Updated ${new Date(fuelConfig.lastUpdated).toLocaleString('en-IN')}`
                : ''}
            </div>
            {fuelStatusMsg && <div className="text-neutral-200">{fuelStatusMsg}</div>}
          </div>
          <button type="submit" className="bg-white px-4 py-2 font-semibold text-black hover:bg-neutral-200">
            Save Fuel Rates
          </button>
        </div>
      </form>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        <form onSubmit={handleSave} className="space-y-4 border border-neutral-800 bg-[#0d0d0d] p-6 text-xs">
          <h2 className="border-b border-neutral-800 pb-3 text-sm font-semibold text-white">
            Workspace Parameters
          </h2>
          <label className="block">
            <span className="mb-1 block text-neutral-400">Workspace Name</span>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              className="w-full border border-neutral-700 bg-[#070707] px-3 py-2 text-white focus:border-white focus:outline-none"
            />
          </label>
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <label className="block">
              <span className="mb-1 block text-neutral-400">Distance Unit</span>
              <select
                value={distanceUnit}
                onChange={(e) => setDistanceUnit(e.target.value as DistanceUnit)}
                className="w-full border border-neutral-700 bg-[#070707] px-2.5 py-2 text-white focus:border-white focus:outline-none"
              >
                <option value="units">units</option>
                <option value="km">km</option>
                <option value="mi">mi</option>
              </select>
            </label>
            <label className="block">
              <span className="mb-1 block text-neutral-400">Fallback ₹/dist</span>
              <input
                type="number"
                min="0"
                step="any"
                value={costPerUnit}
                onChange={(e) => setCostPerUnit(e.target.value)}
                className="w-full border border-neutral-700 bg-[#070707] px-2.5 py-2 font-mono text-white focus:border-white focus:outline-none"
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-neutral-400">Fixed Cost (₹)</span>
              <input
                type="number"
                min="0"
                step="any"
                value={fixedVehicleCost}
                onChange={(e) => setFixedVehicleCost(e.target.value)}
                className="w-full border border-neutral-700 bg-[#070707] px-2.5 py-2 font-mono text-white focus:border-white focus:outline-none"
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-neutral-400">Avg Speed (km/h)</span>
              <input
                type="number"
                min="1"
                step="any"
                value={avgSpeedKmh}
                onChange={(e) => setAvgSpeedKmh(e.target.value)}
                className="w-full border border-neutral-700 bg-[#070707] px-2.5 py-2 font-mono text-white focus:border-white focus:outline-none"
              />
            </label>
          </div>
          <div className="flex items-center justify-between pt-2">
            <span className="text-neutral-300">{savedMsg}</span>
            <button type="submit" className="bg-white px-4 py-2 font-semibold text-black hover:bg-neutral-200">
              Save Parameters
            </button>
          </div>
        </form>

        <div className="space-y-4 border border-neutral-800 bg-[#0d0d0d] p-6 text-xs">
          <h2 className="border-b border-neutral-800 pb-3 text-sm font-semibold text-white">
            Cloud Sync
          </h2>
          {user ? (
            <div className="space-y-4">
              <div className="border border-neutral-800 bg-[#070707] p-4">
                <div className="font-semibold text-white">{user.displayName || 'Account'}</div>
                <div className="mt-0.5 font-mono text-neutral-400">{user.email}</div>
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  onClick={onPushToCloud}
                  disabled={syncing}
                  className="flex items-center gap-2 bg-white px-4 py-2 font-semibold text-black hover:bg-neutral-200 disabled:opacity-40"
                >
                  <CloudUpload className="h-3.5 w-3.5" />
                  {syncing ? 'Syncing…' : 'Sync to Cloud'}
                </button>
                <button
                  onClick={onSignOut}
                  className="flex items-center gap-2 border border-neutral-700 px-4 py-2 text-neutral-200 hover:bg-neutral-900"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  Sign Out
                </button>
              </div>
            </div>
          ) : (
            <div className="space-y-4">
              <p className="text-neutral-400">
                Sign in with Google to persist workspaces and runs in Cloud Firestore.
              </p>
              <button
                onClick={onSignIn}
                className="flex items-center gap-2 bg-white px-4 py-2 font-semibold text-black hover:bg-neutral-200"
              >
                <LogIn className="h-3.5 w-3.5" />
                Sign In with Google
              </button>
            </div>
          )}
        </div>
      </div>

      <div className="border border-neutral-800 bg-[#0d0d0d] p-6 text-xs">
        <div className="border-b border-neutral-800 pb-3">
          <h2 className="text-sm font-semibold text-white">Workspaces</h2>
        </div>

        <div className="mt-4 divide-y divide-neutral-800/80 border border-neutral-800">
          {workspaces.map((ws) => (
            <div key={ws.id} className="flex items-center justify-between gap-4 px-4 py-3">
              <div>
                <div className="font-medium text-white">
                  {ws.name}
                  {ws.id === workspace.id && <span className="ml-2 font-mono text-[10px] text-neutral-400">· Active</span>}
                </div>
                <div className="mt-0.5 font-mono text-[11px] text-neutral-500">
                  {ws.coordinateMode} · {ws.distanceUnit} · {ws.synced ? 'Cloud' : 'Local'}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                {ws.id !== workspace.id && (
                  <button
                    onClick={() => onSwitchWorkspace(ws.id)}
                    className="border border-neutral-700 px-3 py-1 text-neutral-200 hover:bg-neutral-800"
                  >
                    Open
                  </button>
                )}
                {workspaces.length > 1 && (
                  <button
                    onClick={() => onDeleteWorkspace(ws.id)}
                    aria-label={`Delete workspace ${ws.name}`}
                    className="p-1 text-neutral-500 hover:text-red-400"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>

        <form onSubmit={handleCreate} className="mt-4 flex flex-wrap items-center gap-2">
          <input
            value={newWsName}
            onChange={(e) => setNewWsName(e.target.value)}
            placeholder="New workspace name…"
            className="w-64 border border-neutral-700 bg-[#070707] px-3 py-2 text-white placeholder:text-neutral-500 focus:border-white focus:outline-none"
          />
          <select
            value={newWsMode}
            onChange={(e) => setNewWsMode(e.target.value as CoordinateMode)}
            className="border border-neutral-700 bg-[#070707] px-3 py-2 text-white focus:border-white focus:outline-none"
          >
            <option value="geo">Geographic (Lat/Lng)</option>
            <option value="planar">Planar (X/Y)</option>
          </select>
          <button type="submit" className="flex items-center gap-1.5 bg-white px-4 py-2 font-semibold text-black hover:bg-neutral-200">
            <Plus className="h-3.5 w-3.5" />
            Create
          </button>
        </form>
      </div>

      <div className="border border-neutral-800 bg-[#0d0d0d] p-6 text-xs">
        <h2 className="border-b border-neutral-800 pb-3 text-sm font-semibold text-white">
          Runtime Configuration
        </h2>
        <div className="mt-4 grid grid-cols-1 gap-2 font-mono text-[11px] text-neutral-300 md:grid-cols-2">
          <div>Algorithms: {(health?.algorithms || []).join(', ') || 'Checking backend…'}</div>
          <div>Python Runtime: {health?.pythonAvailable ? `Python ${health.pythonVersion || '3.x'}` : 'Unavailable'}</div>
          <div>
            PyVRP (MIT):{' '}
            {health?.pythonPyvrpAvailable
              ? `v${health.pythonPyvrpVersion || 'installed'} · github.com/PyVRP/PyVRP`
              : 'Unavailable'}
          </div>
          <div>
            OR-Tools (Apache-2.0):{' '}
            {health?.pythonOrtoolsAvailable
              ? `v${health.pythonOrtoolsVersion || 'installed'} · github.com/google/or-tools`
              : 'Unavailable'}
          </div>
          <div>Fuel Price API: {health?.fuelPriceConfigured ? 'Configured (server env)' : 'Not configured (manual entry)'}</div>
          <div>Map Tiles: {health?.mapConfig?.provider || 'OpenFreeMap + MapLibre GL'}</div>
          <div>Routing: {health?.mapConfig?.osrmEndpoint || health?.osrmEndpoint || 'OSRM'}</div>
          <div>Geocoding: {health?.mapConfig?.nominatimEndpoint || 'Nominatim'}</div>
        </div>
      </div>
    </div>
  );
}
