import { useRef, useState, type ChangeEvent } from 'react';
import {
  AlertTriangle,
  Download,
  FlaskConical,
  MapPin,
  Truck,
  Upload,
  Users,
} from 'lucide-react';
import {
  exportCustomersCsv,
  exportDatasetJson,
  exportDepotsCsv,
  exportVehiclesCsv,
  parseCustomersFile,
  parseDepotsFile,
  parseImportedFile,
  parseVehiclesFile,
  type EntityImportPreview,
  type ParsedDataset,
} from '../../lib/io.ts';
import type {
  Customer,
  Depot,
  Vehicle,
  Workspace,
} from '../../types/routix.ts';
import { ImportPreviewModal } from '../ImportPreviewModal.tsx';
import { CustomersView } from './CustomersView.tsx';
import { DepotsView } from './DepotsView.tsx';
import { VehiclesView } from './VehiclesView.tsx';

type InputTab = 'depots' | 'vehicles' | 'customers';

interface InputsViewProps {
  workspace: Workspace;
  depots: Depot[];
  vehicles: Vehicle[];
  customers: Customer[];
  onAddDepot: (d: Depot) => void;
  onUpdateDepot: (d: Depot) => void;
  onDeleteDepot: (id: string) => void;
  onBulkAddDepots: (items: Depot[]) => void;
  onAddVehicle: (v: Vehicle) => void;
  onUpdateVehicle: (v: Vehicle) => void;
  onDeleteVehicle: (id: string) => void;
  onBulkAddVehicles: (items: Vehicle[]) => void;
  onSyncVehiclesFromDepots: () => void;
  onAddCustomer: (c: Customer) => void;
  onUpdateCustomer: (c: Customer) => void;
  onDeleteCustomer: (id: string) => void;
  onBulkAddCustomers: (items: Customer[]) => void;
  onImportDataset: (data: ParsedDataset) => void;
  onLoadSampleData?: () => void;
}

