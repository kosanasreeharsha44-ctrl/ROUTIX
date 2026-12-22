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
        `Imported dataset: ${parsed.depots.length} depot(s), ${parsed.vehicles.length} vehicle(s), ${parsed.customers.length} customer(s).${
          parsed.warnings.length > 0 ? ` (${parsed.warnings.length} row warning(s) skipped.)` : ''
        }`,
      );
    } catch (err) {
      setImportError(err instanceof Error ? err.message : 'Failed to parse unified dataset.');
    }
  };

  const tabs: { id: InputTab; label: string; count: number; icon: typeof MapPin }[] = [
    { id: 'depots', label: 'A. Depots', count: depots.length, icon: MapPin },
    { id: 'vehicles', label: 'B. Vehicles', count: vehicles.length, icon: Truck },
    { id: 'customers', label: 'C. Customers & Deliveries', count: customers.length, icon: Users },
  ];

  return (
    <div className="space-y-6">
      {/* Page Header */}
      <div className="flex flex-col justify-between gap-4 border-b border-neutral-800 pb-5 sm:flex-row sm:items-end">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-white">
            Input Data Management
          </h1>
          <p className="mt-1 text-sm text-neutral-400">
            Manage depots, vehicles, and delivery locations manually or via validated CSV, Excel, and JSON imports.
          </p>
        </div>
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
            className="flex items-center gap-2 border border-neutral-700 px-3.5 py-2 text-xs font-medium text-neutral-200 transition hover:bg-neutral-900 whitespace-nowrap"
          >
            <Upload className="h-3.5 w-3.5" />
            Import Full Dataset
          </button>
          <button
            onClick={() => exportDatasetJson(workspace, depots, vehicles, customers)}
            className="flex items-center gap-2 border border-neutral-700 px-3 py-2 text-xs font-medium text-neutral-300 transition hover:bg-neutral-900 whitespace-nowrap"
          >
            <Download className="h-3.5 w-3.5" />
            Export JSON
          </button>
          {onLoadSampleData && (
            <button
              onClick={onLoadSampleData}
              title="Loads optional demonstration dataset separately labeled as SAMPLE DATA"
              className="flex items-center gap-2 border border-dashed border-neutral-600 px-3 py-2 text-xs font-medium text-neutral-300 transition hover:border-white hover:text-white whitespace-nowrap"
            >
              <FlaskConical className="h-3.5 w-3.5" />
              Load SAMPLE DATA
            </button>
          )}
        </div>
      </div>

      {/* Feedback messages */}
      {importError && (
        <div className="flex items-start gap-2.5 border border-red-900/70 bg-red-950/20 px-4 py-3 text-xs text-red-300">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
          <span>{importError}</span>
        </div>
      )}
      {importSuccess && (
        <div className="border border-neutral-700 bg-neutral-900/70 px-4 py-3 text-xs text-neutral-200">
          {importSuccess}
        </div>
      )}

      {/* Segmented Section Tabs + Per-Entity Upload / Export Bar */}
      <div className="flex flex-col justify-between gap-3 border-b border-neutral-800 pb-3 lg:flex-row lg:items-center">
        <div className="flex flex-wrap gap-1 border border-neutral-800 bg-[#0d0d0d] p-1">
          {tabs.map((tab) => {
            const Icon = tab.icon;
            const active = activeTab === tab.id;
            return (
              <button
                key={tab.id}
                onClick={() => setActiveTab(tab.id)}
                className={`flex items-center gap-2 px-3.5 py-2 text-xs font-medium transition whitespace-nowrap ${
                  active
                    ? 'bg-white text-black'
                    : 'text-neutral-400 hover:bg-neutral-900 hover:text-white'
                }`}
              >
                <Icon className="h-3.5 w-3.5 shrink-0" />
                <span>{tab.label}</span>
                <span
                  className={`font-mono text-[11px] tabular ${
                    active ? 'text-neutral-700' : 'text-neutral-500'
                  }`}
                >
                  ({tab.count})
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
                className="flex items-center gap-1.5 border border-neutral-700 px-3 py-1.5 text-xs font-medium text-neutral-200 transition hover:bg-neutral-900 whitespace-nowrap"
              >
                <Upload className="h-3.5 w-3.5" />
                Import Depots (CSV / Excel / JSON)
              </button>
              <button
                onClick={() => exportDepotsCsv(depots)}
                disabled={depots.length === 0}
                className="flex items-center gap-1.5 border border-neutral-800 px-3 py-1.5 text-xs text-neutral-400 transition hover:text-white disabled:opacity-40 whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5" />
                Export CSV
              </button>
            </>
          )}

          {activeTab === 'vehicles' && (
            <>
              <button
                onClick={() => vehicleFileRef.current?.click()}
                className="flex items-center gap-1.5 border border-neutral-700 px-3 py-1.5 text-xs font-medium text-neutral-200 transition hover:bg-neutral-900 whitespace-nowrap"
              >
                <Upload className="h-3.5 w-3.5" />
                Import Vehicles (CSV / Excel / JSON)
              </button>
              <button
                onClick={() => exportVehiclesCsv(vehicles)}
                disabled={vehicles.length === 0}
                className="flex items-center gap-1.5 border border-neutral-800 px-3 py-1.5 text-xs text-neutral-400 transition hover:text-white disabled:opacity-40 whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5" />
                Export CSV
              </button>
            </>
          )}

          {activeTab === 'customers' && (
            <>
              <button
                onClick={() => customerFileRef.current?.click()}
                className="flex items-center gap-1.5 border border-neutral-700 px-3 py-1.5 text-xs font-medium text-neutral-200 transition hover:bg-neutral-900 whitespace-nowrap"
              >
                <Upload className="h-3.5 w-3.5" />
                Import Customers (CSV / Excel / JSON)
              </button>
              <button
                onClick={() => exportCustomersCsv(customers)}
                disabled={customers.length === 0}
                className="flex items-center gap-1.5 border border-neutral-800 px-3 py-1.5 text-xs text-neutral-400 transition hover:text-white disabled:opacity-40 whitespace-nowrap"
              >
                <Download className="h-3.5 w-3.5" />
                Export CSV
              </button>
            </>
          )}
        </div>
      </div>

      {/* Active Section */}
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

      {/* Validated Import Preview Modals */}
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
              `Added ${depotPreview.validItems.length} validated depot(s).${
                depotPreview.invalidRows.length > 0
                  ? ` ${depotPreview.invalidRows.length} invalid row(s) blocked.`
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
              `Added ${vehiclePreview.validItems.length} validated vehicle(s).${
                vehiclePreview.invalidRows.length > 0
                  ? ` ${vehiclePreview.invalidRows.length} invalid row(s) blocked.`
                  : ''
              }`,
            );
            setVehiclePreview(null);
          }}
        />
      )}

      {customerPreview && (
        <ImportPreviewModal
          entityLabel="Customers / Delivery Locations"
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
              `Added ${customerPreview.validItems.length} validated customer(s).${
                customerPreview.invalidRows.length > 0
                  ? ` ${customerPreview.invalidRows.length} invalid row(s) blocked.`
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
