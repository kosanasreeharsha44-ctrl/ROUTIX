import Papa from 'papaparse';
import * as XLSX from 'xlsx';
import type {
  CoordinateMode,
  Customer,
  Depot,
  OptimizationRun,
  PriorityLevel,
  Vehicle,
  Workspace,
} from '../types/routix.ts';

export interface ParsedDataset {
  depots: Depot[];
  customers: Customer[];
  vehicles: Vehicle[];
  detectedMode: CoordinateMode;
  warnings: string[];
  invalidRows?: ImportValidationRow[];
}

export interface ImportValidationRow {
  rowNumber: number;
  code?: string;
  errors: string[];
  raw: Record<string, unknown>;
}

export interface EntityImportPreview<T> {
  fileName: string;
  totalRows: number;
  validItems: T[];
  invalidRows: ImportValidationRow[];
  missingColumns: string[];
  warnings: string[];
  detectedMode?: CoordinateMode;
}

function isValidTimeStr(raw: unknown): boolean {
  if (raw === undefined || raw === null || String(raw).trim() === '') return true;
  return /^([01]?\d|2[0-3]):[0-5]\d$/.test(String(raw).trim());
}

function normalizeTimeStr(raw: unknown): string | undefined {
  if (raw === undefined || raw === null) return undefined;
  const s = String(raw).trim();
  if (!s) return undefined;
  const m = /^(\d{1,2}):(\d{2})$/.exec(s);
  if (!m) return undefined;
  return `${m[1].padStart(2, '0')}:${m[2]}`;
}

async function readTabularRows(file: File, preferredSheet?: string): Promise<Record<string, unknown>[]> {
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.json')) {
    const text = await file.text();
    const json = JSON.parse(text);
    if (Array.isArray(json)) return json as Record<string, unknown>[];
    if (preferredSheet && Array.isArray(json[preferredSheet])) {
      return json[preferredSheet] as Record<string, unknown>[];
    }
    if (Array.isArray(json.data)) return json.data as Record<string, unknown>[];
    if (Array.isArray(json.rows)) return json.rows as Record<string, unknown>[];
    throw new Error(`JSON file must be an array or contain a "${preferredSheet ?? 'data'}" array.`);
  }
  if (lower.endsWith('.csv')) {
    const text = (await file.text()).replace(/^\ufeff/, '');
    const parsed = Papa.parse<Record<string, unknown>>(text, {
      header: true,
      skipEmptyLines: true,
      dynamicTyping: false,
    });
    if (parsed.errors.length > 0 && parsed.data.length === 0) {
      throw new Error(`CSV parse error: ${parsed.errors[0].message}`);
    }
    return parsed.data;
  }
  if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) {
    const buffer = await file.arrayBuffer();
    const wb = XLSX.read(buffer, { type: 'array' });
    const targetName = preferredSheet
      ? wb.SheetNames.find((n) => n.toLowerCase() === preferredSheet.toLowerCase()) ?? wb.SheetNames[0]
      : wb.SheetNames[0];
    return XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[targetName]);
  }
  throw new Error('Unsupported file format. Please upload a .csv, .xlsx, .xls, or .json file.');
}

function normalizeRowKeys(rawRow: Record<string, unknown>): Record<string, unknown> {
  const r: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(rawRow)) {
    r[k.trim().toLowerCase().replace(/\s+/g, '_')] = v;
  }
  return r;
}

function toNum(v: unknown, fallback = NaN): number {
  if (typeof v === 'number') return Number.isFinite(v) ? v : fallback;
  if (typeof v === 'string') {
    const trimmed = v.trim();
    if (!trimmed) return fallback;
    const n = Number(trimmed);
    return Number.isFinite(n) ? n : fallback;
  }
  return fallback;
}

function cleanDepotsList(raw: unknown): string[] {
  if (Array.isArray(raw)) return raw.map((x) => String(x).trim()).filter(Boolean).slice(0, 20);
  if (typeof raw === 'string' && raw.trim()) {
    return raw
      .split(/[|,;]+/)
      .map((s) => s.trim())
      .filter(Boolean)
      .slice(0, 20);
  }
  return [];
}

function normalizePriority(raw: unknown): PriorityLevel {
  const s = String(raw ?? '').trim().toLowerCase();
  if (s === 'critical' || s === 'urgent') return 'critical';
  if (s === 'high') return 'high';
  return 'standard';
}

