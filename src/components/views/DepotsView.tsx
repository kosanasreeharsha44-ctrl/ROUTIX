import { useMemo, useState, type FormEvent } from 'react';
import { Loader2, Pencil, Plus, Search, Trash2, X } from 'lucide-react';
import { reverseGeocode } from '../../lib/geocode.ts';
import type { CoordinateMode, Depot } from '../../types/routix.ts';
import { AddressSearchInput } from '../AddressSearchInput.tsx';

interface DepotsViewProps {
  depots: Depot[];
  coordinateMode: CoordinateMode;
  embedded?: boolean;
  onAddDepot: (depot: Depot) => void;
  onUpdateDepot: (depot: Depot) => void;
  onDeleteDepot: (id: string) => void;
}

interface DepotFormState {
  code: string;
  name: string;
  x: string;
  y: string;
  lat: string;
  lng: string;
  vehicles: string;
  capacity: string;
  operatingHoursStart: string;
  operatingHoursEnd: string;
  maxDailyOrders: string;
  address: string;
  active: boolean;
}

const EMPTY_FORM: DepotFormState = {
  code: '',
  name: '',
  x: '',
  y: '',
  lat: '',
  lng: '',
  vehicles: '3',
  capacity: '100',
  operatingHoursStart: '',
  operatingHoursEnd: '',
  maxDailyOrders: '',
  address: '',
  active: true,
};

const inputCls =
  'w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-zinc-100 placeholder:text-zinc-600 transition focus:border-zinc-500 focus:outline-none';

