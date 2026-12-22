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
      setError('Enter valid latitude (-90..90) and longitude (-180..180) before looking up the address.');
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
      setError('Depot code and name are required.');
      return;
    }
    const duplicate = depots.find((d) => d.code.toLowerCase() === code.toLowerCase() && d.id !== editingId);
    if (duplicate) {
      setError(`Depot code "${code}" already exists.`);
      return;
    }
    if (!Number.isFinite(vehicles) || vehicles < 0 || vehicles > 500) {
      setError('Vehicle count must be between 0 and 500.');
      return;
    }
    if (!Number.isFinite(capacity) || capacity <= 0) {
      setError('Vehicle capacity must be greater than 0.');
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
        setError('Valid latitude (-90 to 90) and longitude (-180 to 180) are required.');
        return;
      }
      x = lng;
      y = lat;
    } else if (!Number.isFinite(x) || !Number.isFinite(y)) {
      setError('Coordinates X and Y must be valid numbers.');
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
    <div className="space-y-5">
      {!embedded && (
        <div className="flex flex-col justify-between gap-4 border-b border-neutral-800 pb-5 sm:flex-row sm:items-end">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-white">Depots</h1>
            <p className="mt-1 text-sm text-neutral-400">
              Manage dispatch hubs, coordinates, fleet counts, and default vehicle capacities.
            </p>
          </div>
          <button
            onClick={openCreate}
            className="flex items-center gap-2 bg-white px-4 py-2 text-xs font-semibold text-black transition hover:bg-neutral-200 whitespace-nowrap shrink-0"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Depot
          </button>
        </div>
      )}
      {embedded && (
        <div className="flex items-center justify-between gap-3">
          <p className="text-xs text-neutral-400">
            Configure dispatch depots, coordinates, fleet counts, operating hours, and capacity constraints.
          </p>
          <button
            onClick={openCreate}
            className="flex items-center gap-2 bg-white px-3.5 py-2 text-xs font-semibold text-black transition hover:bg-neutral-200 whitespace-nowrap shrink-0"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Depot
          </button>
        </div>
      )}

      {/* Filters */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="relative w-full max-w-sm">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-neutral-500" />
          <input
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search depots by code, name, or address…"
            className="w-full border border-neutral-800 bg-[#0d0d0d] py-2 pl-9 pr-3 text-xs text-white placeholder:text-neutral-500 focus:border-neutral-500 focus:outline-none"
          />
        </div>
        <div className="flex items-center gap-1 border border-neutral-800 bg-[#0d0d0d] p-1">
          {(['all', 'active', 'inactive'] as const).map((status) => (
            <button
              key={status}
              onClick={() => setStatusFilter(status)}
              className={`px-3 py-1 text-xs font-medium capitalize transition whitespace-nowrap ${
                statusFilter === status
                  ? 'bg-white text-black'
                  : 'text-neutral-400 hover:text-white'
              }`}
            >
              {status}
            </button>
          ))}
        </div>
      </div>

      {/* Table */}
      <div className="border border-neutral-800 bg-[#0d0d0d]">
        {filtered.length === 0 ? (
          <div className="px-6 py-12 text-center text-sm text-neutral-400">
            No depots match your filters.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-neutral-800 text-neutral-500">
                  <th className="px-5 py-3 font-medium">Code</th>
                  <th className="px-4 py-3 font-medium">Name</th>
                  <th className="px-4 py-3 font-medium">
                    {coordinateMode === 'geo' ? 'Lat / Lng' : 'Coordinates (X, Y)'}
                  </th>
                  <th className="px-4 py-3 text-right font-medium">Vehicles</th>
                  <th className="px-4 py-3 text-right font-medium">Capacity / Veh</th>
                  <th className="px-4 py-3 text-right font-medium">Total Cap</th>
                  <th className="px-4 py-3 font-medium">Status</th>
                  <th className="px-5 py-3 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-800/80">
                {filtered.map((d) => (
                  <tr key={d.id} className="transition hover:bg-neutral-900/60">
                    <td className="px-5 py-3 font-mono font-semibold text-white">{d.code}</td>
                    <td className="px-4 py-3 text-neutral-200">
                      <div>{d.name}</div>
                      {d.address && <div className="text-[11px] text-neutral-500">{d.address}</div>}
                    </td>
                    <td className="px-4 py-3 font-mono text-neutral-300 tabular">
                      {coordinateMode === 'geo'
                        ? `${(d.lat ?? d.y).toFixed(4)}, ${(d.lng ?? d.x).toFixed(4)}`
                        : `${d.x}, ${d.y}`}
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-white tabular">{d.vehicles}</td>
                    <td className="px-4 py-3 text-right font-mono text-neutral-300 tabular">{d.capacity}</td>
                    <td className="px-4 py-3 text-right font-mono text-white tabular">
                      {(d.vehicles * d.capacity).toLocaleString()}
                    </td>
                    <td className="px-4 py-3">
                      <button
                        onClick={() => onUpdateDepot({ ...d, active: !d.active })}
                        className={`text-xs font-medium underline-offset-4 hover:underline ${
                          d.active ? 'text-white' : 'text-neutral-500'
                        }`}
                      >
                        {d.active ? 'Active' : 'Inactive'}
                      </button>
                    </td>
                    <td className="px-5 py-3 text-right">
                      <div className="inline-flex items-center gap-2">
                        <button
                          onClick={() => openEdit(d)}
                          aria-label={`Edit depot ${d.code}`}
                          className="p-1 text-neutral-400 transition hover:text-white"
                        >
                          <Pencil className="h-3.5 w-3.5" />
                        </button>
                        <button
                          onClick={() => onDeleteDepot(d.id)}
                          aria-label={`Delete depot ${d.code}`}
                          className="p-1 text-neutral-500 transition hover:text-red-400"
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
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="w-full max-w-lg border border-neutral-700 bg-[#111111]">
            <div className="flex items-center justify-between border-b border-neutral-800 px-6 py-4">
              <h2 className="text-sm font-semibold text-white">
                {editingId ? 'Edit Depot' : 'Add New Depot'}
              </h2>
              <button
                onClick={() => setModalOpen(false)}
                aria-label="Close modal"
                className="text-neutral-400 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleSubmit} className="space-y-4 p-6 text-xs">
              {error && (
                <div className="border border-red-900/60 bg-red-950/30 px-3 py-2 text-red-300">
                  {error}
                </div>
              )}
              <div className="grid grid-cols-2 gap-4">
                <label className="block">
                  <span className="mb-1 block text-neutral-400">Depot Code *</span>
                  <input
                    value={form.code}
                    onChange={(e) => setForm({ ...form, code: e.target.value })}
                    className="w-full border border-neutral-700 bg-[#0a0a0a] px-3 py-2 font-mono text-white focus:border-white focus:outline-none"
                    required
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-neutral-400">Display Name *</span>
                  <input
                    value={form.name}
                    onChange={(e) => setForm({ ...form, name: e.target.value })}
                    className="w-full border border-neutral-700 bg-[#0a0a0a] px-3 py-2 text-white focus:border-white focus:outline-none"
                    required
                  />
                </label>
              </div>

              {coordinateMode === 'geo' ? (
                <div className="space-y-3">
                  <div>
                    <span className="mb-1 block text-neutral-400">Address Lookup (OpenStreetMap Nominatim)</span>
                    <AddressSearchInput
                      compact
                      placeholder="Search depot address, city, or landmark…"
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
                  <div className="grid grid-cols-2 gap-4">
                    <label className="block">
                      <span className="mb-1 block text-neutral-400">Latitude *</span>
                      <input
                        type="number"
                        step="any"
                        placeholder="e.g. 51.5074"
                        value={form.lat}
                        onChange={(e) => setForm({ ...form, lat: e.target.value })}
                        className="w-full border border-neutral-700 bg-[#0a0a0a] px-3 py-2 font-mono text-white focus:border-white focus:outline-none"
                        required
                      />
                    </label>
                    <label className="block">
                      <span className="mb-1 block text-neutral-400">Longitude *</span>
                      <input
                        type="number"
                        step="any"
                        placeholder="e.g. -0.1278"
                        value={form.lng}
                        onChange={(e) => setForm({ ...form, lng: e.target.value })}
                        className="w-full border border-neutral-700 bg-[#0a0a0a] px-3 py-2 font-mono text-white focus:border-white focus:outline-none"
                        required
                      />
                    </label>
                  </div>
                  <button
                    type="button"
                    disabled={geocoding}
                    onClick={() => void handleReverseLookup()}
                    className="flex items-center gap-1.5 border border-neutral-700 px-3 py-1.5 text-[11px] text-neutral-300 hover:bg-neutral-900 hover:text-white disabled:opacity-50"
                  >
                    {geocoding && <Loader2 className="h-3 w-3 animate-spin" />}
                    Look up street address from coordinates
                  </button>
                </div>
              ) : (
                <div className="grid grid-cols-2 gap-4">
                  <label className="block">
                    <span className="mb-1 block text-neutral-400">X Coordinate *</span>
                    <input
                      type="number"
                      step="any"
                      value={form.x}
                      onChange={(e) => setForm({ ...form, x: e.target.value })}
                      className="w-full border border-neutral-700 bg-[#0a0a0a] px-3 py-2 font-mono text-white focus:border-white focus:outline-none"
                      required
                    />
                  </label>
                  <label className="block">
                    <span className="mb-1 block text-neutral-400">Y Coordinate *</span>
                    <input
                      type="number"
                      step="any"
                      value={form.y}
                      onChange={(e) => setForm({ ...form, y: e.target.value })}
                      className="w-full border border-neutral-700 bg-[#0a0a0a] px-3 py-2 font-mono text-white focus:border-white focus:outline-none"
                      required
                    />
                  </label>
                </div>
              )}

              <div className="grid grid-cols-2 gap-4">
                <label className="block">
                  <span className="mb-1 block text-neutral-400">Fleet Count *</span>
                  <input
                    type="number"
                    min="0"
                    max="500"
                    value={form.vehicles}
                    onChange={(e) => setForm({ ...form, vehicles: e.target.value })}
                    className="w-full border border-neutral-700 bg-[#0a0a0a] px-3 py-2 font-mono text-white focus:border-white focus:outline-none"
                    required
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-neutral-400">Capacity per Vehicle *</span>
                  <input
                    type="number"
                    min="1"
                    step="any"
                    value={form.capacity}
                    onChange={(e) => setForm({ ...form, capacity: e.target.value })}
                    className="w-full border border-neutral-700 bg-[#0a0a0a] px-3 py-2 font-mono text-white focus:border-white focus:outline-none"
                    required
                  />
                </label>
              </div>

              <div className="grid grid-cols-3 gap-4">
                <label className="block">
                  <span className="mb-1 block text-neutral-400">Open Time (HH:MM)</span>
                  <input
                    type="time"
                    value={form.operatingHoursStart}
                    onChange={(e) => setForm({ ...form, operatingHoursStart: e.target.value })}
                    className="w-full border border-neutral-700 bg-[#0a0a0a] px-2.5 py-2 font-mono text-white focus:border-white focus:outline-none"
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-neutral-400">Close Time (HH:MM)</span>
                  <input
                    type="time"
                    value={form.operatingHoursEnd}
                    onChange={(e) => setForm({ ...form, operatingHoursEnd: e.target.value })}
                    className="w-full border border-neutral-700 bg-[#0a0a0a] px-2.5 py-2 font-mono text-white focus:border-white focus:outline-none"
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-neutral-400">Max Daily Orders</span>
                  <input
                    type="number"
                    min="0"
                    placeholder="Unlimited"
                    value={form.maxDailyOrders}
                    onChange={(e) => setForm({ ...form, maxDailyOrders: e.target.value })}
                    className="w-full border border-neutral-700 bg-[#0a0a0a] px-2.5 py-2 font-mono text-white placeholder:text-neutral-600 focus:border-white focus:outline-none"
                  />
                </label>
              </div>

              <label className="block">
                <span className="mb-1 block text-neutral-400">Address / Location Note</span>
                <input
                  value={form.address}
                  onChange={(e) => setForm({ ...form, address: e.target.value })}
                  className="w-full border border-neutral-700 bg-[#0a0a0a] px-3 py-2 text-white focus:border-white focus:outline-none"
                />
              </label>

              <label className="flex items-center gap-2 text-neutral-300">
                <input
                  type="checkbox"
                  checked={form.active}
                  onChange={(e) => setForm({ ...form, active: e.target.checked })}
                  className="accent-white"
                />
                Depot active for route dispatch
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
                  {editingId ? 'Save Changes' : 'Create Depot'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