function rowsToDataset(rows: Record<string, unknown>[]): ParsedDataset {
  const depots: Depot[] = [];
  const customers: Customer[] = [];
  const vehicles: Vehicle[] = [];
  const warnings: string[] = [];
  let hasGeo = false;

  const seenDep = new Set<string>();
  const seenCust = new Set<string>();

  rows.forEach((rawRow, idx) => {
    const r: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(rawRow)) {
      r[k.trim().toLowerCase()] = v;
    }

    const typeVal = String(r.type ?? r.kind ?? r.role ?? 'customer').trim().toLowerCase();
    const code = String(r.id ?? r.code ?? '').trim();
    if (!code) {
      warnings.push(`Row ${idx + 2}: skipped because id/code is missing.`);
      return;
    }

    const latRaw = toNum(r.lat ?? r.latitude);
    const lngRaw = toNum(r.lng ?? r.lon ?? r.longitude);
    const xRaw = toNum(r.x);
    const yRaw = toNum(r.y);
    const isGeoRow = Number.isFinite(latRaw) && Number.isFinite(lngRaw);
    if (isGeoRow) hasGeo = true;

    const x = Number.isFinite(xRaw) ? xRaw : isGeoRow ? lngRaw : NaN;
    const y = Number.isFinite(yRaw) ? yRaw : isGeoRow ? latRaw : NaN;

    if (typeVal === 'vehicle') {
      const depotCode = String(r.depot ?? r.depotcode ?? r.depots ?? '').trim();
      const cap = toNum(r.capacity, 0);
      if (!depotCode || cap < 0) {
        warnings.push(`Row ${idx + 2} (${code}): skipped vehicle with missing depot or invalid capacity.`);
        return;
      }
      const fuelRaw = String(r.fueltype ?? r.fuel_type ?? '').trim().toLowerCase();
      const fuelType = (['diesel', 'petrol', 'cng', 'ev'] as const).includes(fuelRaw as 'diesel')
        ? (fuelRaw as 'diesel' | 'petrol' | 'cng' | 'ev')
        : undefined;
      const mileageRaw = toNum(r.mileage ?? r.mileagekmperunit ?? r.mileage_km_per_unit ?? r.kmpl);
      const driverRouteRaw = toNum(r.drivercostperroute ?? r.driver_cost_per_route);
      const driverKmRaw = toNum(r.drivercostperkm ?? r.driver_cost_per_km);
      const maintKmRaw = toNum(r.maintenancecostperkm ?? r.maintenance_cost_per_km);
      const otherRouteRaw = toNum(r.otherexpenseperroute ?? r.other_expense_per_route);
      const vehType = String(r.vehicletype ?? r.vehicle_type ?? r.type_label ?? '').trim();
      vehicles.push({
        id: `veh-${code.toLowerCase().replace(/[^a-z0-9_-]/g, '-')}-${idx}`,
        code,
        name: String(r.name ?? code).trim(),
        depotCode,
        ...(vehType ? { vehicleType: vehType } : {}),
        capacity: cap,
        costPerUnit: toNum(r.costperunit ?? r.cost_per_unit ?? r.cost, 0),
        fixedCost: toNum(r.fixedcost ?? r.fixed_cost, 0),
        ...(Number.isFinite(toNum(r.maxdistance ?? r.max_distance))
          ? { maxDistance: toNum(r.maxdistance ?? r.max_distance) }
          : {}),
        ...(fuelType ? { fuelType } : {}),
        ...(Number.isFinite(mileageRaw) && mileageRaw > 0 ? { mileageKmPerUnit: mileageRaw } : {}),
        ...(Number.isFinite(driverRouteRaw) && driverRouteRaw >= 0 ? { driverCostPerRoute: driverRouteRaw } : {}),
        ...(Number.isFinite(driverKmRaw) && driverKmRaw >= 0 ? { driverCostPerKm: driverKmRaw } : {}),
        ...(Number.isFinite(maintKmRaw) && maintKmRaw >= 0 ? { maintenanceCostPerKm: maintKmRaw } : {}),
        ...(Number.isFinite(otherRouteRaw) && otherRouteRaw >= 0 ? { otherExpensePerRoute: otherRouteRaw } : {}),
        active: r.active === false || String(r.active ?? '').toLowerCase() === 'false' ? false : true,
      });
      return;
    }

    if (!Number.isFinite(x) || !Number.isFinite(y)) {
      warnings.push(`Row ${idx + 2} (${code}): invalid coordinates.`);
      return;
    }

    if (typeVal === 'depot') {
      if (seenDep.has(code)) {
        warnings.push(`Row ${idx + 2}: duplicate depot id "${code}" skipped.`);
        return;
      }
      seenDep.add(code);
      const vehCount = Math.max(1, Math.floor(toNum(r.vehicles ?? r.fleet, 1)));
      const cap = toNum(r.capacity, 100);
      if (!Number.isFinite(cap) || cap <= 0) {
        warnings.push(`Depot ${code}: invalid capacity, defaulted to 100.`);
      }
      const openTime = normalizeTimeStr(r.operatinghoursstart ?? r.operating_hours_start ?? r.open_time);
      const closeTime = normalizeTimeStr(r.operatinghoursend ?? r.operating_hours_end ?? r.close_time);
      const maxOrdersRaw = toNum(r.maxdailyorders ?? r.max_daily_orders);
      depots.push({
        id: `dep-${code.toLowerCase().replace(/[^a-z0-9_-]/g, '-')}-${idx}`,
        code,
        name: String(r.name ?? `Depot ${code}`).trim(),
        x,
        y,
        ...(isGeoRow ? { lat: latRaw, lng: lngRaw } : {}),
        vehicles: vehCount,
        capacity: Number.isFinite(cap) && cap > 0 ? cap : 100,
        address: String(r.address ?? (isGeoRow ? `${latRaw.toFixed(4)}, ${lngRaw.toFixed(4)}` : `Grid (${x}, ${y})`)),
        ...(openTime ? { operatingHoursStart: openTime } : {}),
        ...(closeTime ? { operatingHoursEnd: closeTime } : {}),
        ...(Number.isFinite(maxOrdersRaw) && maxOrdersRaw > 0 ? { maxDailyOrders: Math.floor(maxOrdersRaw) } : {}),
        active: r.active === false || String(r.active ?? '').toLowerCase() === 'false' ? false : true,
      });
    } else {
      if (seenCust.has(code)) {
        warnings.push(`Row ${idx + 2}: duplicate customer id "${code}" skipped.`);
        return;
      }
      seenCust.add(code);
      const demand = Math.max(0, toNum(r.demand, 0));
      const twStart = normalizeTimeStr(r.timewindowstart ?? r.time_window_start ?? r.tw_start);
      const twEnd = normalizeTimeStr(r.timewindowend ?? r.time_window_end ?? r.tw_end);
      const svcRaw = toNum(r.servicedurationmin ?? r.service_duration_min ?? r.service_min ?? r.service_time);
      customers.push({
        id: `cust-${code.toLowerCase().replace(/[^a-z0-9_-]/g, '-')}-${idx}`,
        code,
        name: String(r.name ?? `Customer ${code}`).trim(),
        x,
        y,
        ...(isGeoRow ? { lat: latRaw, lng: lngRaw } : {}),
        demand,
        eligibleDepots: cleanDepotsList(r.depots ?? r.eligibledepots ?? r.eligible_depots),
        address: String(r.address ?? (isGeoRow ? `${latRaw.toFixed(4)}, ${lngRaw.toFixed(4)}` : `Grid (${x}, ${y})`)),
        ...(twStart ? { timeWindowStart: twStart } : {}),
        ...(twEnd ? { timeWindowEnd: twEnd } : {}),
        ...(Number.isFinite(svcRaw) && svcRaw >= 0 ? { serviceDurationMin: svcRaw } : {}),
        priority: normalizePriority(r.priority),
      });
    }
  });

  if (depots.length === 0 || customers.length === 0) {
    throw new Error('Dataset must contain at least one depot row (type="depot") and one customer row.');
  }

  return {
    depots,
    customers,
    vehicles,
    detectedMode: hasGeo ? 'geo' : 'planar',
    warnings,
  };
}