export function InputsView({
  workspace,
  depots,
  vehicles,
  customers,
  onAddDepot,
  onUpdateDepot,
  onDeleteDepot,
  onBulkAddDepots,
  onAddVehicle,
  onUpdateVehicle,
  onDeleteVehicle,
  onBulkAddVehicles,
  onSyncVehiclesFromDepots,
  onAddCustomer,
  onUpdateCustomer,
  onDeleteCustomer,
  onBulkAddCustomers,
  onImportDataset,
  onLoadSampleData,
}: InputsViewProps) {
  const [activeTab, setActiveTab] = useState<InputTab>('depots');
  const [importError, setImportError] = useState('');
  const [importSuccess, setImportSuccess] = useState('');

  const depotFileRef = useRef<HTMLInputElement | null>(null);
  const vehicleFileRef = useRef<HTMLInputElement | null>(null);
  const customerFileRef = useRef<HTMLInputElement | null>(null);
  const unifiedFileRef = useRef<HTMLInputElement | null>(null);

  const [depotPreview, setDepotPreview] = useState<EntityImportPreview<Depot> | null>(null);
  const [vehiclePreview, setVehiclePreview] = useState<EntityImportPreview<Vehicle> | null>(null);
  const [customerPreview, setCustomerPreview] = useState<EntityImportPreview<Customer> | null>(null);

  const handleDepotFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImportError('');
    setImportSuccess('');
    try {
      const preview = await parseDepotsFile(
        file,
        depots.map((d) => d.code),
      );
      setDepotPreview(preview);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Failed to parse depot file.');
    }
  };

  const handleVehicleFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImportError('');
    setImportSuccess('');
    try {
      const preview = await parseVehiclesFile(
        file,
        vehicles.map((v) => v.code),
        depots.map((d) => d.code),
      );
      setVehiclePreview(preview);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Failed to parse vehicle file.');
    }
  };

  const handleCustomerFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImportError('');
    setImportSuccess('');
    try {
      const preview = await parseCustomersFile(
        file,
        customers.map((c) => c.code),
        depots.map((d) => d.code),
      );
      setCustomerPreview(preview);
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Failed to parse customer file.');
    }
  };

  const handleUnifiedFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setImportError('');
    setImportSuccess('');
    try {
      const parsed = await parseImportedFile(file);
      onImportDataset(parsed);
      setImportSuccess(
        `Imported ${parsed.depots.length} depots, ${parsed.vehicles.length} vehicles, ${parsed.customers.length} stops.${
          parsed.warnings.length > 0 ? ` (${parsed.warnings.length} skipped)` : ''
        }`,
      );
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Failed to parse dataset.');
    }
  };

  const tabs: { id: InputTab; label: string; count: number; icon: typeof MapPin }[] = [
    { id: 'depots', label: 'Depots', count: depots.length, icon: MapPin },
    { id: 'vehicles', label: 'Vehicles', count: vehicles.length, icon: Truck },
    { id: 'customers', label: 'Customers', count: customers.length, icon: Users },
  ];

  return (
    <div className="space-y-6">
      <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-center">
        <h1 className="text-xl font-semibold tracking-tight text-zinc-50">Data</h1>
        <div className="flex shrink-0 flex-wrap items-center gap-2">
          <input
            ref={unifiedFileRef}
            type="file"
            accept=".json,.csv,.xlsx,.xls"
            onChange={handleUnifiedFile}
            className="hidden"
          />
          <button
            onClick={() => unifiedFileRef.current?.click()}
            className="flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900/60 px-3 py-1.5 text-xs font-medium text-zinc-200 transition hover:border-zinc-700 hover:bg-zinc-800/70 whitespace-nowrap"
          >
            <Upload className="h-3.5 w-3.5" />
            Import Dataset
          </button>
          <button
            onClick={() => exportDatasetJson(workspace, depots, vehicles, customers)}
            className="flex items-center gap-1.5 rounded-lg border border-zinc-800 bg-zinc-900/60 px-3 py-1.5 text-xs font-medium text-zinc-300 transition hover:border-zinc-700 hover:bg-zinc-800/70 hover:text-zinc-100 whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" />
            Export JSON
          </button>
          {onLoadSampleData && (
            <button
              onClick={onLoadSampleData}
              title="Load sample dataset"
              className="flex items-center gap-1.5 rounded-lg border border-dashed border-zinc-700 px-3 py-1.5 text-xs font-medium text-zinc-400 transition hover:border-zinc-500 hover:text-zinc-100 whitespace-nowrap"
            >
              <FlaskConical className="h-3.5 w-3.5" />
              Sample
            </button>
          )}
        </div>
      </div>

      {importError && (
        <div className="flex items-start gap-2.5 rounded-xl border border-red-900/60 bg-red-950/20 px-4 py-3 text-xs text-red-300">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{importError}</span>
        </div>
      )}
      {importSuccess && (
        <div className="rounded-xl border border-zinc-800 bg-zinc-900/70 px-4 py-3 text-xs text-zinc-200">
          {importSuccess}
        </div>
      )}

      {/* Segmented tabs + entity CSV controls */}
      <div className="flex flex-col justify-between gap-3 sm:flex-row sm:items-center">
        <div className="inline-flex flex-wrap gap-1 rounded-lg border border-zinc-800/80 bg-[#101013] p-1">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-medium transition whitespace-nowrap ${
                  active
                    ? 'bg-zinc-100 text-zinc-950'
                    : 'text-zinc-400 hover:bg-zinc-800/60 hover:text-zinc-100'
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                <span>{tab.label}</span>
                <span
                  className={`font-mono text-[11px] tabular ${
                    active ? 'text-zinc-600' : 'text-zinc-500'
                  }`}
                >
                  {tab.count}
                </span>
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={depotFileRef}
            type="file"
            accept=".csv,.xlsx,.xls,.json"
            onChange={handleDepotFile}
            className="hidden"
          />
          <input
            ref={vehicleFileRef}
            type="file"
            accept=".csv,.xlsx,.xls,.json"
            onChange={handleVehicleFile}
            className="hidden"
          />
          <input
            ref={customerFileRef}
            type="file"
            accept=".csv,.xlsx,.xls,.json"
            onChange={handleCustomerFile}
            className="hidden"
          />

          {activeTab === 'depots' && (
            <>
              <button
                onClick={() => depotFileRef.current?.click()}
                className="flex items-center gap-1.5 rounded-lg border border-zinc-800 px-3 py-1.5 text-xs font-medium text-zinc-300 transition hover:border-zinc-700 hover:bg-zinc-800/60 hover:text-zinc-100 whitespace-nowrap"
              >
                <Upload className="h-3.5 w-3.5" />
                Import CSV
              </button>
              <button
                onClick={() => exportDepotsCsv(depots)}
                disabled={depots.length === 0}
                className="flex items-center gap-1.5 rounded-lg border border-zinc-800/80 px-3 py-1.5 text-xs text-zinc-400 transition hover:text-zinc-100 disabled:opacity-40 whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5" />
                Export
              </button>
            </>
          )}

          {activeTab === 'vehicles' && (
            <>
              <button
                onClick={() => vehicleFileRef.current?.click()}
                className="flex items-center gap-1.5 rounded-lg border border-zinc-800 px-3 py-1.5 text-xs font-medium text-zinc-300 transition hover:border-zinc-700 hover:bg-zinc-800/60 hover:text-zinc-100 whitespace-nowrap"
              >
                <Upload className="h-3.5 w-3.5" />
                Import CSV
              </button>
              <button
                onClick={() => exportVehiclesCsv(vehicles)}
                disabled={vehicles.length === 0}
                className="flex items-center gap-1.5 rounded-lg border border-zinc-800/80 px-3 py-1.5 text-xs text-zinc-400 transition hover:text-zinc-100 disabled:opacity-40 whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5" />
                Export
              </button>
            </>
          )}

          {activeTab === 'customers' && (
            <>
              <button
                onClick={() => customerFileRef.current?.click()}
                className="flex items-center gap-1.5 rounded-lg border border-zinc-800 px-3 py-1.5 text-xs font-medium text-zinc-300 transition hover:border-zinc-700 hover:bg-zinc-800/60 hover:text-zinc-100 whitespace-nowrap"
              >
                <Upload className="h-3.5 w-3.5" />
                Import CSV
              </button>
              <button
                onClick={() => exportCustomersCsv(customers)}
                disabled={customers.length === 0}
                className="flex items-center gap-1.5 rounded-lg border border-zinc-800/80 px-3 py-1.5 text-xs text-zinc-400 transition hover:text-zinc-100 disabled:opacity-40 whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5" />
                Export
              </button>
            </>
          )}
        </div>
      </div>

      {activeTab === 'depots' && (
        <DepotsView
          depots={depots}
          coordinateMode={workspace.coordinateMode}
          embedded
          onAddDepot={onAddDepot}
          onUpdateDepot={onUpdateDepot}
          onDeleteDepot={onDeleteDepot}
        />
      )}

      {activeTab === 'vehicles' && (
        <VehiclesView
          depots={depots}
          vehicles={vehicles}
          distanceUnit={workspace.distanceUnit}
          defaultCostPerUnit={workspace.costPerUnit}
          defaultFixedCost={workspace.fixedVehicleCost}
          embedded
          onAddVehicle={onAddVehicle}
          onUpdateVehicle={onUpdateVehicle}
          onDeleteVehicle={onDeleteVehicle}
          onSyncFromDepots={onSyncVehiclesFromDepots}
        />
      )}

      {activeTab === 'customers' && (
        <CustomersView
          workspace={workspace}
          depots={depots}
          vehicles={vehicles}
          customers={customers}
          embedded
          onAddCustomer={onAddCustomer}
          onUpdateCustomer={onUpdateCustomer}
          onDeleteCustomer={onDeleteCustomer}
          onImportDataset={onImportDataset}
        />
      )}

      {depotPreview && (
        <ImportPreviewModal
          entityLabel="Depots"
          preview={depotPreview}
          columns={[
            { label: 'ID', render: (d) => d.code },
            { label: 'Name', render: (d) => d.name },
            { label: 'Coords', render: (d) => (d.lat != null ? `${d.lat.toFixed(4)}, ${d.lng?.toFixed(4)}` : `${d.x}, ${d.y}`) },
            { label: 'Vehicles', render: (d) => String(d.vehicles) },
            { label: 'Cap/Veh', render: (d) => String(d.capacity) },
            { label: 'Hours', render: (d) => (d.operatingHoursStart || d.operatingHoursEnd ? `${d.operatingHoursStart ?? '—'}–${d.operatingHoursEnd ?? '—'}` : '—') },
          ]}
          onCancel={() => setDepotPreview(null)}
          onConfirm={() => {
            onBulkAddDepots(depotPreview.validItems);
            setImportSuccess(
              `Added ${depotPreview.validItems.length} depots.${
                depotPreview.invalidRows.length > 0
                  ? ` ${depotPreview.invalidRows.length} invalid skipped.`
                  : ''
              }`,
            );
            setDepotPreview(null);
          }}
        />
      )}

      {vehiclePreview && (
        <ImportPreviewModal
          entityLabel="Vehicles"
          preview={vehiclePreview}
          columns={[
            { label: 'ID', render: (v) => v.code },
            { label: 'Type', render: (v) => v.vehicleType ?? '—' },
            { label: 'Depot', render: (v) => v.depotCode },
            { label: 'Capacity', render: (v) => String(v.capacity) },
            { label: 'Cost/Unit', render: (v) => String(v.costPerUnit) },
            { label: 'Fixed', render: (v) => String(v.fixedCost) },
            { label: 'Active', render: (v) => (v.active ? 'Yes' : 'No') },
          ]}
          onCancel={() => setVehiclePreview(null)}
          onConfirm={() => {
            onBulkAddVehicles(vehiclePreview.validItems);
            setImportSuccess(
              `Added ${vehiclePreview.validItems.length} vehicles.${
                vehiclePreview.invalidRows.length > 0
                  ? ` ${vehiclePreview.invalidRows.length} invalid skipped.`
                  : ''
              }`,
            );
            setVehiclePreview(null);
          }}
        />
      )}

      {customerPreview && (
        <ImportPreviewModal
          entityLabel="Customers"
          preview={customerPreview}
          columns={[
            { label: 'ID', render: (c) => c.code },
            { label: 'Name', render: (c) => c.name },
            { label: 'Coords', render: (c) => (c.lat != null ? `${c.lat.toFixed(4)}, ${c.lng?.toFixed(4)}` : `${c.x}, ${c.y}`) },
            { label: 'Demand', render: (c) => String(c.demand) },
            { label: 'Time Window', render: (c) => (c.timeWindowStart || c.timeWindowEnd ? `${c.timeWindowStart ?? '—'}–${c.timeWindowEnd ?? '—'}` : '—') },
            { label: 'Service (m)', render: (c) => (c.serviceDurationMin != null ? String(c.serviceDurationMin) : '—') },
            { label: 'Priority', render: (c) => c.priority },
          ]}
          onCancel={() => setCustomerPreview(null)}
          onConfirm={() => {
            onBulkAddCustomers(customerPreview.validItems);
            setImportSuccess(
              `Added ${customerPreview.validItems.length} stops.${
                customerPreview.invalidRows.length > 0
                  ? ` ${customerPreview.invalidRows.length} invalid skipped.`
                  : ''
              }`,
            );
            setCustomerPreview(null);
          }}
        />
      )}
    </div>
  );
}