export function DepotsView({
  depots,
  coordinateMode,
  embedded = false,
  onAddDepot,
  onUpdateDepot,
  onDeleteDepot,
}: DepotsViewProps) {
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<'all' | 'active' | 'inactive'>('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [form, setForm] = useState<DepotFormState>(EMPTY_FORM);
  const [error, setError] = useState('');
  const [geocoding, setGeocoding] = useState(false);

  const handleReverseLookup = async () => {
    const lat = Number(form.lat);
    const lng = Number(form.lng);
    if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) {
      setError('Enter valid latitude (-90..90) and longitude (-180..180).');
      return;
    }
    setGeocoding(true);
    setError('');
    try {
      const res = await reverseGeocode(lat, lng);
      setForm((prev) => ({ ...prev, address: res.displayName }));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Reverse geocoding failed.');
    } finally {
      setGeocoding(false);
    }
  };

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return depots.filter((d) => {
      if (statusFilter === 'active' && !d.active) return false;
      if (statusFilter === 'inactive' && d.active) return false;
      if (!q) return true;
      return (
        d.code.toLowerCase().includes(q) ||
        d.name.toLowerCase().includes(q) ||
        (d.address || '').toLowerCase().includes(q)
      );
    });
  }, [depots, search, statusFilter]);

  const openCreate = () => {
    setEditingId(null);
    setForm({
      ...EMPTY_FORM,
      code: `D${depots.length + 1}`,
      name: `Depot ${depots.length + 1}`,
    });
    setError('');
    setModalOpen(true);
  };

  const openEdit = (d: Depot) => {
    setEditingId(d.id);
    setForm({
      code: d.code,
      name: d.name,
      x: String(d.x),
      y: String(d.y),
      lat: String(d.lat ?? d.y),
      lng: String(d.lng ?? d.x),
      vehicles: String(d.vehicles),
      capacity: String(d.capacity),
      operatingHoursStart: d.operatingHoursStart ?? '',
      operatingHoursEnd: d.operatingHoursEnd ?? '',
      maxDailyOrders: d.maxDailyOrders != null ? String(d.maxDailyOrders) : '',
      address: d.address ?? '',
      active: d.active,
    });
    setError('');
    setModalOpen(true);
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const code = form.code.trim();
    const name = form.name.trim();
    const vehicles = Math.floor(Number(form.vehicles));
    const capacity = Number(form.capacity);

    if (!code || !name) {
      setError('Code and name are required.');
      return;
    }
    const duplicate = depots.find((d) => d.code.toLowerCase() === code.toLowerCase() && d.id !== editingId);
    if (duplicate) {
      setError(`Code "${code}" already exists.`);
      return;
    }
    if (!Number.isFinite(vehicles) || vehicles < 0 || vehicles > 500) {
      setError('Vehicle count must be 0–500.');
      return;
    }
    if (!Number.isFinite(capacity) || capacity <= 0) {
      setError('Capacity must be > 0.');
      return;
    }

    let x = Number(form.x);
    let y = Number(form.y);
    let lat: number | undefined;
    let lng: number | undefined;

    if (coordinateMode === 'geo') {
      lat = Number(form.lat);
      lng = Number(form.lng);
      if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) {
        setError('Valid lat (-90..90) and lng (-180..180) required.');
        return;
      }
      x = lng;
      y = lat;
    } else if (!Number.isFinite(x) || !Number.isFinite(y)) {
      setError('X and Y must be valid numbers.');
      return;
    }

    const maxOrders = form.maxDailyOrders.trim() ? Math.floor(Number(form.maxDailyOrders)) : undefined;
    if (maxOrders !== undefined && (!Number.isFinite(maxOrders) || maxOrders < 0)) {
      setError('Max daily orders must be a non-negative integer.');
      return;
    }

    const payload: Depot = {
      id: editingId ?? `dep-${code.toLowerCase().replace(/[^a-z0-9_-]/g, '-')}-${Date.now()}`,
      code,
      name,
      x,
      y,
      ...(lat !== undefined ? { lat, lng } : {}),
      vehicles,
      capacity,
      ...(form.operatingHoursStart.trim() ? { operatingHoursStart: form.operatingHoursStart.trim() } : {}),
      ...(form.operatingHoursEnd.trim() ? { operatingHoursEnd: form.operatingHoursEnd.trim() } : {}),
      ...(maxOrders !== undefined && maxOrders > 0 ? { maxDailyOrders: maxOrders } : {}),
      address: form.address.trim() || (coordinateMode === 'geo' ? `${lat?.toFixed(4)}, ${lng?.toFixed(4)}` : `Grid (${x}, ${y})`),
      active: form.active,
    };

    if (editingId) onUpdateDepot(payload);
    else onAddDepot(payload);
    setModalOpen(false);
  };

  return (
    <div className="space-y-4">
      {!embedded && (
        <div className="flex items-center justify-between gap-4">
          <h1 className="text-xl font-semibold tracking-tight text-zinc-50">Depots</h1>
          <button
            onClick={openCreate}
            className="flex shrink-0 items-center gap-1.5 rounded-lg bg-zinc-100 px-3.5 py-2 text-xs font-semibold text-zinc-950 transition hover:bg-white whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Depot
          </button>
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
              placeholder="Search depots…"
              className="w-full rounded-lg border border-zinc-800/80 bg-[#101013] py-1.5 pl-9 pr-3 text-xs text-zinc-100 placeholder:text-zinc-500 transition focus:border-zinc-600 focus:outline-none"
            />
          </div>
          <div className="inline-flex items-center gap-0.5 rounded-lg border border-zinc-800/80 bg-[#101013] p-0.5">
            {(['all', 'active', 'inactive'] as const).map((status) => (
              <button
                key={status}
                onClick={() => setStatusFilter(status)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium capitalize transition whitespace-nowrap ${
                  statusFilter === status
                    ? 'bg-zinc-100 text-zinc-950'
                    : 'text-zinc-400 hover:text-zinc-100'
                }`}
              >
                {status}
              </button>
            ))}
          </div>
        </div>
        {embedded && (
          <button
            onClick={openCreate}
            className="flex shrink-0 items-center justify-center gap-1.5 rounded-lg bg-zinc-100 px-3.5 py-1.5 text-xs font-semibold text-zinc-950 transition hover:bg-white whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Depot
          </button>
        )}
      </div>

      {/* Table */}
      <div className="overflow-hidden rounded-xl border border-zinc-800/80 bg-[#101013]">
        {filtered.length === 0 ? (
          <div className="px-6 py-12 text-center text-xs text-zinc-500">
            No depots found.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-zinc-800/70 text-[11px] text-zinc-500">
                  <th className="px-5 py-3 font-medium">Code</th>
                  <th className="px-4 py-3 font-medium">Name</th>
                  <th className="px-4 py-3 font-medium">
                    {coordinateMode === 'geo' ? 'Coordinates' : 'X, Y'}
                  </th>
                  <th className="px-4 py-3 text-right font-medium">Vehicles</th>
                  <th className="px-4 py-3 text-right font-medium">Cap / Veh</th>
                  <th className="px-4 py-3 text-right font-medium">Total Cap</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-5 py-3 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/50">
                {filtered.map((d) => (
                  <tr key={d.id} className="transition hover:bg-zinc-800/30">
                    <td className="px-5 py-2.5 font-mono font-medium text-zinc-100">{d.code}</td>
                    <td className="px-4 py-2.5 text-zinc-200">
                      <div>{d.name}</div>
                      {d.address && <div className="max-w-[260px] truncate text-[11px] text-zinc-500">{d.address}</div>}
                    </td>
                    <td className="px-4 py-2.5 font-mono text-zinc-400 tabular whitespace-nowrap">
                      {coordinateMode === 'geo'
                        ? `${(d.lat ?? d.y).toFixed(4)}, ${(d.lng ?? d.x).toFixed(4)}`
                        : `${d.x}, ${d.y}`}
                    </td>
                    <td className="px-4 py-2.5 text-right font-mono text-zinc-100 tabular">{d.vehicles}</td>
                    <td className="px-4 py-2.5 text-right font-mono text-zinc-400 tabular">{d.capacity}</td>
                    <td className="px-4 py-2.5 text-right font-mono text-zinc-100 tabular">
                      {(d.vehicles * d.capacity).toLocaleString()}
                    </td>
                    <td className="px-4 py-2.5">
                      <button
                        onClick={() => onUpdateDepot({ ...d, active: !d.active })}
                        className={`text-xs font-medium underline-offset-4 hover:underline ${
                          d.active ? 'text-emerald-400' : 'text-zinc-500'
                        }`}
                      >
                        {d.active ? 'Active' : 'Inactive'}
                      </button>
                    </td>
                    <td className="px-5 py-2.5 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          onClick={() => openEdit(d)}
                          aria-label={`Edit depot ${d.code}`}
                          className="rounded-md p-1.5 text-zinc-400 transition hover:bg-zinc-800 hover:text-zinc-100"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          onClick={() => onDeleteDepot(d.id)}
                          aria-label={`Delete depot ${d.code}`}
                          className="rounded-md p-1.5 text-zinc-500 transition hover:bg-red-950/50 hover:text-red-400"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Add / Edit Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-[2px]">
          <div className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-xl border border-zinc-800 bg-[#111114] shadow-2xl">
            <div className="flex items-center justify-between border-b border-zinc-800/80 px-5 py-4">
              <h2 className="text-sm font-semibold text-zinc-100">
                {editingId ? 'Edit Depot' : 'Add Depot'}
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
              <div className="grid grid-cols-2 gap-3.5">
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
              </div>

              {coordinateMode === 'geo' ? (
                <div className="space-y-3">
                  <div>
                    <span className="mb-1 block text-zinc-400">Address Lookup</span>
                    <AddressSearchInput
                      compact
                      placeholder="Search address or landmark…"
                      onSelect={(res) =>
                        setForm((prev) => ({
                          ...prev,
                          lat: res.lat.toFixed(6),
                          lng: res.lng.toFixed(6),
                          address: res.displayName,
                        }))
                      }
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-3.5">
                    <label className="block">
                      <span className="mb-1 block text-zinc-400">Latitude *</span>
                      <input
                        type="number"
                        step="any"
                        placeholder="51.5074"
                        value={form.lat}
                        onChange={(e) => setForm({ ...form, lat: e.target.value })}
                        className={`${inputCls} font-mono`}
                        required
                      />
                    </label>
                    <label className="block">
                      <span className="mb-1 block text-zinc-400">Longitude *</span>
                      <input
                        type="number"
                        step="any"
                        placeholder="-0.1278"
                        value={form.lng}
                        onChange={(e) => setForm({ ...form, lng: e.target.value })}
                        className={`${inputCls} font-mono`}
                        required
                      />
                    </label>
                  </div>
                  <button
                    type="button"
                    disabled={geocoding}
                    onClick={() => void handleReverseLookup()}
                    className="flex items-center gap-1.5 rounded-lg border border-zinc-800 px-3 py-1.5 text-[11px] text-zinc-300 transition hover:bg-zinc-800/70 hover:text-zinc-100 disabled:opacity-50"
                  >
                    {geocoding && <Loader2 className="h-3 w-3 animate-spin" />}
                    Reverse lookup address
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-3.5">
                  <label className="block">
                    <span className="mb-1 block text-zinc-400">X *</span>
                    <input
                      type="number"
                      step="any"
                      value={form.x}
                      onChange={(e) => setForm({ ...form, x: e.target.value })}
                      className={`${inputCls} font-mono`}
                      required
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-zinc-400">Y *</span>
                    <input
                      type="number"
                      step="any"
                      value={form.y}
                      onChange={(e) => setForm({ ...form, y: e.target.value })}
                      className={`${inputCls} font-mono`}
                      required
                    />
                  </label>
                </div>
              )}

              <div className="grid grid-cols-2 gap-3.5">
                <label className="block">
                  <span className="mb-1 block text-zinc-400">Vehicles *</span>
                  <input
                    type="number"
                    min="0"
                    max="500"
                    value={form.vehicles}
                    onChange={(e) => setForm({ ...form, vehicles: e.target.value })}
                    className={`${inputCls} font-mono`}
                    required
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-zinc-400">Cap / Vehicle *</span>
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
              </div>

              <div className="grid grid-cols-3 gap-3">
                <label className="block">
                  <span className="mb-1 block text-zinc-400">Open</span>
                  <input
                    type="time"
                    value={form.operatingHoursStart}
                    onChange={(e) => setForm({ ...form, operatingHoursStart: e.target.value })}
                    className={`${inputCls} px-2.5 font-mono`}
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-zinc-400">Close</span>
                  <input
                    type="time"
                    value={form.operatingHoursEnd}
                    onChange={(e) => setForm({ ...form, operatingHoursEnd: e.target.value })}
                    className={`${inputCls} px-2.5 font-mono`}
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-zinc-400">Max Orders</span>
                  <input
                    type="number"
                    min="0"
                    placeholder="∞"
                    value={form.maxDailyOrders}
                    onChange={(e) => setForm({ ...form, maxDailyOrders: e.target.value })}
                    className={`${inputCls} px-2.5 font-mono`}
                  />
                </label>
              </div>

              <label className="block">
                <span className="mb-1 block text-zinc-400">Address / Note</span>
                <input
                  value={form.address}
                  onChange={(e) => setForm({ ...form, address: e.target.value })}
                  className={inputCls}
                />
              </label>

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