export async function parseImportedFile(file: File): Promise<ParsedDataset> {
  const lower = file.name.toLowerCase();

  if (lower.endsWith('.json')) {
    const text = await file.text();
    const json = JSON.parse(text);
    const rawDepots = Array.isArray(json.depots) ? json.depots : [];
    const rawCustomers = Array.isArray(json.customers) ? json.customers : [];
    const rawVehicles = Array.isArray(json.vehicles) ? json.vehicles : [];

    const combined: Record<string, unknown>[] = [
      ...rawDepots.map((d: Record<string, unknown>) => ({ type: 'depot', ...d })),
      ...rawCustomers.map((c: Record<string, unknown>) => ({ type: 'customer', ...c })),
      ...rawVehicles.map((v: Record<string, unknown>) => ({ type: 'vehicle', ...v })),
    ];
    return rowsToDataset(combined);
  }

  if (lower.endsWith('.csv')) {
    const text = (await file.text()).replace(/^\ufeff/, '');
    const parsed = Papa.parse<Record<string, unknown>>(text, {
      header: true,
      skipEmptyLines: true,
      dynamicTyping: false,
    });
    if (parsed.errors.length > 0 && parsed.data.length === 0) {
      throw new Error(`CSV parse error: ${parsed.errors[0].message}`);
    }
    return rowsToDataset(parsed.data);
  }

  if (lower.endsWith('.xlsx') || lower.endsWith('.xls')) {
    const buffer = await file.arrayBuffer();
    const wb = XLSX.read(buffer, { type: 'array' });

    // Support either single unified sheet OR separate Depots / Customers / Vehicles sheets
    const sheetNamesLower = wb.SheetNames.map((n) => n.toLowerCase());
    const hasSplit = sheetNamesLower.includes('depots') && sheetNamesLower.includes('customers');

    if (hasSplit) {
      const depSheet = wb.Sheets[wb.SheetNames[sheetNamesLower.indexOf('depots')]];
      const custSheet = wb.Sheets[wb.SheetNames[sheetNamesLower.indexOf('customers')]];
      const depRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(depSheet).map((r) => ({
        type: 'depot',
        ...r,
      }));
      const custRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(custSheet).map((r) => ({
        type: 'customer',
        ...r,
      }));
      let vehRows: Record<string, unknown>[] = [];
      const vIdx = sheetNamesLower.indexOf('vehicles');
      if (vIdx >= 0) {
        vehRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(wb.Sheets[wb.SheetNames[vIdx]]).map((r) => ({
          type: 'vehicle',
          ...r,
        }));
      }
      return rowsToDataset([...depRows, ...custRows, ...vehRows]);
    }

    const firstSheet = wb.Sheets[wb.SheetNames[0]];
    const rows = XLSX.utils.sheet_to_json<Record<string, unknown>>(firstSheet);
    return rowsToDataset(rows);
  }

  throw new Error('Unsupported file format. Please upload a .json, .csv, .xlsx, or .xls file.');
}

