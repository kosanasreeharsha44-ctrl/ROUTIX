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
      setError('Code, name, and assigned depot are required.');
      return;
    }
    if (vehicles.some((v) => v.code.toLowerCase() === code.toLowerCase() && v.id !== editingId)) {
      setError(`Vehicle code "${code}" already exists.`);
      return;
    }
    if (!Number.isFinite(capacity) || capacity <= 0) {
      setError('Capacity must be greater than 0.');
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
      setError('Verify all numeric fields (mileage and max distance must be > 0).');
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
    <div className="space-y-5">
      <div className={`flex flex-col justify-between gap-4 sm:flex-row sm:items-end ${embedded ? '' : 'border-b border-neutral-800 pb-5'}`}>
        {embedded ? (
          <p className="text-xs text-neutral-400">
            Specify vehicle ID, type, home depot, capacity, availability, operating costs, and max distance.
          </p>
        ) : (
          <h1 className="text-2xl font-semibold tracking-tight text-white">Vehicles</h1>
        )}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          <button
            onClick={onSyncFromDepots}
            disabled={depots.length === 0}
            className="flex items-center gap-2 border border-neutral-700 px-3.5 py-2 text-xs font-medium text-neutral-200 transition hover:bg-neutral-900 disabled:opacity-40 whitespace-nowrap"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Sync from Depots
          </button>
          <button
            onClick={openCreate}
            disabled={depots.length === 0}
            className="flex items-center gap-2 bg-white px-4 py-2 text-xs font-semibold text-black transition hover:bg-neutral-200 disabled:opacity-40 whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Vehicle
          </button>
        </div>
      </div>

      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative w-64">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-neutral-500" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search vehicles…"
              className="w-full border border-neutral-800 bg-[#0d0d0d] py-2 pl-9 pr-3 text-xs text-white placeholder:text-neutral-500 focus:border-neutral-500 focus:outline-none"
            />
          </div>
          <select
            value={depotFilter}
            onChange={(e) => setDepotFilter(e.target.value)}
            className="border border-neutral-800 bg-[#0d0d0d] px-3 py-2 text-xs text-white focus:border-neutral-500 focus:outline-none"
          >
            <option value="all">All Depots</option>
            {depots.map((d) => (
              <option key={d.id} value={d.code}>
                {d.code} — {d.name}
              </option>
            ))}
          </select>
        </div>
        <div className="font-mono text-xs text-neutral-400 tabular">
          {filtered.length} vehicles · Cap {totalCap.toLocaleString('en-IN')}
        </div>
      </div>

      <div className="border border-neutral-800 bg-[#0d0d0d]">
        {filtered.length === 0 ? (
          <div className="px-6 py-12 text-center text-sm text-neutral-500">
            No vehicles configured.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-neutral-800 text-neutral-500">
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
              <tbody className="divide-y divide-neutral-800/80">
                {filtered.map((v) => {
                  const fMeta = getFuelMeta(v.fuelType);
                  return (
                    <tr key={v.id} className="transition hover:bg-neutral-900/60">
                      <td className="px-5 py-3">
                        <div className="font-mono font-semibold text-white">{v.code}</div>
                        <div className="text-[11px] text-neutral-500">{v.name}</div>
                      </td>
                      <td className="px-4 py-3 font-mono text-neutral-300">{v.depotCode}</td>
                      <td className="px-4 py-3 text-right font-mono text-white tabular">{v.capacity}</td>
                      <td className="px-4 py-3 font-mono text-neutral-300 tabular">
                        {fMeta ? `${fMeta.label}${v.mileageKmPerUnit ? ` · ${v.mileageKmPerUnit} ${fMeta.mileageLabel}` : ' · no mileage'}` : 'Not set'}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-neutral-300 tabular">
                        {v.driverCostPerRoute || v.driverCostPerKm
                          ? `${v.driverCostPerRoute ? formatINR(v.driverCostPerRoute, { compact: true }) : ''}${v.driverCostPerRoute && v.driverCostPerKm ? '+' : ''}${v.driverCostPerKm ? `₹${v.driverCostPerKm}/km` : ''}`
                          : '—'}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-neutral-300 tabular">
                        {v.maintenanceCostPerKm ? `₹${v.maintenanceCostPerKm}` : '—'}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-neutral-300 tabular">
                        {v.fixedCost > 0 ? formatINR(v.fixedCost) : '—'}
                      </td>
                      <td className="px-4 py-3 text-right font-mono text-neutral-400 tabular">
                        {v.maxDistance ? `${v.maxDistance} ${distanceUnit}` : '∞'}
                      </td>
                      <td className="px-4 py-3">
                        <button
                          onClick={() => onUpdateVehicle({ ...v, active: !v.active })}
                          className={`text-xs font-medium underline-offset-4 hover:underline ${
                            v.active ? 'text-white' : 'text-neutral-500'
                          }`}
                        >
                          {v.active ? 'Active' : 'Inactive'}
                        </button>
                      </td>
                      <td className="px-5 py-3 text-right">
                        <div className="inline-flex items-center gap-2">
                          <button
                            onClick={() => openEdit(v)}
                            aria-label={`Edit vehicle ${v.code}`}
                            className="p-1 text-neutral-400 transition hover:text-white"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            onClick={() => onDeleteVehicle(v.id)}
                            aria-label={`Delete vehicle ${v.code}`}
                            className="p-1 text-neutral-500 transition hover:text-red-400"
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

      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="max-h-[92vh] w-full max-w-xl overflow-y-auto border border-neutral-700 bg-[#111111]">
            <div className="flex items-center justify-between border-b border-neutral-800 px-6 py-4">
              <h2 className="text-sm font-semibold text-white">
                {editingId ? 'Edit Vehicle' : 'Add Vehicle'}
              </h2>
              <button onClick={() => setModalOpen(false)} aria-label="Close modal" className="text-neutral-400 hover:text-white">
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleSubmit} className="space-y-4 p-6 text-xs">
              {error && (
                <div className="border border-red-900/60 bg-red-950/30 px-3 py-2 text-red-300">{error}</div>
              )}
              <div className="grid grid-cols-3 gap-4">
                <label className="block">
                  <span className="mb-1 block text-neutral-400">Code *</span>
                  <input
                    value={form.code}
                    onChange={(e) => setForm({ ...form, code: e.target.value })}
                    className="w-full border border-neutral-700 bg-[#0a0a0a] px-3 py-2 font-mono text-white focus:border-white focus:outline-none"
                    required
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-neutral-400">Name *</span>
                  <input
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    className="w-full border border-neutral-700 bg-[#0a0a0a] px-3 py-2 text-white focus:border-white focus:outline-none"
                    required
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-neutral-400">Vehicle Type</span>
                  <select
                    value={form.vehicleType}
                    onChange={(e) => setForm({ ...form, vehicleType: e.target.value })}
                    className="w-full border border-neutral-700 bg-[#0a0a0a] px-2.5 py-2 text-white focus:border-white focus:outline-none"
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
              <div className="grid grid-cols-3 gap-4">
                <label className="block">
                  <span className="mb-1 block text-neutral-400">Depot *</span>
                  <select
                    value={form.depotCode}
                    onChange={(e) => setForm({ ...form, depotCode: e.target.value })}
                    className="w-full border border-neutral-700 bg-[#0a0a0a] px-2.5 py-2 text-white focus:border-white focus:outline-none"
                  >
                    {depots.map((d) => (
                      <option key={d.id} value={d.code}>
                        {d.code}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="block">
                  <span className="mb-1 block text-neutral-400">Capacity *</span>
                  <input
                    type="number"
                    min="1"
                    step="any"
                    value={form.capacity}
                    onChange={(e) => setForm({ ...form, capacity: e.target.value })}
                    className="w-full border border-neutral-700 bg-[#0a0a0a] px-2.5 py-2 font-mono text-white focus:border-white focus:outline-none"
                    required
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-neutral-400">Max Distance ({distanceUnit})</span>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    placeholder="Unlimited"
                    value={form.maxDistance}
                    onChange={(e) => setForm({ ...form, maxDistance: e.target.value })}
                    className="w-full border border-neutral-700 bg-[#0a0a0a] px-2.5 py-2 font-mono text-white placeholder:text-neutral-600 focus:border-white focus:outline-none"
                  />
                </label>
              </div>

              <div className="border-t border-neutral-800 pt-4">
                <div className="mb-3 text-[11px] font-medium uppercase tracking-wider text-neutral-400">
                  Fuel &amp; Operating Cost Inputs (₹)
                </div>
                <div className="grid grid-cols-2 gap-4">
                  <label className="block">
                    <span className="mb-1 block text-neutral-400">Fuel Type</span>
                    <select
                      value={form.fuelType}
                      onChange={(e) => setForm({ ...form, fuelType: e.target.value as '' | FuelType })}
                      className="w-full border border-neutral-700 bg-[#0a0a0a] px-2.5 py-2 text-white focus:border-white focus:outline-none"
                    >
                      <option value="">Not configured</option>
                      {FUEL_TYPES.map((ft) => (
                        <option key={ft.id} value={ft.id}>
                          {ft.label}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-neutral-400">
                      Efficiency ({selectedFuelMeta?.mileageLabel ?? 'km/unit'})
                    </span>
                    <input
                      type="number"
                      min="0"
                      step="0.01"
                      placeholder="e.g. 12.5"
                      value={form.mileageKmPerUnit}
                      onChange={(e) => setForm({ ...form, mileageKmPerUnit: e.target.value })}
                      className="w-full border border-neutral-700 bg-[#0a0a0a] px-2.5 py-2 font-mono text-white placeholder:text-neutral-600 focus:border-white focus:outline-none"
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-neutral-400">Driver Cost (₹ / route)</span>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      placeholder="0"
                      value={form.driverCostPerRoute}
                      onChange={(e) => setForm({ ...form, driverCostPerRoute: e.target.value })}
                      className="w-full border border-neutral-700 bg-[#0a0a0a] px-2.5 py-2 font-mono text-white placeholder:text-neutral-600 focus:border-white focus:outline-none"
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-neutral-400">Driver Rate (₹ / km)</span>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      placeholder="0"
                      value={form.driverCostPerKm}
                      onChange={(e) => setForm({ ...form, driverCostPerKm: e.target.value })}
                      className="w-full border border-neutral-700 bg-[#0a0a0a] px-2.5 py-2 font-mono text-white placeholder:text-neutral-600 focus:border-white focus:outline-none"
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-neutral-400">Maintenance (₹ / km)</span>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      placeholder="0"
                      value={form.maintenanceCostPerKm}
                      onChange={(e) => setForm({ ...form, maintenanceCostPerKm: e.target.value })}
                      className="w-full border border-neutral-700 bg-[#0a0a0a] px-2.5 py-2 font-mono text-white placeholder:text-neutral-600 focus:border-white focus:outline-none"
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-neutral-400">Other Expense (₹ / route)</span>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      placeholder="0"
                      value={form.otherExpensePerRoute}
                      onChange={(e) => setForm({ ...form, otherExpensePerRoute: e.target.value })}
                      className="w-full border border-neutral-700 bg-[#0a0a0a] px-2.5 py-2 font-mono text-white placeholder:text-neutral-600 focus:border-white focus:outline-none"
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-neutral-400">Fixed Dispatch Cost (₹)</span>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={form.fixedCost}
                      onChange={(e) => setForm({ ...form, fixedCost: e.target.value })}
                      className="w-full border border-neutral-700 bg-[#0a0a0a] px-2.5 py-2 font-mono text-white focus:border-white focus:outline-none"
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-neutral-400">Fallback ₹ / {distanceUnit}</span>
                    <input
                      type="number"
                      min="0"
                      step="any"
                      value={form.costPerUnit}
                      onChange={(e) => setForm({ ...form, costPerUnit: e.target.value })}
                      className="w-full border border-neutral-700 bg-[#0a0a0a] px-2.5 py-2 font-mono text-white focus:border-white focus:outline-none"
                    />
                  </label>
                </div>
              </div>

              <label className="flex items-center gap-2 text-neutral-300">
                <input
                  type="checkbox"
                  checked={form.active}
                  onChange={(e) => setForm({ ...form, active: e.target.checked })}
                  className="accent-white"
                />
                Vehicle active
              </label>
              <div className="flex justify-end gap-2 border-t border-neutral-800 pt-4">
                <button
                  type="button"
                  onClick={() => setModalOpen(false)}
                  className="border border-neutral-700 px-4 py-2 text-neutral-300 hover:bg-neutral-800"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="bg-white px-4 py-2 font-semibold text-black hover:bg-neutral-200"
                >
                  {editingId ? 'Save' : 'Add Vehicle'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
