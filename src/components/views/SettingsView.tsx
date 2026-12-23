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

const inputCls =
  'w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-600 transition focus:border-zinc-500 focus:outline-none';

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
    setSavedMsg('Saved');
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
      setFuelStatusMsg('Cleared');
      return;
    }
    onUpdateFuelConfig({
      prices,
      source: 'manual',
      sourceName: 'Manual entry',
      location: fuelLocation.trim() || undefined,
      lastUpdated: new Date().toISOString(),
      note: 'Estimated costs use these user-entered ₹/unit prices.',
    });
    setFuelStatusMsg('Saved');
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
    setFuelStatusMsg('Reset');
  };

  const handleCreate = (e: FormEvent) => {
    e.preventDefault();
    if (!newWsName.trim()) return;
    onCreateWorkspace(newWsName.trim(), newWsMode, newWsMode === 'geo' ? 'km' : 'units');
    setNewWsName('');
  };

  return (
    <div className="space-y-6">
      <h1 className="text-xl font-semibold tracking-tight text-zinc-50">Settings</h1>

      {/* Fuel Prices */}
      <form onSubmit={handleSaveFuel} className="space-y-4 rounded-xl border border-zinc-800/80 bg-[#101013] p-5 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-zinc-800/70 pb-3">
          <div className="flex items-center gap-2">
            <Fuel className="h-4 w-4 text-zinc-400" />
            <h2 className="text-xs font-medium text-zinc-200">Fuel Prices (₹ / unit)</h2>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => void handleRefreshLiveFuel()}
              disabled={fetchingFuel}
              className="flex items-center gap-1.5 rounded-lg border border-zinc-800 px-3 py-1.5 text-xs text-zinc-200 transition hover:border-zinc-700 hover:bg-zinc-800/70 disabled:opacity-40 whitespace-nowrap"
            >
              <RefreshCw className={`h-3 w-3 ${fetchingFuel ? 'animate-spin' : ''}`} />
              Refresh Live
            </button>
            <button
              type="button"
              onClick={handleClearFuel}
              className="rounded-lg border border-zinc-800/80 px-3 py-1.5 text-xs text-zinc-400 transition hover:text-zinc-100"
            >
              Clear
            </button>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-5">
          {FUEL_TYPES.map((ft) => (
            <label key={ft.id} className="block">
              <span className="mb-1 block text-[11px] text-zinc-500">
                {ft.label} (₹/{ft.unit})
              </span>
              <input
                type="number"
                min="0"
                step="0.01"
                placeholder="—"
                value={fuelInputs[ft.id]}
                onChange={(e) => setFuelInputs({ ...fuelInputs, [ft.id]: e.target.value })}
                className={`${inputCls} font-mono`}
              />
            </label>
          ))}
          <label className="block col-span-2 sm:col-span-1">
            <span className="mb-1 block text-[11px] text-zinc-500">Location</span>
            <input
              value={fuelLocation}
              onChange={(e) => setFuelLocation(e.target.value)}
              placeholder="City, State"
              className={inputCls}
            />
          </label>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-zinc-800/70 pt-3">
          <div className="text-[11px] text-zinc-500">
            <span>{fuelConfig.sourceName}</span>
            {fuelConfig.location ? ` · ${fuelConfig.location}` : ''}
            {fuelStatusMsg && <span className="ml-2 text-emerald-400">{fuelStatusMsg}</span>}
          </div>
          <button
            type="submit"
            className="rounded-lg bg-zinc-100 px-4 py-1.5 text-xs font-semibold text-zinc-950 transition hover:bg-white"
          >
            Save
          </button>
        </div>
      </form>

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
        {/* Workspace Parameters */}
        <form onSubmit={handleSave} className="space-y-4 rounded-xl border border-zinc-800/80 bg-[#101013] p-5 text-xs">
          <h2 className="border-b border-zinc-800/70 pb-3 text-xs font-medium text-zinc-200">
            Parameters
          </h2>
          <label className="block">
            <span className="mb-1 block text-[11px] text-zinc-500">Workspace Name</span>
            <input
              value={name}
              onChange={(e) => setName(e.target.value)}
              className={inputCls}
            />
          </label>
          <div className="grid grid-cols-2 gap-3.5 sm:grid-cols-4">
            <label className="block">
              <span className="mb-1 block text-[11px] text-zinc-500">Unit</span>
              <select
                value={distanceUnit}
                onChange={(e) => setDistanceUnit(e.target.value as DistanceUnit)}
                className={inputCls}
              >
                <option value="units">units</option>
                <option value="km">km</option>
                <option value="mi">mi</option>
              </select>
            </label>
            <label className="block">
              <span className="mb-1 block text-[11px] text-zinc-500">₹ / dist</span>
              <input
                type="number"
                min="0"
                step="any"
                value={costPerUnit}
                onChange={(e) => setCostPerUnit(e.target.value)}
                className={`${inputCls} font-mono`}
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-[11px] text-zinc-500">Fixed (₹)</span>
              <input
                type="number"
                min="0"
                step="any"
                value={fixedVehicleCost}
                onChange={(e) => setFixedVehicleCost(e.target.value)}
                className={`${inputCls} font-mono`}
              />
            </label>
            <label className="block">
              <span className="mb-1 block text-[11px] text-zinc-500">Speed (km/h)</span>
              <input
                type="number"
                min="1"
                step="any"
                value={avgSpeedKmh}
                onChange={(e) => setAvgSpeedKmh(e.target.value)}
                className={`${inputCls} font-mono`}
              />
            </label>
          </div>
          <div className="flex items-center justify-between pt-1">
            <span className="text-[11px] text-emerald-400">{savedMsg}</span>
            <button
              type="submit"
              className="rounded-lg bg-zinc-100 px-4 py-1.5 text-xs font-semibold text-zinc-950 transition hover:bg-white"
            >
              Save
            </button>
          </div>
        </form>

        {/* Cloud Sync */}
        <div className="flex flex-col justify-between space-y-4 rounded-xl border border-zinc-800/80 bg-[#101013] p-5 text-xs">
          <div>
            <h2 className="border-b border-zinc-800/70 pb-3 text-xs font-medium text-zinc-200">
              Account &amp; Sync
            </h2>
            {user ? (
              <div className="mt-4">
                <div className="font-medium text-zinc-100">{user.displayName || 'Account'}</div>
                <div className="mt-0.5 font-mono text-[11px] text-zinc-500">{user.email}</div>
              </div>
            ) : (
              <p className="mt-4 text-zinc-400">
                Sign in with Google to sync workspaces and runs across devices.
              </p>
            )}
          </div>
          <div className="flex flex-wrap gap-2 pt-2">
            {user ? (
              <>
                <button
                  onClick={onPushToCloud}
                  disabled={syncing}
                  className="flex items-center gap-1.5 rounded-lg bg-zinc-100 px-4 py-1.5 text-xs font-semibold text-zinc-950 transition hover:bg-white disabled:opacity-40"
                >
                  <CloudUpload className="h-3.5 w-3.5" />
                  {syncing ? 'Syncing…' : 'Sync Now'}
                </button>
                <button
                  onClick={onSignOut}
                  className="flex items-center gap-1.5 rounded-lg border border-zinc-800 px-4 py-1.5 text-xs text-zinc-300 transition hover:border-zinc-700 hover:bg-zinc-800/70"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  Sign Out
                </button>
              </>
            ) : (
              <button
                onClick={onSignIn}
                className="flex items-center gap-1.5 rounded-lg bg-zinc-100 px-4 py-1.5 text-xs font-semibold text-zinc-950 transition hover:bg-white"
              >
                <LogIn className="h-3.5 w-3.5" />
                Sign In with Google
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Workspaces */}
      <div className="rounded-xl border border-zinc-800/80 bg-[#101013] p-5 text-xs">
        <h2 className="border-b border-zinc-800/70 pb-3 text-xs font-medium text-zinc-200">
          Workspaces
        </h2>

        <div className="mt-2 divide-y divide-zinc-800/50">
          {workspaces.map((ws) => (
            <div key={ws.id} className="flex items-center justify-between gap-4 py-3">
              <div>
                <div className="font-medium text-zinc-100">
                  {ws.name}
                  {ws.id === workspace.id && <span className="ml-2 text-[11px] font-normal text-emerald-400">· Active</span>}
                </div>
                <div className="mt-0.5 font-mono text-[11px] text-zinc-500">
                  {ws.coordinateMode} · {ws.distanceUnit} · {ws.synced ? 'Cloud' : 'Local'}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                {ws.id !== workspace.id && (
                  <button
                    onClick={() => onSwitchWorkspace(ws.id)}
                    className="rounded-lg border border-zinc-800 px-3 py-1 text-[11px] text-zinc-300 transition hover:border-zinc-600 hover:bg-zinc-800/70 hover:text-zinc-100"
                  >
                    Open
                  </button>
                )}
                {workspaces.length > 1 && (
                  <button
                    onClick={() => onDeleteWorkspace(ws.id)}
                    aria-label={`Delete workspace ${ws.name}`}
                    className="rounded-md p-1.5 text-zinc-500 transition hover:bg-red-950/50 hover:text-red-400"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>

        <form onSubmit={handleCreate} className="mt-4 flex flex-wrap items-center gap-2 border-t border-zinc-800/70 pt-4">
          <input
            value={newWsName}
            onChange={(e) => setNewWsName(e.target.value)}
            placeholder="New workspace name…"
            className="w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-zinc-500 focus:outline-none sm:w-64"
          />
          <select
            value={newWsMode}
            onChange={(e) => setNewWsMode(e.target.value as CoordinateMode)}
            className="rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-xs text-zinc-100 focus:border-zinc-500 focus:outline-none"
          >
            <option value="geo">Geographic (Lat/Lng)</option>
            <option value="planar">Planar (X/Y)</option>
          </select>
          <button
            type="submit"
            className="flex items-center gap-1.5 rounded-lg bg-zinc-100 px-4 py-2 text-xs font-semibold text-zinc-950 transition hover:bg-white"
          >
            <Plus className="h-3.5 w-3.5" />
            Create
          </button>
        </form>
      </div>

      {/* Compact Runtime Info */}
      {health && (
        <div className="flex flex-wrap gap-x-6 gap-y-2 rounded-xl border border-zinc-800/80 bg-[#101013] px-5 py-3.5 font-mono text-[11px] text-zinc-500">
          <span>Engines: {health.algorithms.length} active</span>
          <span>PyVRP: {health.pythonPyvrpAvailable ? `v${health.pythonPyvrpVersion || 'ok'}` : 'off'}</span>
          <span>OR-Tools: {health.pythonOrtoolsAvailable ? `v${health.pythonOrtoolsVersion || 'ok'}` : 'off'}</span>
          <span>Fuel API: {health.fuelPriceConfigured ? 'connected' : 'manual'}</span>
        </div>
      )}
    </div>
  );
}