export async function parseDepotsFile(
  file: File,
  existingCodes: string[] = [],
): Promise<EntityImportPreview<Depot>> {
  const rows = await readTabularRows(file, 'depots');
  const validItems: Depot[] = [];
  const invalidRows: ImportValidationRow[] = [];
  const warnings: string[] = [];
  const seen = new Set(existingCodes.map((c) => c.toLowerCase()));
  let hasGeo = false;

  const sampleKeys = rows.length > 0 ? Object.keys(normalizeRowKeys(rows[0])) : [];
  const missingColumns: string[] = [];
  if (rows.length > 0) {
    if (!sampleKeys.some((k) => k === 'id' || k === 'code')) missingColumns.push('id / code');
    if (!sampleKeys.some((k) => ['lat', 'latitude', 'x'].includes(k))) missingColumns.push('lat or x');
    if (!sampleKeys.some((k) => ['lng', 'lon', 'longitude', 'y'].includes(k))) missingColumns.push('lng or y');
  }

  rows.forEach((rawRow, idx) => {
    const r = normalizeRowKeys(rawRow);
    const errors: string[] = [];
    const code = String(r.id ?? r.code ?? '').trim();
    if (!code) errors.push('Missing depot ID/code');
    else if (seen.has(code.toLowerCase())) errors.push(`Duplicate depot ID "${code}"`);

    const latRaw = toNum(r.lat ?? r.latitude);
    const lngRaw = toNum(r.lng ?? r.lon ?? r.longitude);
    const xRaw = toNum(r.x);
    const yRaw = toNum(r.y);
    const isGeoRow = Number.isFinite(latRaw) && Number.isFinite(lngRaw);
    if (isGeoRow) {
      hasGeo = true;
      if (latRaw < -90 || latRaw > 90) errors.push('Latitude must be between -90 and 90');
      if (lngRaw < -180 || lngRaw > 180) errors.push('Longitude must be between -180 and 180');
    }
    const x = Number.isFinite(xRaw) ? xRaw : isGeoRow ? lngRaw : NaN;
    const y = Number.isFinite(yRaw) ? yRaw : isGeoRow ? latRaw : NaN;
    if (!Number.isFinite(x) || !Number.isFinite(y)) errors.push('Missing or invalid coordinates (lat/lng or x/y)');

    const vehCount = toNum(r.vehicles ?? r.fleet, 1);
    if (!Number.isFinite(vehCount) || vehCount < 0) errors.push('Vehicles must be a non-negative number');

    const cap = toNum(r.capacity, 100);
    if (!Number.isFinite(cap) || cap <= 0) errors.push('Capacity must be greater than 0');

    if (!isValidTimeStr(r.operatinghoursstart ?? r.operating_hours_start ?? r.open_time)) {
      errors.push('Invalid operatingHoursStart (use HH:MM)');
    }
    if (!isValidTimeStr(r.operatinghoursend ?? r.operating_hours_end ?? r.close_time)) {
      errors.push('Invalid operatingHoursEnd (use HH:MM)');
    }

    if (errors.length > 0) {
      invalidRows.push({ rowNumber: idx + 2, code: code || undefined, errors, raw: rawRow });
      return;
    }

    seen.add(code.toLowerCase());
    const openTime = normalizeTimeStr(r.operatinghoursstart ?? r.operating_hours_start ?? r.open_time);
    const closeTime = normalizeTimeStr(r.operatinghoursend ?? r.operating_hours_end ?? r.close_time);
    const maxOrders = toNum(r.maxdailyorders ?? r.max_daily_orders);
    validItems.push({
      id: `dep-${code.toLowerCase().replace(/[^a-z0-9_-]/g, '-')}-${Date.now()}-${idx}`,
      code,
      name: String(r.name ?? `Depot ${code}`).trim(),
      x,
      y,
      ...(isGeoRow ? { lat: latRaw, lng: lngRaw } : {}),
      vehicles: Math.max(0, Math.floor(vehCount)),
      capacity: cap,
      address: String(r.address ?? (isGeoRow ? `${latRaw.toFixed(4)}, ${lngRaw.toFixed(4)}` : `Grid (${x}, ${y})`)),
      ...(openTime ? { operatingHoursStart: openTime } : {}),
      ...(closeTime ? { operatingHoursEnd: closeTime } : {}),
      ...(Number.isFinite(maxOrders) && maxOrders > 0 ? { maxDailyOrders: Math.floor(maxOrders) } : {}),
      active: r.active === false || String(r.active ?? '').toLowerCase() === 'false' ? false : true,
    });
  });

  if (rows.length === 0) warnings.push('File contains no data rows.');
  return {
    fileName: file.name,
    totalRows: rows.length,
    validItems,
    invalidRows,
    missingColumns,
    warnings,
    detectedMode: hasGeo ? 'geo' : 'planar',
  };
}

