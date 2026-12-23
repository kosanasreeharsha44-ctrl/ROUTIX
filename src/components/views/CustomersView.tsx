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

const inputCls =
  'w-full rounded-lg border border-zinc-800 bg-zinc-950 px-3 py-2 text-zinc-100 placeholder:text-zinc-600 transition focus:border-zinc-500 focus:outline-none';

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
      setError('Code and name are required.');
      return;
    }
    if (customers.some((c) => c.code.toLowerCase() === code.toLowerCase() && c.id !== editingId)) {
      setError(`Code "${code}" already exists.`);
      return;
    }
    if (!Number.isFinite(demand) || demand < 0) {
      setError('Demand must be non-negative.');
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
        setError('Valid lat (-90..90) and lng (-180..180) required.');
        return;
      }
      x = lng;
      y = lat;
    } else if (!Number.isFinite(x) || !Number.isFinite(y)) {
      setError('X and Y must be valid numbers.');
      return;
    }

    const svcMin = form.serviceDurationMin.trim() ? Number(form.serviceDurationMin) : undefined;
    if (svcMin !== undefined && (!Number.isFinite(svcMin) || svcMin < 0)) {
      setError('Service duration must be non-negative.');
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
    <div className="space-y-4">
      {!embedded && (
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
          <h1 className="text-xl font-semibold tracking-tight text-zinc-50">Customers</h1>
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept=".json,.csv,.xlsx,.xls"
              onChange={handleFileChange}
              className="hidden"
            />
            <button
              onClick={() => fileInputRef.current?.click()}
              className="flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900/60 px-3 py-1.5 text-xs font-medium text-zinc-200 transition hover:border-zinc-700 hover:bg-zinc-800/70 whitespace-nowrap"
            >
              <Upload className="h-3.5 w-3.5" />
              Import
            </button>
            <button
              onClick={() => exportDatasetCsv(depots, customers)}
              className="flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900/60 px-3 py-1.5 text-xs font-medium text-zinc-300 transition hover:border-zinc-700 hover:bg-zinc-800/70 whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" />
              CSV
            </button>
            <button
              onClick={() => exportDatasetJson(workspace, depots, vehicles, customers)}
              className="flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900/60 px-3 py-1.5 text-xs font-medium text-zinc-300 transition hover:border-zinc-700 hover:bg-zinc-800/70 whitespace-nowrap"
            >
              <Download className="h-3.5 w-3.5" />
              JSON
            </button>
            <button
              onClick={openCreate}
              className="flex items-center gap-1.5 rounded-lg bg-zinc-100 px-3.5 py-1.5 text-xs font-semibold text-zinc-950 transition hover:bg-white whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Stop
            </button>
          </div>
        </div>
      )}

      {importError && (
        <div className="flex items-center justify-between rounded-xl border border-red-900/60 bg-red-950/20 px-4 py-3 text-xs text-red-300">
          <span>{importError}</span>
          <button onClick={() => setImportError('')} className="hover:text-zinc-100">
            <X className="h-3.5 w-3.5" />
          </button>
        </div>
      )}

      {overCapCount > 0 && (
        <div className="flex items-center gap-2.5 rounded-xl border border-amber-900/60 bg-amber-950/20 px-4 py-3 text-xs text-amber-300">
          <AlertTriangle className="h-4 w-4 shrink-0" />
          <span>
            {overCapCount} stop{overCapCount === 1 ? '' : 's'} exceed max vehicle capacity ({maxDepotCap}).
          </span>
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
              placeholder="Search stops…"
              className="w-full rounded-lg border border-zinc-800/80 bg-[#101013] py-1.5 pl-9 pr-3 text-xs text-zinc-100 placeholder:text-zinc-500 transition focus:border-zinc-600 focus:outline-none"
            />
          </div>
          <div className="inline-flex items-center gap-0.5 rounded-lg border border-zinc-800/80 bg-[#101013] p-0.5">
            {(['all', 'standard', 'high', 'critical'] as const).map((p) => (
              <button
                key={p}
                onClick={() => setPriorityFilter(p)}
                className={`rounded-md px-2.5 py-1 text-xs font-medium capitalize transition whitespace-nowrap ${
                  priorityFilter === p
                    ? 'bg-zinc-100 text-zinc-950'
                    : 'text-zinc-400 hover:text-zinc-100'
                }`}
              >
                {p}
              </button>
            ))}
          </div>
        </div>
        <div className="flex items-center gap-3">
          <span className="font-mono text-xs text-zinc-500 tabular whitespace-nowrap">
            {filtered.length} stops · {totalDemand.toLocaleString()} demand
          </span>
          {embedded && (
            <button
              onClick={openCreate}
              className="flex shrink-0 items-center gap-1.5 rounded-lg bg-zinc-100 px-3.5 py-1.5 text-xs font-semibold text-zinc-950 transition hover:bg-white whitespace-nowrap"
            >
              <Plus className="h-3.5 w-3.5" />
              Add Stop
            </button>
          )}
        </div>
      </div>

      {/* Table */}
      <div className="overflow-hidden rounded-xl border border-zinc-800/80 bg-[#101013]">
        {filtered.length === 0 ? (
          <div className="px-6 py-12 text-center text-xs text-zinc-500">
            No stops found.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead>
                <tr className="border-b border-zinc-800/70 text-[11px] text-zinc-500">
                  <th className="px-5 py-3 font-medium">Code</th>
                  <th className="px-4 py-3 font-medium">Name</th>
                  <th className="px-4 py-3 font-medium">
                    {workspace.coordinateMode === 'geo' ? 'Coordinates' : 'X, Y'}
                  </th>
                  <th className="px-4 py-3 text-right font-medium">Demand</th>
                  <th className="px-4 py-3 font-medium">Window</th>
                  <th className="px-4 py-3 font-medium">Depots</th>
                  <th className="px-4 py-3 font-medium">Priority</th>
                  <th className="px-5 py-3 text-right font-medium">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-zinc-800/50">
                {filtered.map((c) => {
                  const exceedsCap = maxDepotCap > 0 && c.demand > maxDepotCap;
                  const windowLabel =
                    c.timeWindowStart || c.timeWindowEnd
                      ? `${c.timeWindowStart ?? '—'}–${c.timeWindowEnd ?? '—'}`
                      : '—';
                  return (
                    <tr key={c.id} className="transition hover:bg-zinc-800/30">
                      <td className="px-5 py-2.5 font-mono font-medium text-zinc-100">{c.code}</td>
                      <td className="px-4 py-2.5 text-zinc-200">
                        <div>{c.name}</div>
                        {c.address && <div className="max-w-[240px] truncate text-[11px] text-zinc-500">{c.address}</div>}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-zinc-400 tabular whitespace-nowrap">
                        {workspace.coordinateMode === 'geo'
                          ? `${(c.lat ?? c.y).toFixed(4)}, ${(c.lng ?? c.x).toFixed(4)}`
                          : `${c.x}, ${c.y}`}
                      </td>
                      <td
                        className={`px-4 py-2.5 text-right font-mono tabular ${
                          exceedsCap ? 'font-semibold text-red-400' : 'text-zinc-100'
                        }`}
                      >
                        {c.demand}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-zinc-400 tabular whitespace-nowrap">
                        {windowLabel}
                      </td>
                      <td className="px-4 py-2.5 font-mono text-zinc-400 whitespace-nowrap">
                        {c.eligibleDepots.length > 0 ? c.eligibleDepots.join(', ') : 'Any'}
                      </td>
                      <td
                        className={`px-4 py-2.5 capitalize ${
                          c.priority === 'critical'
                            ? 'text-red-400'
                            : c.priority === 'high'
                              ? 'text-amber-300'
                              : 'text-zinc-400'
                        }`}
                      >
                        {c.priority}
                      </td>
                      <td className="px-5 py-2.5 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            onClick={() => openEdit(c)}
                            aria-label={`Edit customer ${c.code}`}
                            className="rounded-md p-1.5 text-zinc-400 transition hover:bg-zinc-800 hover:text-zinc-100"
                          >
                            <Pencil className="h-3.5 w-3.5" />
                          </button>
                          <button
                            onClick={() => onDeleteCustomer(c.id)}
                            aria-label={`Delete customer ${c.code}`}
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
          <div className="max-h-[92vh] w-full max-w-lg overflow-y-auto rounded-xl border border-zinc-800 bg-[#111114] shadow-2xl">
            <div className="flex items-center justify-between border-b border-zinc-800/80 px-5 py-4">
              <h2 className="text-sm font-semibold text-zinc-100">
                {editingId ? 'Edit Stop' : 'Add Stop'}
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
              {workspace.coordinateMode === 'geo' ? (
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
                  <span className="mb-1 block text-zinc-400">Demand *</span>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={form.demand}
                    onChange={(e) => setForm({ ...form, demand: e.target.value })}
                    className={`${inputCls} font-mono`}
                    required
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-zinc-400">Priority</span>
                  <select
                    value={form.priority}
                    onChange={(e) => setForm({ ...form, priority: e.target.value as PriorityLevel })}
                    className={inputCls}
                  >
                    <option value="standard">Standard</option>
                    <option value="high">High</option>
                    <option value="critical">Critical</option>
                  </select>
                </label>
              </div>
              <div className="grid grid-cols-3 gap-3">
                <label className="block">
                  <span className="mb-1 block text-zinc-400">Start</span>
                  <input
                    type="time"
                    value={form.timeWindowStart}
                    onChange={(e) => setForm({ ...form, timeWindowStart: e.target.value })}
                    className={`${inputCls} px-2.5 font-mono`}
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-zinc-400">End</span>
                  <input
                    type="time"
                    value={form.timeWindowEnd}
                    onChange={(e) => setForm({ ...form, timeWindowEnd: e.target.value })}
                    className={`${inputCls} px-2.5 font-mono`}
                  />
                </label>
                <label className="block">
                  <span className="mb-1 block text-zinc-400">Service (m)</span>
                  <input
                    type="number"
                    min="0"
                    step="1"
                    placeholder="0"
                    value={form.serviceDurationMin}
                    onChange={(e) => setForm({ ...form, serviceDurationMin: e.target.value })}
                    className={`${inputCls} px-2.5 font-mono`}
                  />
                </label>
              </div>
              {depots.length > 0 && (
                <div>
                  <span className="mb-1.5 block text-zinc-400">Eligible Depots</span>
                  <div className="flex flex-wrap gap-1.5">
                    {depots.map((d) => {
                      const selected = form.eligibleDepots.includes(d.code);
                      return (
                        <button
                          type="button"
                          key={d.id}
                          onClick={() => toggleEligibleDepot(d.code)}
                          className={`rounded-md border px-2.5 py-1 font-mono text-[11px] transition ${
                            selected
                              ? 'border-zinc-100 bg-zinc-100 text-zinc-950'
                              : 'border-zinc-800 bg-zinc-950 text-zinc-400 hover:border-zinc-600 hover:text-zinc-100'
                          }`}
                        >
                          {d.code}
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}
              <label className="block">
                <span className="mb-1 block text-zinc-400">Address / Note</span>
                <input
                  value={form.address}
                  onChange={(e) => setForm({ ...form, address: e.target.value })}
                  className={inputCls}
                />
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

      {/* Import Preview Modal */}
      {importPreview && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-[2px]">
          <div className="w-full max-w-lg rounded-xl border border-zinc-800 bg-[#111114] shadow-2xl">
            <div className="flex items-center justify-between border-b border-zinc-800/80 px-5 py-4">
              <h2 className="text-sm font-semibold text-zinc-100">Confirm Import</h2>
              <button
                onClick={() => setImportPreview(null)}
                className="rounded-lg p-1 text-zinc-400 transition hover:bg-zinc-800 hover:text-zinc-100"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <div className="space-y-4 p-5 text-xs">
              <div className="grid grid-cols-3 divide-x divide-zinc-800/80 overflow-hidden rounded-lg border border-zinc-800/80 bg-zinc-950 font-mono">
                <div className="px-4 py-3">
                  <div className="text-[11px] text-zinc-500">Depots</div>
                  <div className="mt-1 text-lg font-semibold text-zinc-100 tabular">{importPreview.depots.length}</div>
                </div>
                <div className="px-4 py-3">
                  <div className="text-[11px] text-zinc-500">Stops</div>
                  <div className="mt-1 text-lg font-semibold text-zinc-100 tabular">{importPreview.customers.length}</div>
                </div>
                <div className="px-4 py-3">
                  <div className="text-[11px] text-zinc-500">Mode</div>
                  <div className="mt-1 text-sm font-semibold uppercase text-zinc-100">
                    {importPreview.detectedMode}
                  </div>
                </div>
              </div>
              {importPreview.warnings.length > 0 && (
                <div className="max-h-36 overflow-y-auto rounded-lg border border-amber-900/50 bg-amber-950/20 p-3 text-amber-200">
                  <div className="mb-1 font-medium">Warnings ({importPreview.warnings.length})</div>
                  <ul className="list-disc space-y-1 pl-4 text-[11px]">
                    {importPreview.warnings.slice(0, 12).map((w, i) => (
                      <li key={i}>{w}</li>
                    ))}
                  </ul>
                </div>
              )}
              <p className="text-zinc-400">
                This will replace depots, vehicles, and stops in the current workspace.
              </p>
              <div className="flex justify-end gap-2 border-t border-zinc-800/80 pt-4">
                <button
                  onClick={() => setImportPreview(null)}
                  className="rounded-lg border border-zinc-800 px-4 py-2 text-zinc-300 transition hover:bg-zinc-800/70"
                >
                  Cancel
                </button>
                <button
                  onClick={() => {
                    onImportDataset(importPreview);
                    setImportPreview(null);
                  }}
                  className="rounded-lg bg-zinc-100 px-4 py-2 font-semibold text-zinc-950 transition hover:bg-white"
                >
                  Replace &amp; Import
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
