import { useMemo, useRef, useState, type ChangeEvent, type FormEvent } from 'react';
import {
  AlertTriangle,
  Download,
  Loader2,
  Pencil,
  Plus,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { reverseGeocode } from '../../lib/geocode.ts';
import { exportDatasetCsv, exportDatasetJson, parseImportedFile, type ParsedDataset } from '../../lib/io.ts';
import type {
  Customer,
  Depot,
  PriorityLevel,
  Vehicle,
  Workspace,
} from '../../types/routix.ts';
import { AddressSearchInput } from '../AddressSearchInput.tsx';

interface CustomersViewProps {
  workspace: Workspace;
  depots: Depot[];
  vehicles: Vehicle[];
  customers: Customer[];
  embedded?: boolean;
  onAddCustomer: (c: Customer) => void;
  onUpdateCustomer: (c: Customer) => void;
  onDeleteCustomer: (id: string) => void;
  onImportDataset: (data: ParsedDataset) => void;
}

export function CustomersView({
  workspace,
  depots,
  vehicles,
  customers,
  embedded = false,
  onAddCustomer,
  onUpdateCustomer,
  onDeleteCustomer,
  onImportDataset,
}: CustomersViewProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [search, setSearch] = useState('');
  const [priorityFilter, setPriorityFilter] = useState<'all' | PriorityLevel>('all');
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [error, setError] = useState('');
  const [importPreview, setImportPreview] = useState<ParsedDataset | null>(null);
  const [importError, setImportError] = useState('');

  const [geocoding, setGeocoding] = useState(false);

  const [form, setForm] = useState({
    code: '',
    name: '',
    x: '',
    y: '',
    lat: '',
    lng: '',
    demand: '10',
    eligibleDepots: [] as string[],
    address: '',
    timeWindowStart: '',
    timeWindowEnd: '',
    serviceDurationMin: '',
    priority: 'standard' as PriorityLevel,
  });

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
    return customers.filter((c) => {
      if (priorityFilter !== 'all' && c.priority !== priorityFilter) return false;
      if (!q) return true;
      return (
        c.code.toLowerCase().includes(q) ||
        c.name.toLowerCase().includes(q) ||
        (c.address || '').toLowerCase().includes(q)
      );
    });
  }, [customers, search, priorityFilter]);

  const maxDepotCap = useMemo(() => {
    const activeDepots = depots.filter((d) => d.active);
    const activeVehicles = vehicles.filter((v) => v.active);
    const caps = [
      ...activeDepots.map((d) => d.capacity),
      ...activeVehicles.map((v) => v.capacity),
    ];
    return caps.length > 0 ? Math.max(...caps) : 0;
  }, [depots, vehicles]);

  const overCapCount = customers.filter((c) => maxDepotCap > 0 && c.demand > maxDepotCap).length;
  const totalDemand = filtered.reduce((s, c) => s + c.demand, 0);

  const openCreate = () => {
    setEditingId(null);
    setForm({
      code: `C${customers.length + 1}`,
      name: `Customer ${customers.length + 1}`,
      x: '',
      y: '',
      lat: '',
      lng: '',
      demand: '12',
      eligibleDepots: [],
      address: '',
      timeWindowStart: '',
      timeWindowEnd: '',
      serviceDurationMin: '',
      priority: 'standard',
    });
    setError('');
    setModalOpen(true);
  };

  const openEdit = (c: Customer) => {
    setEditingId(c.id);
    setForm({
      code: c.code,
      name: c.name,
      x: String(c.x),
      y: String(c.y),
      lat: String(c.lat ?? c.y),
      lng: String(c.lng ?? c.x),
      demand: String(c.demand),
      eligibleDepots: c.eligibleDepots.slice(),
      address: c.address ?? '',
      timeWindowStart: c.timeWindowStart ?? '',
      timeWindowEnd: c.timeWindowEnd ?? '',
      serviceDurationMin: c.serviceDurationMin != null ? String(c.serviceDurationMin) : '',
      priority: c.priority,
    });
    setError('');
    setModalOpen(true);
  };

  const toggleEligibleDepot = (code: string) => {
    setForm((prev) => ({
      ...prev,
      eligibleDepots: prev.eligibleDepots.includes(code)
        ? prev.eligibleDepots.filter((d) => d !== code)
        : [...prev.eligibleDepots, code],
    }));
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    const code = form.code.trim();
    const name = form.name.trim();
    const demand = Number(form.demand);

    if (!code || !name) {
      setError('Customer code and name are required.');
      return;
    }
    if (customers.some((c) => c.code.toLowerCase() === code.toLowerCase() && c.id !== editingId)) {
      setError(`Customer code "${code}" already exists.`);
      return;
    }
    if (!Number.isFinite(demand) || demand < 0) {
      setError('Demand must be a non-negative number.');
      return;
    }

    let x = Number(form.x);
    let y = Number(form.y);
    let lat: number | undefined;
    let lng: number | undefined;

    if (workspace.coordinateMode === 'geo') {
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

    const svcMin = form.serviceDurationMin.trim() ? Number(form.serviceDurationMin) : undefined;
    if (svcMin !== undefined && (!Number.isFinite(svcMin) || svcMin < 0)) {
      setError('Service duration must be a non-negative number of minutes.');
      return;
    }

    const payload: Customer = {
      id: editingId ?? `cust-${code.toLowerCase().replace(/[^a-z0-9_-]/g, '-')}-${Date.now()}`,
      code,
      name,
      x,
      y,
      ...(lat !== undefined ? { lat, lng } : {}),
      demand,
      eligibleDepots: form.eligibleDepots,
      address: form.address.trim() || (workspace.coordinateMode === 'geo' ? `${lat?.toFixed(4)}, ${lng?.toFixed(4)}` : `Grid (${x}, ${y})`),
      ...(form.timeWindowStart.trim() ? { timeWindowStart: form.timeWindowStart.trim() } : {}),
      ...(form.timeWindowEnd.trim() ? { timeWindowEnd: form.timeWindowEnd.trim() } : {}),
      ...(svcMin !== undefined && svcMin >= 0 ? { serviceDurationMin: svcMin } : {}),
      priority: form.priority,
    };

    if (editingId) onUpdateCustomer(payload);
    else onAddCustomer(payload);
    setModalOpen(false);
  };

  const handleFileChange = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImportError('');
    try {
      const parsed = await parseImportedFile(file);
      setImportPreview(parsed);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Failed to parse file.');
    }
  };

  return (
    <div className="space-y-5">
      <div className={`flex flex-col justify-between gap-4 sm:flex-row sm:items-end ${embedded ? '' : 'border-b border-neutral-800 pb-5'}`}>
        {embedded ? (
          <p className="text-xs text-neutral-400">
            Manage delivery demands, coordinates, eligible depots, time windows, and service durations.
          </p>
        ) : (
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-white">Customers & Deliveries</h1>
            <p className="mt-1 text-sm text-neutral-400">
              Manage delivery demands, coordinates, eligible depots, or bulk import CSV / Excel / JSON datasets.
            </p>
          </div>
        )}
        <div className="flex flex-wrap items-center gap-2 shrink-0">
          {!embedded && (
            <>
              <input
                ref={fileInputRef}
                type="file"
                accept=".json,.csv,.xlsx,.xls"
                onChange={handleFileChange}
                className="hidden"
              />
              <button
                onClick={() => fileInputRef.current?.click()}
                className="flex items-center gap-2 border border-neutral-700 px-3.5 py-2 text-xs font-medium text-neutral-200 transition hover:bg-neutral-900 whitespace-nowrap"
              >
                <Upload className="h-3.5 w-3.5" />
                Import CSV / Excel / JSON
              </button>
              <button
                onClick={() => exportDatasetCsv(depots, customers)}
                className="flex items-center gap-2 border border-neutral-700 px-3 py-2 text-xs font-medium text-neutral-300 transition hover:bg-neutral-900 whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5" />
                CSV
              </button>
              <button
                onClick={() => exportDatasetJson(workspace, depots, vehicles, customers)}
                className="flex items-center gap-2 border border-neutral-700 px-3 py-2 text-xs font-medium text-neutral-300 transition hover:bg-neutral-900 whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5" />
                JSON
              </button>
            </>
          )}
          <button
            onClick={openCreate}
            className="flex items-center gap-2 bg-white px-4 py-2 text-xs font-semibold text-black transition hover:bg-neutral-200 whitespace-nowrap"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Customer
          </button>
        </div>
      </div>

      {importError && (
        <div className="flex items-center justify-between border border-red-900/60 bg-red-950/30 px-4 py-3 text-xs text-red-300">
          <span>{importError}</span>
          <button onClick={() => setImportError('')} className="hover:text-white">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {overCapCount > 0 && (
        <div className="flex items-center gap-2.5 border border-amber-900/60 bg-amber-950/20 px-4 py-3 text-xs text-amber-200">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>
            {overCapCount} customer(s) have demand exceeding the largest active vehicle capacity ({maxDepotCap}).
            Increase vehicle capacity before optimizing.
          </span>
        </div>
      )}

      {/* Search & Filters */}
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex flex-wrap items-center gap-3">
          <div className="relative w-64">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-neutral-500" />
            <input
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search customers…"
              className="w-full border border-neutral-800 bg-[#0d0d0d] py-2 pl-9 pr-3 text-xs text-white placeholder:text-neutral-500 focus:border-neutral-500 focus:outline-none"
            />
          </div>
          <div className="flex items-center gap-1 border border-neutral-800 bg-[#0d0d0d] p-1">
            {(['all', 'standard', 'high', 'critical'] as const).map((p) => (
              <button
                key={p}
                onClick={() => setPriorityFilter(p)}
                className={`px-2.5 py-1 text-xs font-medium capitalize transition ${
                  priorityFilter === p ? 'bg-white text-black' : 'text-neutral-400 hover:text-white'
                }`}
              >
                {p}
              </button>
            ))}
          </div>
        </div>
        <div className="font-mono text-xs text-neutral-400 tabular">
          {filtered.length} stops · Total demand {totalDemand.toLocaleString()}
        </div>
      </div>

      {/* Customers Table */}
      <div className="border border-neutral-800 bg-[#0d0d0d]">
        {filtered.length === 0 ? (
          <div className="px-6 py-12 text-center text-sm text-neutral-400">
            No customers match your current filter.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-neutral-800 text-neutral-500">
                  <th className="px-5 py-3 font-medium">ID</th>
                  <th className="px-4 py-3 font-medium">Name / Address</th>
                  <th className="px-4 py-3 font-medium">
                    {workspace.coordinateMode === 'geo' ? 'Lat / Lng' : 'Coordinates'}
                  </th>
                  <th className="px-4 py-3 text-right font-medium">Demand</th>
                  <th className="px-4 py-3 font-medium">Eligible Depots</th>
                  <th className="px-4 py-3 font-medium">Priority</th>
                  <th className="px-5 py-3 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-neutral-800/80">
                {filtered.map((c) => {
                  const exceedsCap = maxDepotCap > 0 && c.demand > maxDepotCap;
                  return (
                    <tr key={c.id} className="transition hover:bg-neutral-900/60">
                      <td className="px-5 py-2.5 font-mono font-semibold text-white">{c.code}</td>
                      <td className="px-4 py-2.5 text-neutral-200">
                        <div>{c.name}</div>
                        {c.address && <div className="text-[11px] text-neutral-500">{c.address}</div>}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-neutral-300 tabular">
                        {workspace.coordinateMode === 'geo'
                          ? `${(c.lat ?? c.y).toFixed(4)}, ${(c.lng ?? c.x).toFixed(4)}`
                          : `${c.x}, ${c.y}`}
                      </td>
                      <td
                        className={`px-4 py-2.5 text-right font-mono tabular ${
                          exceedsCap ? 'font-semibold text-red-400' : 'text-white'
                        }`}
                      >
                        {c.demand}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-neutral-400">
                        {c.eligibleDepots.length > 0 ? c.eligibleDepots.join(' · ') : 'Any'}
                      </td>
                      <td className="px-4 py-2.5 capitalize text-neutral-300">{c.priority}</td>
                      <td className="px-5 py-2.5 text-right">
                        <div className="inline-flex items-center gap-2">
                          <button
                            onClick={() => openEdit(c)}
                            aria-label={`Edit customer ${c.code}`}
                            className="p-1 text-neutral-400 transition hover:text-white"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            onClick={() => onDeleteCustomer(c.id)}
                            aria-label={`Delete customer ${c.code}`}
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

      {/* Add/Edit Modal */}
      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="w-full max-w-lg border border-neutral-700 bg-[#111111]">
            <div className="flex items-center justify-between border-b border-neutral-800 px-6 py-4">
              <h2 className="text-sm font-semibold text-white">
                {editingId ? 'Edit Customer' : 'Add Customer'}
              </h2>
              <button onClick={() => setModalOpen(false)} aria-label="Close modal" className="text-neutral-400 hover:text-white">
                <X className="h-4 w-4" />
              </button>
            </div>
            <form onSubmit={handleSubmit} className="space-y-4 p-6 text-xs">
              {error && (
                <div className="border border-red-900/60 bg-red-950/30 px-3 py-2 text-red-300">{error}</div>
              )}
              <div className="grid grid-cols-2 gap-4">
                <label className="block">
                  <span className="mb-1 block text-neutral-400">Customer ID *</span>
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
              </div>
              {workspace.coordinateMode === 'geo' ? (
                <div className="space-y-3">
                  <div>
                    <span className="mb-1 block text-neutral-400">Address Lookup (OpenStreetMap Nominatim)</span>
                    <AddressSearchInput
                      compact
                      placeholder="Search delivery address, street, or city…"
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
                  <span className="mb-1 block text-neutral-400">Demand *</span>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={form.demand}
                    onChange={(e) => setForm({ ...form, demand: e.target.value })}
                    className="w-full border border-neutral-700 bg-[#0a0a0a] px-3 py-2 font-mono text-white focus:border-white focus:outline-none"
                    required
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-neutral-400">Priority</span>
                  <select
                    value={form.priority}
                    onChange={(e) => setForm({ ...form, priority: e.target.value as PriorityLevel })}
                    className="w-full border border-neutral-700 bg-[#0a0a0a] px-3 py-2 text-white focus:border-white focus:outline-none"
                  >
                    <option value="standard">Standard</option>
                    <option value="high">High</option>
                    <option value="critical">Critical</option>
                  </select>
                </label>
              </div>
              <div className="grid grid-cols-3 gap-4">
                <label className="block">
                  <span className="mb-1 block text-neutral-400">Window Start</span>
                  <input
                    type="time"
                    value={form.timeWindowStart}
                    onChange={(e) => setForm({ ...form, timeWindowStart: e.target.value })}
                    className="w-full border border-neutral-700 bg-[#0a0a0a] px-2.5 py-2 font-mono text-white focus:border-white focus:outline-none"
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-neutral-400">Window End</span>
                  <input
                    type="time"
                    value={form.timeWindowEnd}
                    onChange={(e) => setForm({ ...form, timeWindowEnd: e.target.value })}
                    className="w-full border border-neutral-700 bg-[#0a0a0a] px-2.5 py-2 font-mono text-white focus:border-white focus:outline-none"
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-neutral-400">Service Min</span>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    placeholder="0"
                    value={form.serviceDurationMin}
                    onChange={(e) => setForm({ ...form, serviceDurationMin: e.target.value })}
                    className="w-full border border-neutral-700 bg-[#0a0a0a] px-2.5 py-2 font-mono text-white placeholder:text-neutral-600 focus:border-white focus:outline-none"
                  />
                </label>
              </div>
              <div>
                <span className="mb-1.5 block text-neutral-400">
                  Eligible Depots (leave empty to allow any active depot)
                </span>
                <div className="flex flex-wrap gap-2">
                  {depots.map((d) => {
                    const selected = form.eligibleDepots.includes(d.code);
                    return (
                      <button
                        type="button"
                        key={d.id}
                        onClick={() => toggleEligibleDepot(d.code)}
                        className={`border px-2.5 py-1 font-mono transition ${
                          selected
                            ? 'border-white bg-white text-black'
                            : 'border-neutral-700 bg-[#0a0a0a] text-neutral-300 hover:border-neutral-500'
                        }`}
                      >
                        {d.code}
                      </button>
                    );
                  })}
                </div>
              </div>
              <label className="block">
                <span className="mb-1 block text-neutral-400">Address / Note</span>
                <input
                  value={form.address}
                  onChange={(e) => setForm({ ...form, address: e.target.value })}
                  className="w-full border border-neutral-700 bg-[#0a0a0a] px-3 py-2 text-white focus:border-white focus:outline-none"
                />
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
                  {editingId ? 'Save Changes' : 'Create Customer'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Import Preview Modal */}
      {importPreview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
          <div className="w-full max-w-lg border border-neutral-700 bg-[#111111]">
            <div className="flex items-center justify-between border-b border-neutral-800 px-6 py-4">
              <h2 className="text-sm font-semibold text-white">Confirm Dataset Import</h2>
              <button onClick={() => setImportPreview(null)} className="text-neutral-400 hover:text-white">
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-4 p-6 text-xs">
              <div className="grid grid-cols-3 gap-3 border border-neutral-800 bg-[#0a0a0a] p-4 font-mono">
                <div>
                  <div className="text-neutral-500">Depots</div>
                  <div className="mt-1 text-lg font-semibold text-white tabular">{importPreview.depots.length}</div>
                </div>
                <div>
                  <div className="text-neutral-500">Customers</div>
                  <div className="mt-1 text-lg font-semibold text-white tabular">{importPreview.customers.length}</div>
                </div>
                <div>
                  <div className="text-neutral-500">Detected Mode</div>
                  <div className="mt-1 text-sm font-semibold uppercase text-white">
                    {importPreview.detectedMode}
                  </div>
                </div>
              </div>
              {importPreview.warnings.length > 0 && (
                <div className="max-h-36 overflow-y-auto border border-amber-900/50 bg-amber-950/20 p-3 text-amber-200">
                  <div className="mb-1 font-semibold">Parser Warnings ({importPreview.warnings.length})</div>
                  <ul className="list-disc space-y-1 pl-4 text-[11px]">
                    {importPreview.warnings.slice(0, 12).map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                </div>
              )}
              <p className="text-neutral-400">
                Importing will replace the current workspace&rsquo;s depots, vehicles, and customers with this validated dataset.
              </p>
              <div className="flex justify-end gap-2 border-t border-neutral-800 pt-4">
                <button
                  onClick={() => setImportPreview(null)}
                  className="border border-neutral-700 px-4 py-2 text-neutral-300 hover:bg-neutral-800"
                >
                  Cancel
                </button>
                <button
                  onClick={() => {
                    onImportDataset(importPreview);
                    setImportPreview(null);
                  }}
                  className="bg-white px-4 py-2 font-semibold text-black hover:bg-neutral-200"
                >
                  Replace & Import Dataset
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