export async function parseVehiclesFile(
  file: File,
  existingCodes: string[] = [],
  validDepotCodes: string[] = [],
): Promise<EntityImportPreview<Vehicle>> {
  const rows = await readTabularRows(file, 'vehicles');
  const validItems: Vehicle[] = [];
  const invalidRows: ImportValidationRow[] = [];
  const warnings: string[] = [];
  const seen = new Set(existingCodes.map((c) => c.toLowerCase()));
  const depotSet = new Set(validDepotCodes.map((c) => c.toLowerCase()));

  const sampleKeys = rows.length > 0 ? Object.keys(normalizeRowKeys(rows[0])) : [];
  const missingColumns: string[] = [];
  if (rows.length > 0) {
    if (!sampleKeys.some((k) => k === 'id' || k === 'code')) missingColumns.push('id / code');
    if (!sampleKeys.some((k) => ['depot', 'depotcode', 'depot_code'].includes(k))) missingColumns.push('depot');
    if (!sampleKeys.some((k) => k === 'capacity')) missingColumns.push('capacity');
  }

  rows.forEach((rawRow, idx) => {
    const r = normalizeRowKeys(rawRow);
    const errors: string[] = [];
    const code = String(r.id ?? r.code ?? '').trim();
    if (!code) errors.push('Missing vehicle ID/code');
    else if (seen.has(code.toLowerCase())) errors.push(`Duplicate vehicle ID "${code}"`);

    const depotCode = String(r.depot ?? r.depotcode ?? r.depot_code ?? '').trim();
    if (!depotCode) errors.push('Missing home depot code');
    else if (depotSet.size > 0 && !depotSet.has(depotCode.toLowerCase())) {
      errors.push(`Unknown depot "${depotCode}" (add depot first)`);
    }

    const cap = toNum(r.capacity);
    if (!Number.isFinite(cap) || cap <= 0) errors.push('Capacity must be a positive number');

    const costPerUnit = toNum(r.costperunit ?? r.cost_per_unit ?? r.cost, 0);
    if (!Number.isFinite(costPerUnit) || costPerUnit < 0) errors.push('Operating cost per unit cannot be negative');

    const fixedCost = toNum(r.fixedcost ?? r.fixed_cost, 0);
    if (!Number.isFinite(fixedCost) || fixedCost < 0) errors.push('Fixed cost cannot be negative');

    const maxDist = toNum(r.maxdistance ?? r.max_distance);
    if (r.maxdistance !== undefined && r.maxdistance !== '' && (!Number.isFinite(maxDist) || maxDist < 0)) {
      errors.push('maxDistance must be a non-negative number');
    }

    if (errors.length > 0) {
      invalidRows.push({ rowNumber: idx + 2, code: code || undefined, errors, raw: rawRow });
      return;
    }

    seen.add(code.toLowerCase());
    const fuelRaw = String(r.fueltype ?? r.fuel_type ?? '').trim().toLowerCase();
    const fuelType = (['diesel', 'petrol', 'cng', 'ev'] as const).includes(fuelRaw as 'diesel')
      ? (fuelRaw as 'diesel' | 'petrol' | 'cng' | 'ev')
      : undefined;
    const mileageRaw = toNum(r.mileage ?? r.mileagekmperunit ?? r.mileage_km_per_unit ?? r.kmpl);
    const driverRouteRaw = toNum(r.drivercostperroute ?? r.driver_cost_per_route);
    const driverKmRaw = toNum(r.drivercostperkm ?? r.driver_cost_per_km);
    const maintKmRaw = toNum(r.maintenancecostperkm ?? r.maintenance_cost_per_km);
    const otherRouteRaw = toNum(r.otherexpenseperroute ?? r.other_expense_per_route);
    const vehType = String(r.vehicletype ?? r.vehicle_type ?? r.type ?? '').trim();

    validItems.push({
      id: `veh-${code.toLowerCase().replace(/[^a-z0-9_-]/g, '-')}-${Date.now()}-${idx}`,
      code,
      name: String(r.name ?? code).trim(),
      depotCode,
      ...(vehType && vehType.toLowerCase() !== 'vehicle' ? { vehicleType: vehType } : {}),
      capacity: cap,
      costPerUnit,
      fixedCost,
      ...(Number.isFinite(maxDist) && maxDist > 0 ? { maxDistance: maxDist } : {}),
      ...(fuelType ? { fuelType } : {}),
      ...(Number.isFinite(mileageRaw) && mileageRaw > 0 ? { mileageKmPerUnit: mileageRaw } : {}),
      ...(Number.isFinite(driverRouteRaw) && driverRouteRaw >= 0 ? { driverCostPerRoute: driverRouteRaw } : {}),
      ...(Number.isFinite(driverKmRaw) && driverKmRaw >= 0 ? { driverCostPerKm: driverKmRaw } : {}),
      ...(Number.isFinite(maintKmRaw) && maintKmRaw >= 0 ? { maintenanceCostPerKm: maintKmRaw } : {}),
      ...(Number.isFinite(otherRouteRaw) && otherRouteRaw >= 0 ? { otherExpensePerRoute: otherRouteRaw } : {}),
      active: r.active === false || String(r.active ?? '').toLowerCase() === 'false' ? false : true,
    });
  });

  if (rows.length === 0) warnings.push('File contains no data rows.');
  return { fileName: file.name, totalRows: rows.length, validItems, invalidRows, missingColumns, warnings };
}

