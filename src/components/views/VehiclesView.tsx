import { useMemo, useState, type FormEvent } from 'react';
import { Pencil, Plus, RefreshCw, Search, Trash2, X } from 'lucide-react';
import { formatINR, FUEL_TYPES, getFuelMeta } from '../../lib/costEngine.ts';
import type { Depot, DistanceUnit, FuelType, Vehicle } from '../../types/routix.ts';

interface VehiclesViewProps {
  depots: Depot[];
  vehicles: Vehicle[];
  distanceUnit: DistanceUnit;
  defaultCostPerUnit: number;
  defaultFixedCost: number;
  embedded?: boolean;
  onAddVehicle: (vehicle: Vehicle) => void;
  onUpdateVehicle: (vehicle: Vehicle) => void;
  onDeleteVehicle: (id: string) => void;
  onSyncFromDepots: () => void;
}

const inputCls =
  'w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-zinc-100 placeholder:text-zinc-600 transition focus:border-zinc-500 focus:outline-none';

export function VehiclesView({
  depots,
  vehicles,
  distanceUnit,
  defaultCostPerUnit,
  defaultFixedCost,
  embedded = false,
  onAddVehicle,
  onUpdateVehicle,
  onDeleteVehicle,
  onSyncFromDepots,
}: VehiclesViewProps) {
  const [search, setSearch] = useState('');
  const [depotFilter, setDepotFilter] = useState<string>('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [error, setError] = useState('');

  const [form, setForm] = useState({
    code: '',
    name: '',
    depotCode: depots[0]?.code ?? '',
    vehicleType: 'Van',
    capacity: '100',
    fuelType: '' as '' | FuelType,
    mileageKmPerUnit: '',
    driverCostPerRoute: '',
    driverCostPerKm: '',
    maintenanceCostPerKm: '',
    otherExpensePerRoute: '',
    costPerUnit: String(defaultCostPerUnit),
    fixedCost: String(defaultFixedCost),
    maxDistance: '',
    active: true,
  });

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return vehicles.filter((v) => {
      if (depotFilter !== 'all' && v.depotCode !== depotFilter) return false;
      if (!q) return true;
      return (
        v.code.toLowerCase().includes(q) ||
        v.name.toLowerCase().includes(q) ||
        v.depotCode.toLowerCase().includes(q)
      );
    });
  }, [vehicles, search, depotFilter]);

  const openCreate = () => {
    setEditingId(null);
    setForm({
      code: `V${vehicles.length + 1}`,
      name: `Vehicle ${vehicles.length + 1}`,
      depotCode: depots[0]?.code ?? '',
      vehicleType: 'Van',
      capacity: String(depots[0]?.capacity ?? 100),
      fuelType: '',
      mileageKmPerUnit: '',
      driverCostPerRoute: '',
      driverCostPerKm: '',
      maintenanceCostPerKm: '',
      otherExpensePerRoute: '',
      costPerUnit: String(defaultCostPerUnit),
      fixedCost: String(defaultFixedCost),
      maxDistance: '',
      active: true,
    });
    setError('');
    setModalOpen(true);
  };

  const openEdit = (v: Vehicle) => {
    setEditingId(v.id);
    setForm({
      code: v.code,
      name: v.name,
      depotCode: v.depotCode,
      vehicleType: v.vehicleType ?? 'Van',
      capacity: String(v.capacity),
      fuelType: v.fuelType ?? '',
      mileageKmPerUnit: v.mileageKmPerUnit != null ? String(v.mileageKmPerUnit) : '',
      driverCostPerRoute: v.driverCostPerRoute != null ? String(v.driverCostPerRoute) : '',
      driverCostPerKm: v.driverCostPerKm != null ? String(v.driverCostPerKm) : '',
      maintenanceCostPerKm: v.maintenanceCostPerKm != null ? String(v.maintenanceCostPerKm) : '',
      otherExpensePerRoute: v.otherExpensePerRoute != null ? String(v.otherExpensePerRoute) : '',
      costPerUnit: String(v.costPerUnit ?? 0),
      fixedCost: String(v.fixedCost ?? 0),
      maxDistance: v.maxDistance ? String(v.maxDistance) : '',
      active: v.active,
    });
    setError('');
    setModalOpen(true);
  };

  const parseOptNum = (raw: string, positiveOnly = false): number | undefined | 'invalid' => {
    if (!raw.trim()) return undefined;
    const n = Number(raw);
    if (!Number.isFinite(n)) return 'invalid';
    if (positiveOnly && n <= 0) return 'invalid';
    if (!positiveOnly && n < 0) return 'invalid';
    return n;
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const code = form.code.trim();
    const name = form.name.trim();
    const capacity = Number(form.capacity);
    const costPerUnit = Number(form.costPerUnit || 0);
    const fixedCost = Number(form.fixedCost || 0);
    const maxDistance = parseOptNum(form.maxDistance, true);
    const mileage = parseOptNum(form.mileageKmPerUnit, true);
    const driverRoute = parseOptNum(form.driverCostPerRoute);
    const driverKm = parseOptNum(form.driverCostPerKm);
    const maintKm = parseOptNum(form.maintenanceCostPerKm);
    const otherRoute = parseOptNum(form.otherExpensePerRoute);

    if (!code || !name || !form.depotCode) {
      setError('Code, name, and depot are required.');
      return;
    }
    if (vehicles.some((v) => v.code.toLowerCase() === code.toLowerCase() && v.id !== editingId)) {
      setError(`Code "${code}" already exists.`);
      return;
    }
    if (!Number.isFinite(capacity) || capacity <= 0) {
      setError('Capacity must be > 0.');
      return;
    }
    if (
      !Number.isFinite(costPerUnit) ||
      costPerUnit < 0 ||
      !Number.isFinite(fixedCost) ||
      fixedCost < 0 ||
      maxDistance === 'invalid' ||
      mileage === 'invalid' ||
      driverRoute === 'invalid' ||
      driverKm === 'invalid' ||
      maintKm === 'invalid' ||
      otherRoute === 'invalid'
    ) {
      setError('Verify numeric fields (mileage and max distance must be > 0).');
      return;
    }

    const payload: Vehicle = {
      id: editingId ?? `veh-${code.toLowerCase().replace(/[^a-z0-9_-]/g, '-')}-${Date.now()}`,
      code,
      name,
      depotCode: form.depotCode,
      ...(form.vehicleType.trim() ? { vehicleType: form.vehicleType.trim() } : {}),
      capacity,
      costPerUnit,
      fixedCost,
      ...(maxDistance !== undefined ? { maxDistance } : {}),
      ...(form.fuelType ? { fuelType: form.fuelType } : {}),
      ...(mileage !== undefined ? { mileageKmPerUnit: mileage } : {}),
      ...(driverRoute !== undefined ? { driverCostPerRoute: driverRoute } : {}),
      ...(driverKm !== undefined ? { driverCostPerKm: driverKm } : {}),
      ...(maintKm !== undefined ? { maintenanceCostPerKm: maintKm } : {}),
      ...(otherRoute !== undefined ? { otherExpensePerRoute: otherRoute } : {}),
      active: form.active,
    };

    if (editingId) onUpdateVehicle(payload);
    else onAddVehicle(payload);
    setModalOpen(false);
  };

  const totalCap = filtered.filter((v) => v.active).reduce((s, v) => s + v.capacity, 0);
  const selectedFuelMeta = getFuelMeta(form.fuelType || null);

  return (
    <div className="space-y-4">
      {!embedded && (
        <div className="flex items-center justify-between gap-4">
          <h1 className="text-xl font-semibold tracking-tight text-zinc-50">Vehicles</h1>
          <div className="flex shrink-0 items-center gap-2">
            <button
              onClick={onSyncFromDepots}
              disabled={depots.length === 0}
              className="flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900/60 px-3 py-1.5 text-xs font-medium text-zinc-200 transition hover:border-zinc-700 hover:bg-zinc-800/70 disabled:opacity-40 whitespace-nowrap"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Sync from Depots
            </button>
            <button
              onClick={openCreate}
              disabled={depots.length === 0}
              className="flex items-center gap-1.5 rounded-lg bg-zinc-100 px-3.5 py-1.5 text-xs font-semibold text-zinc-950 transition hover:bg-white disabled:opacity-40 whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Vehicle
            </button>
          </div>
        </div>
      )}

      {/* Search, filter & action row */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-2.5">
          <div className="relative w-full sm:w-64">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-zinc-500" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search vehicles…"
              className="w-full rounded-lg border border-zinc-800/80 bg-[#101013] py-1.5 pl-9 pr-3 text-xs text-zinc-100 placeholder:text-zinc-500 transition focus:border-zinc-600 focus:outline-none"
            />
          </div>
          <select
            value={depotFilter}
            onChange={(e) => setDepotFilter(e.target.value)}
            className="rounded-lg border border-zinc-800/80 bg-[#101013] px-3 py-1.5 text-xs text-zinc-100 transition focus:border-zinc-600 focus:outline-none"
          >
            <option value="all">All Depots</option>
            {depots.map((d) => (
              <option key={d.id} value={d.code}>
                {d.code} — {d.name}
              </option>
            ))}
          </select>
        </div>
        <div className="flex flex-wrap items-center gap-2.5">
          <span className="font-mono text-xs text-zinc-500 tabular whitespace-nowrap">
            {filtered.length} vehicles · {totalCap.toLocaleString('en-IN')} cap
          </span>
          {embedded && (
            <>
              <button
                onClick={onSyncFromDepots}
                disabled={depots.length === 0}
                className="flex shrink-0 items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900/60 px-3 py-1.5 text-xs font-medium text-zinc-200 transition hover:border-zinc-700 hover:bg-zinc-800/70 disabled:opacity-40 whitespace-nowrap"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Sync
              </button>
              <button
                onClick={openCreate}
                disabled={depots.length === 0}
                className="flex shrink-0 items-center gap-1.5 rounded-lg bg-zinc-100 px-3.5 py-1.5 text-xs font-semibold text-zinc-950 transition hover:bg-white disabled:opacity-40 whitespace-nowrap"
              >
                <Plus className="h-3.5 w-3.5" />
                Add Vehicle
              </button>
            </>
          )}
        </div>
      </div>

      {/* Table */}
      <div className="overflow-hidden rounded-xl border border-zinc-800/80 bg-[#101013]">
        {filtered.length === 0 ? (
          <div className="px-6 py-12 text-center text-xs text-zinc-500">
            No vehicles found.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-zinc-800/70 text-[11px] text-zinc-500">
                  <th className="px-5 py-3 font-medium">Code</th>
                  <th className="px-4 py-3 font-medium">Depot</th>
                  <th className="px-4 py-3 text-right font-medium">Cap.</th>
                  <th className="px-4 py-3 font-medium">Fuel / Mileage</th>
                  <th className="px-4 py-3 text-right font-medium">Driver (₹)</th>
                  <th className="px-4 py-3 text-right font-medium">Maint. (₹/km)</th>
                  <th className="px-4 py-3 text-right font-medium">Fixed (₹)</th>
                  <th className="px-4 py-3 text-right font-medium">Max Dist</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-5 py-3 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/50">
                {filtered.map((v) => {
                  const fMeta = getFuelMeta(v.fuelType);
                  return (
                    <tr key={v.id} className="transition hover:bg-zinc-800/30">
                      <td className="px-5 py-2.5">
                        <div className="font-mono font-medium text-zinc-100">{v.code}</div>
                        <div className="text-[11px] text-zinc-500">{v.name}</div>
                      </td>
                      <td className="px-4 py-2.5 font-mono text-zinc-300">{v.depotCode}</td>
                      <td className="px-4 py-2.5 text-right font-mono text-zinc-100 tabular">{v.capacity}</td>
                      <td className="px-4 py-2.5 font-mono text-zinc-400 tabular whitespace-nowrap">
                        {fMeta ? `${fMeta.label}${v.mileageKmPerUnit ? ` · ${v.mileageKmPerUnit} ${fMeta.mileageLabel}` : ''}` : '—'}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono text-zinc-300 tabular whitespace-nowrap">
                        {v.driverCostPerRoute || v.driverCostPerKm
                          ? `${v.driverCostPerRoute ? formatINR(v.driverCostPerRoute, { compact: true }) : ''}${v.driverCostPerRoute && v.driverCostPerKm ? '+' : ''}${v.driverCostPerKm ? `₹${v.driverCostPerKm}/km` : ''}`
                          : '—'}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono text-zinc-300 tabular">
                        {v.maintenanceCostPerKm ? `₹${v.maintenanceCostPerKm}` : '—'}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono text-zinc-300 tabular whitespace-nowrap">
                        {v.fixedCost > 0 ? formatINR(v.fixedCost) : '—'}
                      </td>
                      <td className="px-4 py-2.5 text-right font-mono text-zinc-400 tabular whitespace-nowrap">
                        {v.maxDistance ? `${v.maxDistance} ${distanceUnit}` : '∞'}
                      </td>
                      <td className="px-4 py-2.5">
                        <button
                          onClick={() => onUpdateVehicle({ ...v, active: !v.active })}
                          className={`text-xs font-medium underline-offset-4 hover:underline ${
                            v.active ? 'text-emerald-400' : 'text-zinc-500'
                          }`}
                        >
                          {v.active ? 'Active' : 'Inactive'}
                        </button>
                      </td>
                      <td className="px-5 py-2.5 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            onClick={() => openEdit(v)}
                            aria-label={`Edit vehicle ${v.code}`}
                            className="rounded-md p-1.5 text-zinc-400 transition hover:bg-zinc-800 hover:text-zinc-100"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            onClick={() => onDeleteVehicle(v.id)}
                            aria-label={`Delete vehicle ${v.code}`}
                            className="rounded-md p-1.5 text-zinc-500 transition hover:bg-red-950/50 hover:text-red-400"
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

      {/* Add / Edit Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-[2px]">
          <div className="max-h-[92vh] w-full max-w-xl overflow-y-auto rounded-xl border border-zinc-800 bg-[#111114] shadow-2xl">
            <div className="flex items-center justify-between border-b border-zinc-800/80 px-5 py-4">
              <h2 className="text-sm font-semibold text-zinc-100">
                {editingId ? 'Edit Vehicle' : 'Add Vehicle'}
              </h2>
              <button
                onClick={() => setModalOpen(false)}
                aria-label="Close modal"
                className="rounded-lg p-1 text-zinc-400 transition hover:bg-zinc-800 hover:text-zinc-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleSubmit} className="space-y-4 p-5 text-xs">
              {error && (
                <div className="rounded-lg border border-red-900/60 bg-red-950/25 px-3 py-2 text-red-300">
                  {error}
                </div>
              )}
              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
                <label className="block">
                  <span className="mb-1 block text-zinc-400">Code *</span>
                  <input
                    value={form.code}
                    onChange={(e) => setForm({ ...form, code: e.target.value })}
                    className={`${inputCls} font-mono`}
                    required
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-zinc-400">Name *</span>
                  <input
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    className={inputCls}
                    required
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-zinc-400">Type</span>
                  <select
                    value={form.vehicleType}
                    onChange={(e) => setForm({ ...form, vehicleType: e.target.value })}
                    className={inputCls}
                  >
                    <option value="Van">Van</option>
                    <option value="Light Truck">Light Truck</option>
                    <option value="Heavy Truck">Heavy Truck</option>
                    <option value="EV">EV</option>
                    <option value="Two-Wheeler">Two-Wheeler</option>
                    <option value="Cold Chain">Cold Chain</option>
                    <option value="Standard">Standard</option>
                  </select>
                </label>
              </div>
              <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-3">
                <label className="block">
                  <span className="mb-1 block text-zinc-400">Depot *</span>
                  <select
                    value={form.depotCode}
                    onChange={(e) => setForm({ ...form, depotCode: e.target.value })}
                    className={inputCls}
                  >
                    {depots.map((d) => (
                      <option key={d.id} value={d.code}>
                        {d.code}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block">
                  <span className="mb-1 block text-zinc-400">Capacity *</span>
                  <input
                    type="number"
                    min="1"
                    step="any"
                    value={form.capacity}
                    onChange={(e) => setForm({ ...form, capacity: e.target.value })}
                    className={`${inputCls} font-mono`}
                    required
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-zinc-400">Max Dist ({distanceUnit})</span>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    placeholder="∞"
                    value={form.maxDistance}
                    onChange={(e) => setForm({ ...form, maxDistance: e.target.value })}
                    className={`${inputCls} font-mono`}
                  />
                </label>
              </div>

              <div className="border-t border-zinc-800/80 pt-4">
                <div className="mb-3 text-[11px] font-medium text-zinc-500">
                  Fuel &amp; Cost (₹)
                </div>
                <div className="grid grid-cols-2 gap-3.5">
                  <label className="block">
                    <span className="mb-1 block text-zinc-400">Fuel Type</span>
                    <select
                      value={form.fuelType}
                      onChange={(e) => setForm({ ...form, fuelType: e.target.value as '' | FuelType })}
                      className={inputCls}
                    >
                      <option value="">None</option>
                      {FUEL_TYPES.map((ft) => (
                        <option key={ft.id} value={ft.id}>
                          {ft.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-zinc-400">
                      Efficiency ({selectedFuelMeta?.mileageLabel ?? 'km/unit'})
                    </span>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      placeholder="12.5"
                      value={form.mileageKmPerUnit}
                      onChange={(e) => setForm({ ...form, mileageKmPerUnit: e.target.value })}
                      className={`${inputCls} font-mono`}
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-zinc-400">Driver (₹/route)</span>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      placeholder="0"
                      value={form.driverCostPerRoute}
                      onChange={(e) => setForm({ ...form, driverCostPerRoute: e.target.value })}
                      className={`${inputCls} font-mono`}
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-zinc-400">Driver (₹/km)</span>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      placeholder="0"
                      value={form.driverCostPerKm}
                      onChange={(e) => setForm({ ...form, driverCostPerKm: e.target.value })}
                      className={`${inputCls} font-mono`}
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-zinc-400">Maintenance (₹/km)</span>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      placeholder="0"
                      value={form.maintenanceCostPerKm}
                      onChange={(e) => setForm({ ...form, maintenanceCostPerKm: e.target.value })}
                      className={`${inputCls} font-mono`}
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-zinc-400">Other (₹/route)</span>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      placeholder="0"
                      value={form.otherExpensePerRoute}
                      onChange={(e) => setForm({ ...form, otherExpensePerRoute: e.target.value })}
                      className={`${inputCls} font-mono`}
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-zinc-400">Fixed Cost (₹)</span>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={form.fixedCost}
                      onChange={(e) => setForm({ ...form, fixedCost: e.target.value })}
                      className={`${inputCls} font-mono`}
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-zinc-400">Fallback ₹/{distanceUnit}</span>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={form.costPerUnit}
                      onChange={(e) => setForm({ ...form, costPerUnit: e.target.value })}
                      className={`${inputCls} font-mono`}
                    />
                  </label>
                </div>
              </div>

              <label className="flex items-center gap-2 text-zinc-300">
                <input
                  type="checkbox"
                  checked={form.active}
                  onChange={(e) => setForm({ ...form, active: e.target.checked })}
                  className="accent-zinc-100"
                />
                Active
              </label>

              <div className="flex justify-end gap-2 border-t border-zinc-800/80 pt-4">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="rounded-lg border border-zinc-800 px-4 py-2 text-zinc-300 transition hover:bg-zinc-800/70"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="rounded-lg bg-zinc-100 px-4 py-2 font-semibold text-zinc-950 transition hover:bg-white"
                >
                  {editingId ? 'Save' : 'Create'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