export async function parseCustomersFile(
  file: File,
  existingCodes: string[] = [],
  validDepotCodes: string[] = [],
): Promise<EntityImportPreview<Customer>> {
  const rows = await readTabularRows(file, 'customers');
  const validItems: Customer[] = [];
  const invalidRows: ImportValidationRow[] = [];
  const warnings: string[] = [];
  const seen = new Set(existingCodes.map((c) => c.toLowerCase()));
  const depotSet = new Set(validDepotCodes.map((c) => c.toLowerCase()));
  let hasGeo = false;

  const sampleKeys = rows.length > 0 ? Object.keys(normalizeRowKeys(rows[0])) : [];
  const missingColumns: string[] = [];
  if (rows.length > 0) {
    if (!sampleKeys.some((k) => k === 'id' || k === 'code')) missingColumns.push('id / code');
    if (!sampleKeys.some((k) => ['lat', 'latitude', 'x'].includes(k))) missingColumns.push('lat or x');
    if (!sampleKeys.some((k) => ['lng', 'lon', 'longitude', 'y'].includes(k))) missingColumns.push('lng or y');
    if (!sampleKeys.some((k) => k === 'demand')) missingColumns.push('demand');
  }

  rows.forEach((rawRow, idx) => {
    const r = normalizeRowKeys(rawRow);
    const errors: string[] = [];
    const code = String(r.id ?? r.code ?? '').trim();
    if (!code) errors.push('Missing customer ID/code');
    else if (seen.has(code.toLowerCase())) errors.push(`Duplicate customer ID "${code}"`);

    const latRaw = toNum(r.lat ?? r.latitude);
    const lngRaw = toNum(r.lng ?? r.lon ?? r.longitude);
    const xRaw = toNum(r.x);
    const yRaw = toNum(r.y);
    const isGeoRow = Number.isFinite(latRaw) && Number.isFinite(lngRaw);
    if (isGeoRow) {
      hasGeo = true;
      if (latRaw < -90 || latRaw > 90) errors.push('Latitude must be between -90 and 90');
      if (lngRaw < -180 || lngRaw > 180) errors.push('Longitude must be between -180 and 180');
    }
    const x = Number.isFinite(xRaw) ? xRaw : isGeoRow ? lngRaw : NaN;
    const y = Number.isFinite(yRaw) ? yRaw : isGeoRow ? latRaw : NaN;
    if (!Number.isFinite(x) || !Number.isFinite(y)) errors.push('Missing or invalid coordinates (lat/lng or x/y)');

    const demand = toNum(r.demand);
    if (!Number.isFinite(demand) || demand < 0) errors.push('Demand must be a non-negative number');

    const elig = cleanDepotsList(r.depots ?? r.eligibledepots ?? r.eligible_depots);
    if (depotSet.size > 0 && elig.length > 0) {
      const unknown = elig.filter((d) => !depotSet.has(d.toLowerCase()));
      if (unknown.length > 0) {
        errors.push(`Eligible depot(s) not found: ${unknown.join(', ')}`);
      }
    }

    const rawStart = r.timewindowstart ?? r.time_window_start ?? r.tw_start;
    const rawEnd = r.timewindowend ?? r.time_window_end ?? r.tw_end;
    if (!isValidTimeStr(rawStart)) errors.push('Invalid timeWindowStart (use HH:MM)');
    if (!isValidTimeStr(rawEnd)) errors.push('Invalid timeWindowEnd (use HH:MM)');

    const svcRaw = toNum(r.servicedurationmin ?? r.service_duration_min ?? r.service_min ?? r.service_time);
    if (
      (r.servicedurationmin !== undefined && r.servicedurationmin !== '' ||
        r.service_duration_min !== undefined && r.service_duration_min !== '') &&
      (!Number.isFinite(svcRaw) || svcRaw < 0)
    ) {
      errors.push('serviceDurationMin must be a non-negative number');
    }

    if (errors.length > 0) {
      invalidRows.push({ rowNumber: idx + 2, code: code || undefined, errors, raw: rawRow });
      return;
    }

    seen.add(code.toLowerCase());
    const twStart = normalizeTimeStr(rawStart);
    const twEnd = normalizeTimeStr(rawEnd);
    validItems.push({
      id: `cust-${code.toLowerCase().replace(/[^a-z0-9_-]/g, '-')}-${Date.now()}-${idx}`,
      code,
      name: String(r.name ?? `Customer ${code}`).trim(),
      x,
      y,
      ...(isGeoRow ? { lat: latRaw, lng: lngRaw } : {}),
      demand,
      eligibleDepots: elig,
      address: String(r.address ?? (isGeoRow ? `${latRaw.toFixed(4)}, ${lngRaw.toFixed(4)}` : `Grid (${x}, ${y})`)),
      ...(twStart ? { timeWindowStart: twStart } : {}),
      ...(twEnd ? { timeWindowEnd: twEnd } : {}),
      ...(Number.isFinite(svcRaw) && svcRaw >= 0 ? { serviceDurationMin: svcRaw } : {}),
      priority: normalizePriority(r.priority),
    });
  });

  if (rows.length === 0) warnings.push('File contains no data rows.');
  return {
    fileName: file.name,
    totalRows: rows.length,
    validItems,
    invalidRows,
    missingColumns,
    warnings,
    detectedMode: hasGeo ? 'geo' : 'planar',
  };
}

function downloadBlob(blob: Blob, filename: string) {
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

export function exportDatasetJson(
  workspace: Workspace,
  depots: Depot[],
  vehicles: Vehicle[],
  customers: Customer[],
) {
  const payload = {
    workspace: {
      name: workspace.name,
      coordinateMode: workspace.coordinateMode,
      distanceUnit: workspace.distanceUnit,
      costPerUnit: workspace.costPerUnit,
      fixedVehicleCost: workspace.fixedVehicleCost,
      avgSpeedKmh: workspace.avgSpeedKmh,
    },
    depots: depots.map((d) => ({
      id: d.code,
      name: d.name,
      x: d.x,
      y: d.y,
      ...(d.lat !== undefined ? { lat: d.lat } : {}),
      ...(d.lng !== undefined ? { lng: d.lng } : {}),
      vehicles: d.vehicles,
      capacity: d.capacity,
      address: d.address,
      active: d.active,
    })),
    vehicles: vehicles.map((v) => ({
      id: v.code,
      name: v.name,
      depot: v.depotCode,
      capacity: v.capacity,
      costPerUnit: v.costPerUnit,
      fixedCost: v.fixedCost,
      ...(v.maxDistance ? { maxDistance: v.maxDistance } : {}),
      active: v.active,
    })),
    customers: customers.map((c) => ({
      id: c.code,
      name: c.name,
      x: c.x,
      y: c.y,
      ...(c.lat !== undefined ? { lat: c.lat } : {}),
      ...(c.lng !== undefined ? { lng: c.lng } : {}),
      demand: c.demand,
      depots: c.eligibleDepots,
      address: c.address,
      priority: c.priority,
    })),
  };
  downloadBlob(
    new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' }),
    `routix-${workspace.name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}.json`,
  );
}

export function exportDatasetCsv(depots: Depot[], customers: Customer[]) {
  const rows = [
    ...depots.map((d) => ({
      type: 'depot',
      id: d.code,
      name: d.name,
      x: d.x,
      y: d.y,
      lat: d.lat ?? '',
      lng: d.lng ?? '',
      demand: '',
      vehicles: d.vehicles,
      capacity: d.capacity,
      depots: '',
      address: d.address ?? '',
      priority: '',
    })),
    ...customers.map((c) => ({
      type: 'customer',
      id: c.code,
      name: c.name,
      x: c.x,
      y: c.y,
      lat: c.lat ?? '',
      lng: c.lng ?? '',
      demand: c.demand,
      vehicles: '',
      capacity: '',
      depots: c.eligibleDepots.join('|'),
      address: c.address ?? '',
      priority: c.priority,
    })),
  ];
  const csv = Papa.unparse(rows);
  downloadBlob(new Blob([csv], { type: 'text/csv;charset=utf-8;' }), 'routix-dataset.csv');
}

export function exportDepotsCsv(depots: Depot[]) {
  const csv = Papa.unparse(
    depots.map((d) => ({
      id: d.code,
      name: d.name,
      lat: d.lat ?? '',
      lng: d.lng ?? '',
      x: d.x,
      y: d.y,
      vehicles: d.vehicles,
      capacity: d.capacity,
      operatingHoursStart: d.operatingHoursStart ?? '',
      operatingHoursEnd: d.operatingHoursEnd ?? '',
      maxDailyOrders: d.maxDailyOrders ?? '',
      address: d.address ?? '',
      active: d.active,
    })),
  );
  downloadBlob(new Blob([csv], { type: 'text/csv;charset=utf-8;' }), 'routix-depots.csv');
}

export function exportVehiclesCsv(vehicles: Vehicle[]) {
  const csv = Papa.unparse(
    vehicles.map((v) => ({
      id: v.code,
      name: v.name,
      depot: v.depotCode,
      vehicleType: v.vehicleType ?? '',
      capacity: v.capacity,
      costPerUnit: v.costPerUnit,
      fixedCost: v.fixedCost,
      maxDistance: v.maxDistance ?? '',
      fuelType: v.fuelType ?? '',
      mileageKmPerUnit: v.mileageKmPerUnit ?? '',
      driverCostPerRoute: v.driverCostPerRoute ?? '',
      maintenanceCostPerKm: v.maintenanceCostPerKm ?? '',
      active: v.active,
    })),
  );
  downloadBlob(new Blob([csv], { type: 'text/csv;charset=utf-8;' }), 'routix-vehicles.csv');
}

export function exportCustomersCsv(customers: Customer[]) {
  const csv = Papa.unparse(
    customers.map((c) => ({
      id: c.code,
      name: c.name,
      lat: c.lat ?? '',
      lng: c.lng ?? '',
      x: c.x,
      y: c.y,
      demand: c.demand,
      eligibleDepots: c.eligibleDepots.join('|'),
      timeWindowStart: c.timeWindowStart ?? '',
      timeWindowEnd: c.timeWindowEnd ?? '',
      serviceDurationMin: c.serviceDurationMin ?? '',
      priority: c.priority,
      address: c.address ?? '',
    })),
  );
  downloadBlob(new Blob([csv], { type: 'text/csv;charset=utf-8;' }), 'routix-customers.csv');
}

export function exportRunJson(run: OptimizationRun) {
  downloadBlob(
    new Blob([JSON.stringify(run, null, 2)], { type: 'application/json' }),
    `routix-result-${run.algorithm}-seed${run.seed}.json`,
  );
}

export function exportRunCsv(run: OptimizationRun) {
  const rows = run.routes.flatMap((r) =>
    r.stops.map((s, idx) => ({
      Route: r.routeIndex,
      Depot: r.depotCode,
      Vehicle: r.vehicleCode,
      StopSequence: idx + 1,
      CustomerID: s.code,
      CustomerName: s.name,
      Demand: s.demand,
      CumulativeLoad: s.cumulativeLoad,
      VehicleCapacity: r.vehicleCapacity,
      LegDistance: s.legDistance,
      LegDurationMin: s.legDurationMin,
      RouteTotalDistance: r.roadDistance ?? r.distance,
      FuelConsumed: r.costBreakdown?.fuelConsumed ?? '',
      FuelUnit: r.costBreakdown?.fuelUnit ?? '',
      FuelCostINR: r.costBreakdown?.fuelCost ?? 0,
      DriverCostINR: r.costBreakdown?.driverCost ?? 0,
      MaintenanceCostINR: r.costBreakdown?.maintenanceCost ?? 0,
      FixedCostINR: r.costBreakdown?.fixedCost ?? r.fixedCost,
      EstimatedTotalCostINR: r.costBreakdown?.totalEstimatedCost ?? r.totalCost,
      Unit: run.distanceUnit,
    })),
  );
  const csv = Papa.unparse(rows);
  downloadBlob(
    new Blob([csv], { type: 'text/csv;charset=utf-8;' }),
    `routix-manifest-${run.algorithm}-seed${run.seed}.csv`,
  );
}

export function exportRunExcel(
  workspace: Workspace,
  run: OptimizationRun,
  depots: Depot[],
  customers: Customer[],
) {
  const wb = XLSX.utils.book_new();

  const summaryRows = [
    { Metric: 'Workspace', Value: workspace.name },
    { Metric: 'Run Label', Value: run.label },
    { Metric: 'Algorithm', Value: run.algorithm },
    { Metric: 'Adaptive Mode', Value: run.adaptiveReport?.enabled ? 'YES' : 'NO' },
    { Metric: 'Algorithm Switches', Value: run.adaptiveReport?.switchEvents?.length ?? 0 },
    { Metric: 'Feasible', Value: run.feasible ? 'YES' : 'NO' },
    { Metric: 'Distance Source', Value: run.distanceSource },
    { Metric: `Total Distance (${run.distanceUnit})`, Value: run.totalDistance },
    { Metric: 'Estimated Total Cost (INR)', Value: run.costSummary?.totalEstimatedCost ?? run.totalCost },
    { Metric: 'Fuel Cost (INR)', Value: run.costSummary?.totalFuelCost ?? 0 },
    { Metric: 'Driver Cost (INR)', Value: run.costSummary?.totalDriverCost ?? 0 },
    { Metric: 'Maintenance Cost (INR)', Value: run.costSummary?.totalMaintenanceCost ?? 0 },
    { Metric: 'Other Expense (INR)', Value: run.costSummary?.totalOtherExpense ?? 0 },
    { Metric: 'Fixed Cost (INR)', Value: run.costSummary?.totalFixedCost ?? run.totalFixedCost },
    { Metric: 'Cost per km (INR)', Value: run.costSummary?.costPerKm ?? '' },
    { Metric: 'Fuel Price Source', Value: run.costSummary?.priceSourceName ?? 'Not configured' },
    { Metric: 'Fuel Price Updated', Value: run.costSummary?.priceLastUpdated ?? '' },
    { Metric: 'Cost Note', Value: run.costSummary?.disclaimer ?? 'Estimated cost — not actual expenditure.' },
    { Metric: 'Total Duration (min)', Value: run.totalDurationMin },
    { Metric: 'Routes Used', Value: run.routeCount },
    { Metric: 'Fleet Utilization (%)', Value: run.vehicleUtilizationPct },
    { Metric: 'Runtime (ms)', Value: run.runtimeMs },
    { Metric: 'Seed', Value: run.seed },
    { Metric: 'Created At', Value: run.createdAt },
  ];
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summaryRows), 'Summary');

  const routeRows = run.routes.map((r) => ({
    Route: r.routeIndex,
    Depot: r.depotCode,
    Vehicle: r.vehicleCode,
    Stops: r.customers.length,
    Load: r.load,
    Capacity: r.vehicleCapacity,
    UtilizationPct: r.utilizationPct,
    [`Distance (${run.distanceUnit})`]: r.roadDistance ?? r.distance,
    DurationMin: r.roadDurationMin ?? r.durationMin,
    FuelConsumed: r.costBreakdown?.fuelConsumed ?? '',
    FuelUnit: r.costBreakdown?.fuelUnit ?? '',
    FuelCostINR: r.costBreakdown?.fuelCost ?? 0,
    DriverCostINR: r.costBreakdown?.driverCost ?? 0,
    MaintenanceCostINR: r.costBreakdown?.maintenanceCost ?? 0,
    FixedCostINR: r.costBreakdown?.fixedCost ?? r.fixedCost,
    EstimatedTotalCostINR: r.costBreakdown?.totalEstimatedCost ?? r.totalCost,
    Sequence: r.customers.join(' -> '),
  }));
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(routeRows), 'Routes');

  const stopRows = run.routes.flatMap((r) =>
    r.stops.map((s, idx) => ({
      Route: r.routeIndex,
      Depot: r.depotCode,
      Vehicle: r.vehicleCode,
      Sequence: idx + 1,
      Customer: s.code,
      Name: s.name,
      Demand: s.demand,
      CumulativeLoad: s.cumulativeLoad,
      LegDistance: s.legDistance,
      LegDurationMin: s.legDurationMin,
    })),
  );
  XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(stopRows), 'StopManifest');

  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(
      depots.map((d) => ({
        ID: d.code,
        Name: d.name,
        X: d.x,
        Y: d.y,
        Lat: d.lat ?? '',
        Lng: d.lng ?? '',
        Vehicles: d.vehicles,
        Capacity: d.capacity,
        Active: d.active,
      })),
    ),
    'Depots',
  );

  XLSX.utils.book_append_sheet(
    wb,
    XLSX.utils.json_to_sheet(
      customers.map((c) => ({
        ID: c.code,
        Name: c.name,
        X: c.x,
        Y: c.y,
        Lat: c.lat ?? '',
        Lng: c.lng ?? '',
        Demand: c.demand,
        EligibleDepots: c.eligibleDepots.join('|'),
        Priority: c.priority,
      })),
    ),
    'Customers',
  );

  XLSX.writeFile(wb, `routix-${run.algorithm}-seed${run.seed}.xlsx`);
}
