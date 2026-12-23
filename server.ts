import { execFile } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';
import express, { type NextFunction, type Request, type Response } from 'express';
import { createServer as createViteServer } from 'vite';
import { z } from 'zod';
import { analyzeDataset, runAdaptiveOptimizationAsync } from './src/lib/adaptiveEngine.ts';
import { applyCostEngineToRun, createEmptyFuelPriceConfig } from './src/lib/costEngine.ts';
import { runOptimizationAsync, validateDatasetPreCheck, validateRoutes, type RunOptions } from './src/lib/optimizer.ts';
import type {
  AlgorithmId,
  DepotAssignment,
  ExecutionStatus,
  FuelPriceApiResponse,
  LiveProgressEvent,
  OptimizationRun,
  OptimizedRoute,
  OptimizerInput,
  PipelineStageState,
  UnassignedCustomer,
  VehicleAllocation,
} from './src/types/routix.ts';

dotenv.config();

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PORT = Number(process.env.PORT) || 3000;

function sanitizeBaseUrl(raw: string | undefined, fallback: string): string {
  const candidate = (raw || fallback).trim().replace(/\/$/, '');
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') {
      return fallback;
    }
    return parsed.toString().replace(/\/$/, '');
  } catch {
    return fallback;
  }
}

const OSRM_BASE = sanitizeBaseUrl(process.env.OSRM_BASE_URL, 'https://router.project-osrm.org');
const NOMINATIM_BASE = sanitizeBaseUrl(process.env.NOMINATIM_BASE_URL, 'https://nominatim.openstreetmap.org');
const NOMINATIM_USER_AGENT =
  (process.env.NOMINATIM_USER_AGENT || 'ROUTIX-Logistics-Platform/2.2').trim().slice(0, 120);
const MAP_STYLE_URL = sanitizeBaseUrl(process.env.MAP_STYLE_URL, 'https://tiles.openfreemap.org/styles/dark');
const MAP_LIGHT_STYLE_URL = sanitizeBaseUrl(
  process.env.MAP_LIGHT_STYLE_URL,
  'https://tiles.openfreemap.org/styles/positron',
);
const FUEL_PRICE_API_URL = process.env.FUEL_PRICE_API_URL?.trim()
  ? sanitizeBaseUrl(process.env.FUEL_PRICE_API_URL, '')
  : '';
const FUEL_PRICE_API_KEY = process.env.FUEL_PRICE_API_KEY?.trim() || '';

const BASE_TS_ALGORITHMS: AlgorithmId[] = [
  'graph-matching',
  'tabu',
  'vns',
  'hybrid',
];

function getAvailableAlgorithms(): AlgorithmId[] {
  const list = [...BASE_TS_ALGORITHMS];
  if (pythonPyvrpAvailable) list.push('pyvrp');
  if (pythonOrtoolsAvailable) list.push('ortools');
  return list;
}

const SOLVER_CONSTRAINT_MATRIX: Record<
  AlgorithmId,
  { enforced: string[]; postHoc: string[]; unsupported: string[] }
> = {
  ortools: {
    enforced: ['multi-depot', 'eligibleDepots', 'heterogeneous-capacity', 'demand', 'maxDistance', 'distanceMatrix'],
    postHoc: [],
    unsupported: ['timeWindows', 'serviceDurationMin', 'depotOperatingHours', 'maxDailyOrders', 'priority'],
  },
  pyvrp: {
    enforced: ['multi-depot', 'eligibleDepots', 'heterogeneous-capacity', 'demand', 'maxDistance', 'distanceMatrix'],
    postHoc: [],
    unsupported: ['timeWindows', 'serviceDurationMin', 'depotOperatingHours', 'maxDailyOrders', 'priority'],
  },
  'graph-matching': {
    enforced: ['multi-depot', 'eligibleDepots', 'heterogeneous-capacity', 'demand', 'maxDistance', 'distanceMatrix', 'priority'],
    postHoc: ['timeWindows', 'serviceDurationMin'],
    unsupported: ['depotOperatingHours', 'maxDailyOrders'],
  },
  tabu: {
    enforced: ['multi-depot', 'eligibleDepots', 'heterogeneous-capacity', 'demand', 'maxDistance', 'distanceMatrix', 'priority'],
    postHoc: ['timeWindows', 'serviceDurationMin'],
    unsupported: ['depotOperatingHours', 'maxDailyOrders'],
  },
  vns: {
    enforced: ['multi-depot', 'eligibleDepots', 'heterogeneous-capacity', 'demand', 'maxDistance', 'distanceMatrix', 'priority'],
    postHoc: ['timeWindows', 'serviceDurationMin'],
    unsupported: ['depotOperatingHours', 'maxDailyOrders'],
  },
  hybrid: {
    enforced: ['multi-depot', 'eligibleDepots', 'heterogeneous-capacity', 'demand', 'maxDistance', 'distanceMatrix', 'priority'],
    postHoc: ['timeWindows', 'serviceDurationMin'],
    unsupported: ['depotOperatingHours', 'maxDailyOrders'],
  },
};

function detectUnsupportedConstraints(
  input: {
    depots: Array<{ active: boolean; operatingHoursStart?: string; operatingHoursEnd?: string; maxDailyOrders?: number }>;
    customers: Array<{ timeWindowStart?: string; timeWindowEnd?: string; serviceDurationMin?: number; priority?: string }>;
  },
  algorithm: AlgorithmId,
): string[] {
  const notices: string[] = [];
  const isPython = algorithm === 'ortools' || algorithm === 'pyvrp';
  const label = algorithm === 'ortools' ? 'Google OR-Tools' : algorithm === 'pyvrp' ? 'PyVRP' : algorithm.toUpperCase();

  const twCount = input.customers.filter((c) => c.timeWindowStart?.trim() || c.timeWindowEnd?.trim()).length;
  if (twCount > 0) {
    notices.push(
      isPython
        ? `${twCount} customer time window(s) are not enforced by ${label}.`
        : `${twCount} customer time window(s) are evaluated post-hoc (early/on-time/late) and not enforced as hard constraints by ${label}.`,
    );
  }

  const svcCount = input.customers.filter((c) => (c.serviceDurationMin ?? 0) > 0).length;
  if (svcCount > 0) {
    notices.push(
      isPython
        ? `${svcCount} customer service duration(s) are not included by ${label}.`
        : `${svcCount} customer service duration(s) are added post-hoc to route duration estimates and not optimized inside ${label}.`,
    );
  }

  const opHoursCount = input.depots.filter((d) => d.active && (d.operatingHoursStart?.trim() || d.operatingHoursEnd?.trim())).length;
  if (opHoursCount > 0) {
    notices.push(`${opHoursCount} active depot operating-hour window(s) are not enforced by ${label}.`);
  }

  const maxOrdersCount = input.depots.filter((d) => d.active && (d.maxDailyOrders ?? 0) > 0).length;
  if (maxOrdersCount > 0) {
    notices.push(`${maxOrdersCount} active depot max-daily-orders limit(s) are not enforced by ${label}.`);
  }

  const priorityCount = input.customers.filter((c) => c.priority && c.priority !== 'standard').length;
  if (priorityCount > 0 && isPython) {
    notices.push(`${priorityCount} non-standard customer priority flag(s) are not enforced by ${label}.`);
  }

  return notices;
}

// Nominatim public usage policy: max 1 request/second + persistent caching
const GEOCODE_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
const GEOCODE_CACHE_MAX = 1000;
const NOMINATIM_MIN_INTERVAL_MS = 1100;
const geocodeCache = new Map<string, { expiresAt: number; payload: unknown }>();
let nominatimLastRequestAt = 0;
let nominatimQueue: Promise<void> = Promise.resolve();

function getGeocodeCached<T>(key: string): T | null {
  const entry = geocodeCache.get(key);
  if (!entry) return null;
  if (entry.expiresAt < Date.now()) {
    geocodeCache.delete(key);
    return null;
  }
  return entry.payload as T;
}

function setGeocodeCached(key: string, payload: unknown): void {
  if (geocodeCache.size >= GEOCODE_CACHE_MAX) {
    const oldestKey = geocodeCache.keys().next().value;
    if (oldestKey) geocodeCache.delete(oldestKey);
  }
  geocodeCache.set(key, { expiresAt: Date.now() + GEOCODE_CACHE_TTL_MS, payload });
}

function runThrottledNominatim<T>(fn: () => Promise<T>): Promise<T> {
  const task = nominatimQueue.then(async () => {
    const waitMs = Math.max(0, NOMINATIM_MIN_INTERVAL_MS - (Date.now() - nominatimLastRequestAt));
    if (waitMs > 0) {
      await new Promise((resolve) => setTimeout(resolve, waitMs));
    }
    nominatimLastRequestAt = Date.now();
    return fn();
  });
  nominatimQueue = task.then(
    () => undefined,
    () => undefined,
  );
  return task;
}

let pythonAvailable = false;
let pythonVersion = '';
let pythonOrtoolsAvailable = false;
let pythonOrtoolsVersion = '';
let pythonPyvrpAvailable = false;
let pythonPyvrpVersion = '';

function resolvePythonExecutable(): string {
  const candidates = [
    path.resolve(__dirname, '.venv', 'bin', 'python3'),
    path.resolve(__dirname, '.venv', 'bin', 'python'),
    path.resolve(__dirname, '.venv', 'Scripts', 'python.exe'),
  ];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  return 'python3';
}

const PYTHON_BIN = resolvePythonExecutable();

let pythonProbePromise: Promise<void> | null = null;

function ensurePythonSolversDetected(force = false): Promise<void> {
  if (pythonProbePromise && !force) return pythonProbePromise;
  const probeScript = [
    'import json, sys, importlib.metadata',
    'info = {"python": sys.version.split()[0], "ortools": None, "pyvrp": None}',
    'try:\n    import ortools\n    info["ortools"] = getattr(ortools, "__version__", "installed")\nexcept Exception:\n    pass',
    'try:\n    import pyvrp\n    info["pyvrp"] = importlib.metadata.version("pyvrp")\nexcept Exception:\n    pass',
    'print(json.dumps(info))',
  ].join('\n');

  pythonProbePromise = new Promise<void>((resolve) => {
    execFile(PYTHON_BIN, ['-c', probeScript], { timeout: 12000 }, (err, stdout) => {
      if (!err && stdout.trim()) {
        try {
          const info = JSON.parse(stdout.trim()) as { python?: string; ortools?: string | null; pyvrp?: string | null };
          pythonAvailable = true;
          pythonVersion = info.python ?? '';
          pythonOrtoolsAvailable = Boolean(info.ortools);
          pythonOrtoolsVersion = info.ortools ?? '';
          pythonPyvrpAvailable = Boolean(info.pyvrp);
          pythonPyvrpVersion = info.pyvrp ?? '';
          console.log(
            `Python ${pythonVersion} (${PYTHON_BIN}) | pyvrp=${pythonPyvrpAvailable ? pythonPyvrpVersion : 'unavailable'} | ortools=${pythonOrtoolsAvailable ? pythonOrtoolsVersion : 'unavailable'}`,
          );
        } catch {
          // Ignore probe parse error cleanly
        }
      } else {
        // Allow retry on subsequent requests if initial probe failed
        pythonProbePromise = null;
      }
      resolve();
    });
  });

  return pythonProbePromise;
}

void ensurePythonSolversDetected();

interface PythonAdapterResponse {
  success: boolean;
  algorithm: 'pyvrp' | 'ortools';
  engine_version?: string;
  routes: OptimizedRoute[];
  assigned_customers: string[];
  unassigned_customers: UnassignedCustomer[];
  vehicles_used: number;
  total_distance: number;
  distance_source: 'euclidean' | 'haversine' | 'osrm' | string;
  execution_time: number;
  feasibility?: {
    feasible: boolean;
    capacity_violations: number;
    eligibility_violations: number;
    max_distance_violations: number;
    duplicate_customers: string[];
    errors: string[];
  };
  log?: string[];
  error?: string | null;
}

async function runPythonAdapter(
  algorithm: 'pyvrp' | 'ortools',
  input: OptimizerInput,
  opts: RunOptions = {},
): Promise<OptimizationRun> {
  const startTime = Date.now();
  await ensurePythonSolversDetected();
  let isAvailable = algorithm === 'pyvrp' ? pythonPyvrpAvailable : pythonOrtoolsAvailable;
  if (!isAvailable) {
    await ensurePythonSolversDetected(true);
    isAvailable = algorithm === 'pyvrp' ? pythonPyvrpAvailable : pythonOrtoolsAvailable;
  }
  if (!isAvailable) {
    throw new Error(
      `Official ${algorithm === 'pyvrp' ? 'PyVRP' : 'Google OR-Tools'} Python package is not installed in this runtime.`,
    );
  }

  const pre = validateDatasetPreCheck(input);
  if (!pre.valid) {
    throw new Error(pre.errors.join(' '));
  }

  const activeDepots = input.depots.filter((d) => d.active);
  const depotCodes = new Set(activeDepots.map((d) => d.code));
  const customVehicles = (input.vehicles ?? []).filter((v) => v.active && depotCodes.has(v.depotCode));
  const fleetTotalSlots = activeDepots.reduce((sum, dep) => {
    const depVehs = customVehicles.filter((v) => v.depotCode === dep.code);
    return sum + (depVehs.length > 0 ? depVehs.length : Math.max(0, Math.floor(dep.vehicles)));
  }, 0);

  const emit = (evt: Omit<LiveProgressEvent, 'elapsedMs'>) => {
    opts.onProgress?.({ ...evt, elapsedMs: Date.now() - startTime });
  };

  const labelAlg = algorithm === 'pyvrp' ? 'PyVRP' : 'OR-Tools';
  emit({
    type: 'stage',
    stage: 'validation',
    stageStatus: 'done',
    percent: 10,
    message: `Validated ${activeDepots.length} depot(s) and ${input.customers.length} customer(s).`,
    algorithm,
    selectedAlgorithm: algorithm,
    customersAssigned: 0,
    customersTotal: input.customers.length,
    customersUnassigned: 0,
    vehiclesAllocated: 0,
    vehiclesTotal: fleetTotalSlots,
    routesGenerated: 0,
    validationStatus: 'pending',
  });

  emit({
    type: 'stage',
    stage: 'algorithm',
    stageStatus: 'running',
    percent: 32,
    message: `Running official ${labelAlg} solver (${input.seconds}s budget, source=${input.distanceSource ?? input.coordinateMode})…`,
    algorithm,
    selectedAlgorithm: algorithm,
    customersAssigned: 0,
    customersTotal: input.customers.length,
    customersUnassigned: 0,
    vehiclesAllocated: 0,
    vehiclesTotal: fleetTotalSlots,
    routesGenerated: 0,
    validationStatus: 'pending',
  });

  const adapterScript =
    algorithm === 'pyvrp'
      ? path.resolve(__dirname, 'ROUTIX', 'pyvrp_adapter.py')
      : path.resolve(__dirname, 'ROUTIX', 'ortools_adapter.py');

  const payload = JSON.stringify({
    dataset: {
      depots: input.depots,
      vehicles: input.vehicles ?? [],
      customers: input.customers,
      coordinateMode: input.coordinateMode,
      distanceUnit: input.distanceUnit,
      avgSpeedKmh: input.avgSpeedKmh,
      costPerUnit: input.costPerUnit,
      fixedVehicleCost: input.fixedVehicleCost,
      distanceMatrix: input.distanceMatrix,
      durationMatrixMin: input.durationMatrixMin,
      distanceSource: input.distanceSource ?? (input.coordinateMode === 'geo' ? 'haversine' : 'euclidean'),
    },
    constraints: {
      costPerUnit: input.costPerUnit,
      fixedVehicleCost: input.fixedVehicleCost,
    },
    config: {
      seconds: Math.max(1, Math.min(60, input.seconds || 4)),
      seed: Math.floor(input.seed || 0),
    },
  });

  const timeoutMs = Math.max(15_000, (Math.max(1, Math.min(60, input.seconds || 4)) + 20) * 1000);
  const rawResult = await new Promise<PythonAdapterResponse>((resolve, reject) => {
    const child = execFile(
      PYTHON_BIN,
      [adapterScript],
      { timeout: timeoutMs, maxBuffer: 25 * 1024 * 1024 },
      (err, stdout, stderr) => {
        if (opts.signal?.aborted) {
          reject(new Error(`${labelAlg} execution cancelled or timed out.`));
          return;
        }
        if (err && (err as { killed?: boolean; signal?: string }).killed && (err as { signal?: string }).signal === 'SIGTERM') {
          const timeoutErr = new Error(`${labelAlg} timed out after ${Math.round(timeoutMs / 1000)}s.`);
          timeoutErr.name = 'TimeoutError';
          reject(timeoutErr);
          return;
        }
        if (err && !stdout.trim()) {
          reject(new Error(`${labelAlg} failed: ${stderr.trim() || err.message}`));
          return;
        }
        try {
          const parsed = JSON.parse(stdout.trim()) as PythonAdapterResponse;
          resolve(parsed);
        } catch {
          reject(new Error(`${labelAlg} returned invalid JSON output.`));
        }
      },
    );

    const onAbort = () => {
      try {
        child.kill('SIGTERM');
      } catch {
        // ignore
      }
    };
    if (opts.signal) {
      if (opts.signal.aborted) {
        onAbort();
      } else {
        opts.signal.addEventListener('abort', onAbort, { once: true });
        child.once('exit', () => opts.signal?.removeEventListener('abort', onAbort));
      }
    }

    child.stdin?.write(payload);
    child.stdin?.end();
  });

  if (!rawResult.success) {
    throw new Error(rawResult.error || `${labelAlg} solver returned an error.`);
  }

  const custServiceByCode = new Map(
    input.customers.map((c) => [c.code, c.serviceDurationMin && c.serviceDurationMin > 0 ? c.serviceDurationMin : 0]),
  );
  const routes = (rawResult.routes ?? []).map((rt) => {
    let routeSvcMin = 0;
    const enrichedStops = (rt.stops ?? []).map((st) => {
      const svcMin = custServiceByCode.get(st.code) ?? 0;
      routeSvcMin += svcMin;
      return svcMin > 0 ? { ...st, serviceDurationMin: svcMin } : st;
    });
    return {
      ...rt,
      stops: enrichedStops,
      durationMin: Number(((rt.durationMin ?? 0) + routeSvcMin).toFixed(2)),
      ...(routeSvcMin > 0 ? { serviceDurationMin: Number(routeSvcMin.toFixed(1)) } : {}),
    };
  });
  const unassigned = rawResult.unassigned_customers ?? [];
  const runtimeMs = Math.max(1, Date.now() - startTime);
  const totalDemandServed = routes.reduce((acc, r) => acc + r.load, 0);
  const totalCapacityDeployed = routes.reduce((acc, r) => acc + r.vehicleCapacity, 0);
  const totalDurationMin = routes.reduce((acc, r) => acc + r.durationMin, 0);
  const totalVariableCost = routes.reduce((acc, r) => acc + r.variableCost, 0);
  const totalFixedCost = routes.reduce((acc, r) => acc + r.fixedCost, 0);
  const totalCost = totalVariableCost + totalFixedCost;
  const totalDistance = routes.reduce((acc, r) => acc + r.distance, 0);
  const feasible = Boolean(rawResult.feasibility?.feasible);
  const errors = rawResult.feasibility?.errors ?? [];
  const capViolations = rawResult.feasibility?.capacity_violations ?? 0;

  // Build depotAssignments summary
  const depotAssignments: DepotAssignment[] = activeDepots.map((d) => {
    const depRoutes = routes.filter((r) => r.depotCode === d.code);
    const depVehs = customVehicles.filter((v) => v.depotCode === d.code);
    const availCap =
      depVehs.length > 0
        ? depVehs.reduce((s, v) => s + v.capacity, 0)
        : Math.max(0, Math.floor(d.vehicles)) * d.capacity;
    const vehCount = depVehs.length > 0 ? depVehs.length : Math.max(0, Math.floor(d.vehicles));
    return {
      depotCode: d.code,
      depotName: d.name,
      customerCodes: depRoutes.flatMap((r) => r.customers),
      assignedDemand: Number(depRoutes.reduce((s, r) => s + r.load, 0).toFixed(2)),
      availableCapacity: Number(availCap.toFixed(2)),
      vehicleCount: vehCount,
    };
  });

  // Build vehicleAllocations summary
  const routeByVehicle = new Map(routes.map((r) => [r.vehicleCode, r]));
  const vehicleAllocations: VehicleAllocation[] = [];
  for (const d of activeDepots) {
    const depVehs = customVehicles.filter((v) => v.depotCode === d.code);
    const slots =
      depVehs.length > 0
        ? depVehs.map((v) => ({ code: v.code, name: v.name, cap: v.capacity }))
        : Array.from({ length: Math.max(0, Math.floor(d.vehicles)) }, (_, i) => ({
            code: `${d.code}-V${i + 1}`,
            name: `${d.name} Vehicle ${i + 1}`,
            cap: d.capacity,
          }));
    for (const sl of slots) {
      const rt = routeByVehicle.get(sl.code);
      vehicleAllocations.push({
        vehicleCode: sl.code,
        vehicleName: sl.name,
        depotCode: d.code,
        capacity: sl.cap,
        assignedRouteIndex: rt ? rt.routeIndex : null,
        assignedLoad: rt ? rt.load : 0,
        utilizationPct: rt ? rt.utilizationPct : 0,
        status: rt ? 'allocated' : 'idle',
      });
    }
  }

  const distSourceNorm: 'euclidean' | 'haversine' | 'osrm' =
    rawResult.distance_source === 'osrm'
      ? 'osrm'
      : rawResult.distance_source === 'haversine'
        ? 'haversine'
        : input.coordinateMode === 'geo'
          ? 'haversine'
          : 'euclidean';

  const stages: PipelineStageState[] = [
    { id: 'validation', label: '1. Dataset validation', status: 'done', detail: `${activeDepots.length} depot(s), ${input.customers.length} customer(s)`, elapsedMs: 1 },
    { id: 'depot-assignment', label: '2. Customer-to-depot assignment', status: 'done', detail: `${routes.reduce((a, r) => a + r.customers.length, 0)} assigned across ${depotAssignments.filter((d) => d.customerCodes.length > 0).length} depot(s)` },
    { id: 'vehicle-allocation', label: '3. Vehicle allocation', status: 'done', detail: `${routes.length} / ${vehicleAllocations.length} vehicle(s) allocated` },
    { id: 'algorithm', label: '4. Algorithm execution', status: 'done', detail: `${labelAlg} v${rawResult.engine_version ?? 'installed'} executed in ${(rawResult.execution_time ?? runtimeMs / 1000).toFixed(2)}s`, elapsedMs: Math.round((rawResult.execution_time ?? runtimeMs / 1000) * 1000) },
    { id: 'route-generation', label: '5. Route generation', status: 'done', detail: `${routes.length} route(s), ${totalDistance.toFixed(2)} ${input.distanceUnit} (${distSourceNorm})` },
    { id: 'constraint-validation', label: '6. Constraint validation', status: feasible ? 'done' : 'warning', detail: feasible ? 'All capacity, eligibility, and max-distance constraints satisfied.' : `${errors.length} constraint issue(s), ${unassigned.length} unassigned.` },
    { id: 'final-results', label: '7. Final optimization results', status: feasible ? 'done' : 'warning', detail: feasible ? `Feasible ${labelAlg} solution ready.` : `Completed with ${unassigned.length} unassigned customer(s).`, elapsedMs: runtimeMs },
  ];

  emit({
    type: 'stage',
    stage: 'final-results',
    stageStatus: feasible ? 'done' : 'warning',
    percent: 96,
    message: feasible
      ? `${labelAlg} found feasible solution: ${totalDistance.toFixed(2)} ${input.distanceUnit} across ${routes.length} route(s).`
      : `${labelAlg} finished with ${unassigned.length} unassigned customer(s).`,
    algorithm,
    selectedAlgorithm: algorithm,
    customersAssigned: routes.reduce((a, r) => a + r.customers.length, 0),
    customersTotal: input.customers.length,
    customersUnassigned: unassigned.length,
    vehiclesAllocated: routes.length,
    vehiclesTotal: fleetTotalSlots,
    routesGenerated: routes.length,
    bestDistance: Number(totalDistance.toFixed(4)),
    validationStatus: feasible ? 'feasible' : 'infeasible',
  });

  const run: OptimizationRun = {
    id: `run-${crypto.randomUUID().slice(0, 12)}`,
    workspaceId: 'local',
    label: input.label?.trim() || `${labelAlg} (${input.coordinateMode})`,
    algorithm,
    engineVersion: rawResult.engine_version,
    seconds: input.seconds,
    runtimeMs,
    seed: input.seed,
    coordinateMode: input.coordinateMode,
    distanceSource: distSourceNorm,
    distanceUnit: input.distanceUnit,
    totalDistance: Number(totalDistance.toFixed(4)),
    totalCost: Number(totalCost.toFixed(2)),
    totalVariableCost: Number(totalVariableCost.toFixed(2)),
    totalFixedCost: Number(totalFixedCost.toFixed(2)),
    totalDurationMin: Number(totalDurationMin.toFixed(2)),
    totalDemandServed: Number(totalDemandServed.toFixed(2)),
    totalCapacityDeployed: Number(totalCapacityDeployed.toFixed(2)),
    routeCount: routes.length,
    vehicleUtilizationPct:
      totalCapacityDeployed > 0 ? Number(((totalDemandServed / totalCapacityDeployed) * 100).toFixed(2)) : 0,
    feasible,
    capacityViolations: capViolations,
    errors,
    unassignedCustomers: unassigned,
    depotAssignments,
    vehicleAllocations,
    stages,
    routes,
    history: [
      {
        timeSec: Number((rawResult.execution_time ?? runtimeMs / 1000).toFixed(2)),
        cost: Number(totalDistance.toFixed(4)),
        phase: `${labelAlg} final`,
      },
    ],
    log: rawResult.log ?? [`${labelAlg} v${rawResult.engine_version ?? ''} completed.`],
    createdAt: new Date().toISOString(),
  };

  return applyCostEngineToRun(
    run,
    input.vehicles,
    input.fuelPrices ?? createEmptyFuelPriceConfig(),
    input.costPerUnit,
    input.fixedVehicleCost,
  );
}

const DepotSchema = z.object({
  id: z.string().min(1).max(128),
  code: z.string().min(1).max(64),
  name: z.string().min(1).max(120),
  x: z.number().finite(),
  y: z.number().finite(),
  lat: z.number().finite().min(-90).max(90).optional(),
  lng: z.number().finite().min(-180).max(180).optional(),
  vehicles: z.number().finite().min(0).max(500),
  capacity: z.number().finite().min(0).max(10_000_000),
  address: z.string().max(240).optional(),
  operatingHoursStart: z.string().max(16).optional(),
  operatingHoursEnd: z.string().max(16).optional(),
  maxDailyOrders: z.number().finite().min(0).max(100_000).optional(),
  active: z.boolean(),
});

const FuelPriceConfigSchema = z.object({
  prices: z.object({
    diesel: z.number().finite().positive().max(1000).nullable().default(null),
    petrol: z.number().finite().positive().max(1000).nullable().default(null),
    cng: z.number().finite().positive().max(1000).nullable().default(null),
    ev: z.number().finite().positive().max(1000).nullable().default(null),
  }),
  source: z.enum(['live', 'manual', 'unconfigured']).default('unconfigured'),
  sourceName: z.string().max(160).default('Not configured'),
  location: z.string().max(160).optional(),
  lastUpdated: z.string().max(64).nullable().default(null),
  note: z.string().max(400).optional(),
});

const HistoricalRunMetricSchema = z.object({
  algorithm: z.enum(['ortools', 'pyvrp', 'graph-matching', 'tabu', 'vns', 'hybrid']),
  customerCount: z.number().finite().min(0).max(5000),
  depotCount: z.number().finite().min(0).max(500),
  coordinateMode: z.enum(['planar', 'geo']),
  feasible: z.boolean(),
  totalDistance: z.number().finite().min(0),
  runtimeMs: z.number().finite().min(0),
});

const VehicleSchema = z.object({
  id: z.string().min(1).max(128),
  code: z.string().min(1).max(64),
  name: z.string().min(1).max(120),
  depotCode: z.string().min(1).max(64),
  vehicleType: z.string().max(64).optional(),
  capacity: z.number().finite().min(0).max(10_000_000),
  costPerUnit: z.number().finite().min(0).max(1_000_000).default(0),
  fixedCost: z.number().finite().min(0).max(10_000_000).default(0),
  maxDistance: z.number().finite().min(0).max(10_000_000).optional(),
  fuelType: z.enum(['diesel', 'petrol', 'cng', 'ev']).optional(),
  mileageKmPerUnit: z.number().finite().positive().max(1000).optional(),
  driverCostPerRoute: z.number().finite().min(0).max(1_000_000).optional(),
  driverCostPerKm: z.number().finite().min(0).max(100_000).optional(),
  maintenanceCostPerKm: z.number().finite().min(0).max(100_000).optional(),
  otherExpensePerRoute: z.number().finite().min(0).max(1_000_000).optional(),
  gpsLat: z.number().finite().min(-90).max(90).optional(),
  gpsLng: z.number().finite().min(-180).max(180).optional(),
  gpsUpdatedAt: z.string().max(64).optional(),
  active: z.boolean(),
});

const CustomerSchema = z.object({
  id: z.string().min(1).max(128),
  code: z.string().min(1).max(64),
  name: z.string().min(1).max(120),
  x: z.number().finite(),
  y: z.number().finite(),
  lat: z.number().finite().min(-90).max(90).optional(),
  lng: z.number().finite().min(-180).max(180).optional(),
  demand: z.number().finite().min(0).max(10_000_000),
  eligibleDepots: z.array(z.string().max(64)).max(20).default([]),
  address: z.string().max(240).optional(),
  timeWindowStart: z.string().max(16).optional(),
  timeWindowEnd: z.string().max(16).optional(),
  serviceDurationMin: z.number().finite().min(0).max(1440).optional(),
  priority: z.enum(['standard', 'high', 'critical']).default('standard'),
});

const OptimizeBodySchema = z.object({
  depots: z.array(DepotSchema).min(1).max(100),
  vehicles: z.array(VehicleSchema).max(500).optional(),
  customers: z.array(CustomerSchema).min(1).max(400),
  coordinateMode: z.enum(['planar', 'geo']).default('planar'),
  distanceUnit: z.enum(['units', 'km', 'mi']).default('units'),
  costPerUnit: z.number().finite().min(0).max(1_000_000).default(0),
  fixedVehicleCost: z.number().finite().min(0).max(10_000_000).default(0),
  avgSpeedKmh: z.number().finite().min(1).max(500).default(40),
  algorithm: z
    .enum(['ortools', 'pyvrp', 'graph-matching', 'tabu', 'vns', 'hybrid'])
    .default('hybrid'),
  seconds: z.number().finite().min(1).max(60).default(4),
  seed: z.number().finite().default(0),
  fuelPrices: FuelPriceConfigSchema.optional(),
  historicalRuns: z.array(HistoricalRunMetricSchema).max(200).optional(),
  useOsrmMatrix: z.boolean().optional(),
  fetchRoadGeometry: z.boolean().optional(),
  label: z.string().max(120).optional(),
});

async function fetchWithTimeout(
  url: string,
  timeoutMs = 8000,
  userAgent = NOMINATIM_USER_AGENT,
): Promise<globalThis.Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      signal: controller.signal,
      headers: {
        'User-Agent': userAgent,
        Accept: 'application/json',
      },
    });
  } finally {
    clearTimeout(timer);
  }
}

async function tryOsrmTable(
  coords: Array<{ lat: number; lng: number }>,
  unit: 'km' | 'mi' | 'units',
): Promise<{ distMat: number[][]; durMat: number[][] } | { error: string }> {
  if (coords.length < 2) {
    return { error: 'At least 2 valid coordinates are required for an OSRM matrix.' };
  }
  if (coords.length > 60) {
    return { error: `OSRM public matrix limit is 60 locations (got ${coords.length}).` };
  }
  const coordStr = coords.map((c) => `${c.lng.toFixed(6)},${c.lat.toFixed(6)}`).join(';');
  const url = `${OSRM_BASE}/table/v1/driving/${coordStr}?annotations=distance,duration`;
  try {
    const res = await fetchWithTimeout(url, 9000);
    if (!res.ok) {
      return { error: `OSRM table service returned HTTP ${res.status}.` };
    }
    const text = await res.text();
    let data: {
      code?: string;
      message?: string;
      distances?: (number | null)[][];
      durations?: (number | null)[][];
    };
    try {
      data = JSON.parse(text);
    } catch {
      return { error: 'OSRM table service returned invalid JSON.' };
    }
    if (data.code !== 'Ok' || !data.distances || !data.durations) {
      return { error: data.message || `OSRM table failed (${data.code || 'unknown'}).` };
    }
    const scale = unit === 'mi' ? 0.000621371 : 0.001;
    const distMat = data.distances.map((row) => row.map((v) => (typeof v === 'number' ? v * scale : NaN)));
    const durMat = data.durations.map((row) => row.map((v) => (typeof v === 'number' ? v / 60 : NaN)));
    for (let i = 0; i < distMat.length; i++) {
      for (let j = 0; j < distMat.length; j++) {
        if (i !== j && !Number.isFinite(distMat[i][j])) {
          return { error: 'OSRM could not compute road paths between one or more location pairs (possible unreachable point).' };
        }
      }
    }
    return { distMat, durMat };
  } catch (err) {
    const isAbort = (err as Error)?.name === 'AbortError';
    return { error: isAbort ? 'OSRM matrix request timed out.' : 'OSRM matrix server is unreachable.' };
  }
}

interface OsrmRouteDetails {
  geometry: [number, number][]; // [lat, lng]
  distanceMeters: number;
  distanceKm: number;
  distanceMi: number;
  durationMin: number;
  legs: Array<{ distanceMeters: number; durationMin: number }>;
}

async function tryOsrmRouteDetails(
  points: Array<{ lat: number; lng: number }>,
): Promise<OsrmRouteDetails | { error: string }> {
  if (points.length < 2) {
    return { error: 'At least 2 waypoints are required for road routing.' };
  }
  if (points.length > 50) {
    return { error: `Route has ${points.length} waypoints; public OSRM cap is 50 per request.` };
  }
  const coordStr = points.map((p) => `${p.lng.toFixed(6)},${p.lat.toFixed(6)}`).join(';');
  const url = `${OSRM_BASE}/route/v1/driving/${coordStr}?overview=full&geometries=geojson&steps=false`;
  try {
    const res = await fetchWithTimeout(url, 8000);
    if (!res.ok) {
      return { error: `OSRM route service returned HTTP ${res.status}.` };
    }
    const text = await res.text();
    let data: {
      code?: string;
      message?: string;
      routes?: Array<{
        distance?: number;
        duration?: number;
        geometry?: { coordinates?: [number, number][] };
        legs?: Array<{ distance?: number; duration?: number }>;
      }>;
    };
    try {
      data = JSON.parse(text);
    } catch {
      return { error: 'OSRM route service returned invalid JSON.' };
    }
    const primary = data.routes?.[0];
    const coords = primary?.geometry?.coordinates;
    if (data.code !== 'Ok' || !primary || !Array.isArray(coords) || coords.length < 2) {
      return { error: data.message || `OSRM could not find a drivable road route (${data.code || 'NoRoute'}).` };
    }
    const geometry: [number, number][] = [];
    for (const pair of coords) {
      if (Array.isArray(pair) && pair.length >= 2) {
        const lng = Number(pair[0]);
        const lat = Number(pair[1]);
        if (Number.isFinite(lat) && Number.isFinite(lng) && lat >= -90 && lat <= 90 && lng >= -180 && lng <= 180) {
          geometry.push([lat, lng]);
        }
      }
    }
    if (geometry.length < 2) {
      return { error: 'OSRM returned invalid route geometry.' };
    }
    const distanceMeters = typeof primary.distance === 'number' && Number.isFinite(primary.distance) ? primary.distance : 0;
    const durationSec = typeof primary.duration === 'number' && Number.isFinite(primary.duration) ? primary.duration : 0;
    const legs = Array.isArray(primary.legs)
      ? primary.legs.map((leg) => ({
          distanceMeters: Number(leg.distance ?? 0),
          durationMin: Number(((leg.duration ?? 0) / 60).toFixed(2)),
        }))
      : [];
    return {
      geometry,
      distanceMeters: Number(distanceMeters.toFixed(1)),
      distanceKm: Number((distanceMeters / 1000).toFixed(3)),
      distanceMi: Number((distanceMeters * 0.000621371).toFixed(3)),
      durationMin: Number((durationSec / 60).toFixed(2)),
      legs,
    };
  } catch (err) {
    const isAbort = (err as Error)?.name === 'AbortError';
    return { error: isAbort ? 'OSRM route request timed out.' : 'OSRM routing server is unreachable.' };
  }
}

async function executeOptimizationJob(
  input: z.infer<typeof OptimizeBodySchema>,
  onProgress?: (evt: LiveProgressEvent) => void,
  signal?: AbortSignal,
  options?: { adaptive?: boolean },
) {
  let distanceMatrix: number[][] | undefined;
  let durationMatrixMin: number[][] | undefined;
  let distanceSource: 'euclidean' | 'haversine' | 'osrm' =
    input.coordinateMode === 'geo' ? 'haversine' : 'euclidean';
  const osrmNotes: string[] = [];

  if (input.coordinateMode === 'geo' && input.useOsrmMatrix) {
    const activeDepots = input.depots.filter((d) => d.active);
    const allCoords = [...activeDepots, ...input.customers].map((n) => ({
      lat: typeof n.lat === 'number' ? n.lat : n.y,
      lng: typeof n.lng === 'number' ? n.lng : n.x,
    }));
    const hasInvalid = allCoords.some(
      (c) => !Number.isFinite(c.lat) || c.lat < -90 || c.lat > 90 || !Number.isFinite(c.lng) || c.lng < -180 || c.lng > 180,
    );
    if (hasInvalid) {
      osrmNotes.push('OSRM matrix skipped: invalid lat/lng coordinates detected in dataset.');
    } else {
      const table = await tryOsrmTable(allCoords, input.distanceUnit);
      if ('distMat' in table) {
        distanceMatrix = table.distMat;
        durationMatrixMin = table.durMat;
        distanceSource = 'osrm';
        osrmNotes.push('OSRM road distance & duration matrix retrieved.');
      } else {
        osrmNotes.push(`OSRM unavailable (${table.error}) — distances fell back to Haversine great-circle approximation.`);
      }
    }
  }

  const solverInput = {
    ...input,
    fuelPrices: input.fuelPrices ?? createEmptyFuelPriceConfig(),
    distanceMatrix,
    durationMatrixMin,
    distanceSource,
  };

  await ensurePythonSolversDetected();
  const availableEngines = getAvailableAlgorithms();
  const externalRunner = (runInput: OptimizerInput, opts: RunOptions) =>
    runPythonAdapter(runInput.algorithm as 'pyvrp' | 'ortools', runInput, opts);

  let result = options?.adaptive
    ? await runAdaptiveOptimizationAsync(solverInput, {
        onProgress,
        signal,
        emitFinalResult: false,
        totalBudgetSec: Math.max(6, input.seconds * 2.5),
        historicalRuns: input.historicalRuns,
        availableEngines,
        externalRunner,
      })
    : input.algorithm === 'pyvrp' || input.algorithm === 'ortools'
      ? await runPythonAdapter(input.algorithm, solverInput, {
          onProgress,
          signal,
          emitFinalResult: false,
        })
      : await runOptimizationAsync(solverInput, {
          onProgress,
          signal,
          emitFinalResult: false,
        });

  if (!result.datasetAnalysis) {
    result.datasetAnalysis = analyzeDataset(solverInput);
  }

  if (input.coordinateMode === 'geo' && input.fetchRoadGeometry && !signal?.aborted) {
    const depMap = new Map(input.depots.map((d) => [d.code, d]));
    let roadOk = 0;
    let roadFail = 0;
    await Promise.all(
      result.routes.slice(0, 16).map(async (rt: OptimizedRoute) => {
        const dep = depMap.get(rt.depotCode);
        if (!dep) return;
        const dPt = {
          lat: typeof dep.lat === 'number' ? dep.lat : dep.y,
          lng: typeof dep.lng === 'number' ? dep.lng : dep.x,
        };
        const stopPts = rt.stops.map((s) => ({
          lat: typeof s.lat === 'number' ? s.lat : s.y,
          lng: typeof s.lng === 'number' ? s.lng : s.x,
        }));
        const details = await tryOsrmRouteDetails([dPt, ...stopPts, dPt]);
        if ('geometry' in details) {
          rt.geometry = details.geometry;
          rt.geometrySource = 'osrm';
          rt.roadDistance = input.distanceUnit === 'mi' ? details.distanceMi : details.distanceKm;
          rt.roadDurationMin = details.durationMin;
          roadOk += 1;
        } else {
          rt.geometrySource = 'straight';
          rt.geometryError = details.error;
          roadFail += 1;
        }
      }),
    );
    if (roadOk > 0) {
      osrmNotes.push(`OSRM road geometry loaded for ${roadOk}/${roadOk + roadFail} route(s).`);
    }
    if (roadFail > 0) {
      osrmNotes.push(`OSRM geometry unavailable for ${roadFail} route(s); those display dashed approximate paths.`);
    }
  }

  // Re-apply real INR fuel & operating cost engine using final road distances
  result = applyCostEngineToRun(
    result,
    input.vehicles,
    solverInput.fuelPrices,
    input.costPerUnit,
    input.fixedVehicleCost,
  );

  const unsupportedConstraints = detectUnsupportedConstraints(input, result.algorithm);
  const executionStatus: ExecutionStatus = result.feasible ? 'completed' : 'infeasible';
  result.executionStatus = executionStatus;
  result.unsupportedConstraints = unsupportedConstraints;

  const constraintNotes = unsupportedConstraints.map((n) => `Constraint note: ${n}`);
  result.log = [...osrmNotes, ...constraintNotes, ...result.log];
  return result;
}

async function startServer() {
  const app = express();

  // Strict JSON body parsing with clean JSON error response on malformed payloads
  app.use(express.json({ limit: '6mb' }));
  app.use((err: Error & { status?: number; type?: string }, _req: Request, res: Response, next: NextFunction) => {
    if (err?.type === 'entity.parse.failed' || err?.status === 400) {
      res.status(400).json({ error: 'Request body is not valid JSON.' });
      return;
    }
    if (err?.type === 'entity.too.large' || err?.status === 413) {
      res.status(413).json({ error: 'Uploaded dataset payload exceeds 6 MB limit.' });
      return;
    }
    next(err);
  });

  app.get('/api/health', async (_req: Request, res: Response) => {
    await ensurePythonSolversDetected();
    res.json({
      status: 'ok',
      solver: 'ts-mdcvrp-6algo-plus-pyvrp-ortools',
      algorithms: getAvailableAlgorithms(),
      pythonAvailable,
      pythonVersion: pythonVersion || undefined,
      pythonOrtoolsAvailable,
      pythonOrtoolsVersion: pythonOrtoolsVersion || undefined,
      pythonPyvrpAvailable,
      pythonPyvrpVersion: pythonPyvrpVersion || undefined,
      osrmEndpoint: OSRM_BASE,
      fuelPriceConfigured: Boolean(FUEL_PRICE_API_URL),
      mapConfig: {
        provider: 'OpenFreeMap + MapLibre GL + OpenStreetMap',
        styleUrl: MAP_STYLE_URL,
        lightStyleUrl: MAP_LIGHT_STYLE_URL,
        osrmEndpoint: OSRM_BASE,
        nominatimEndpoint: NOMINATIM_BASE,
        requiresApiKey: false,
      },
      version: '2.4.0',
    });
  });

  app.get('/api/solvers/status', async (_req: Request, res: Response) => {
    await ensurePythonSolversDetected();
    res.json({
      python: {
        available: pythonAvailable,
        version: pythonVersion || null,
      },
      nativeTypeScript: {
        available: true,
        algorithms: BASE_TS_ALGORITHMS,
      },
      pyvrp: {
        available: pythonPyvrpAvailable,
        version: pythonPyvrpVersion || null,
        repoUrl: 'https://github.com/PyVRP/PyVRP',
        license: 'MIT',
        adapter: 'ROUTIX/pyvrp_adapter.py',
        constraints: SOLVER_CONSTRAINT_MATRIX.pyvrp,
      },
      ortools: {
        available: pythonOrtoolsAvailable,
        version: pythonOrtoolsVersion || null,
        repoUrl: 'https://github.com/google/or-tools',
        license: 'Apache-2.0',
        adapter: 'ROUTIX/ortools_adapter.py',
        constraints: SOLVER_CONSTRAINT_MATRIX.ortools,
      },
      constraintMatrix: SOLVER_CONSTRAINT_MATRIX,
      activeAlgorithms: getAvailableAlgorithms(),
    });
  });

  // Honest INR fuel price endpoint — fetches live verified API only when configured via server env vars.
  app.get('/api/fuel-prices', async (_req: Request, res: Response) => {
    if (!FUEL_PRICE_API_URL) {
      const payload: FuelPriceApiResponse = {
        configured: false,
        status: 'unavailable',
        source: 'unconfigured',
        sourceName: 'Not configured',
        prices: { diesel: null, petrol: null, cng: null, ev: null },
        lastUpdated: null,
        message: 'No live fuel price API is configured on the server. Enter verified ₹/unit prices manually in Settings.',
      };
      res.json(payload);
      return;
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 7000);
    try {
      const headers: Record<string, string> = { Accept: 'application/json' };
      if (FUEL_PRICE_API_KEY) {
        headers.Authorization = `Bearer ${FUEL_PRICE_API_KEY}`;
      }
      const upstream = await fetch(FUEL_PRICE_API_URL, { signal: controller.signal, headers });
      if (!upstream.ok) {
        throw new Error(`Fuel price provider returned HTTP ${upstream.status}.`);
      }
      const raw = (await upstream.json()) as Record<string, unknown>;
      const numOrNull = (val: unknown): number | null => {
        const n = Number(val);
        return Number.isFinite(n) && n > 0 && n < 1000 ? n : null;
      };
      const prices = {
        diesel: numOrNull(raw.diesel),
        petrol: numOrNull(raw.petrol),
        cng: numOrNull(raw.cng),
        ev: numOrNull(raw.ev),
      };
      const hasAny = Object.values(prices).some((v) => v != null);
      if (!hasAny) {
        throw new Error('Fuel price provider response did not include valid numeric diesel/petrol/cng/ev fields.');
      }
      const payload: FuelPriceApiResponse = {
        configured: true,
        status: 'live',
        source: 'live',
        sourceName: typeof raw.sourceName === 'string' && raw.sourceName.trim() ? raw.sourceName.trim() : new URL(FUEL_PRICE_API_URL).hostname,
        location: typeof raw.location === 'string' ? raw.location.trim() : undefined,
        prices,
        lastUpdated: typeof raw.updatedAt === 'string' ? raw.updatedAt : new Date().toISOString(),
        message: 'Verified live INR fuel prices loaded.',
      };
      res.json(payload);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to reach live fuel price provider.';
      const payload: FuelPriceApiResponse = {
        configured: true,
        status: 'unavailable',
        source: 'unconfigured',
        sourceName: 'Live API unavailable',
        prices: { diesel: null, petrol: null, cng: null, ev: null },
        lastUpdated: null,
        message: msg,
      };
      res.status(502).json(payload);
    } finally {
      clearTimeout(timer);
    }
  });

  // Real dataset validation endpoint
  app.post('/api/validate-dataset', (req: Request, res: Response) => {
    const parsed = OptimizeBodySchema.partial().safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        valid: false,
        errors: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
        warnings: [],
      });
      return;
    }
    const result = validateDatasetPreCheck({
      depots: parsed.data.depots ?? [],
      vehicles: parsed.data.vehicles ?? [],
      customers: parsed.data.customers ?? [],
      coordinateMode: parsed.data.coordinateMode ?? 'planar',
      distanceUnit: parsed.data.distanceUnit ?? 'units',
      costPerUnit: parsed.data.costPerUnit ?? 0,
      fixedVehicleCost: parsed.data.fixedVehicleCost ?? 0,
      avgSpeedKmh: parsed.data.avgSpeedKmh ?? 40,
      algorithm: 'hybrid',
      seconds: 2,
      seed: 0,
    });
    res.json(result);
  });

  // Adaptive multi-algorithm NDJSON streaming optimization endpoint
  app.post('/api/optimize/adaptive/stream', async (req: Request, res: Response) => {
    const parsed = OptimizeBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Invalid optimization request payload.',
        details: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
      });
      return;
    }

    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const abortController = new AbortController();
    let timedOut = false;
    const timeoutSec = Math.max(8, parsed.data.seconds * 3) + 30;
    const hardTimeout = setTimeout(() => {
      timedOut = true;
      abortController.abort();
    }, timeoutSec * 1000);
    let closed = false;

    const writeEvent = (evt: LiveProgressEvent) => {
      if (closed || res.writableEnded) return;
      try {
        res.write(`${JSON.stringify(evt)}\n`);
      } catch {
        closed = true;
        abortController.abort();
      }
    };

    res.on('close', () => {
      if (!res.writableEnded) {
        closed = true;
        abortController.abort();
      }
    });

    try {
      const result = await executeOptimizationJob(parsed.data, writeEvent, abortController.signal, { adaptive: true });
      const execStatus: ExecutionStatus = result.feasible ? 'completed' : 'infeasible';
      writeEvent({
        type: 'result',
        stage: 'final-results',
        stageStatus: result.feasible ? 'done' : 'warning',
        executionStatus: execStatus,
        percent: 100,
        message: result.feasible
          ? `Adaptive run finished (${result.algorithm.toUpperCase()}): ${result.totalDistance.toFixed(2)} ${result.distanceUnit} across ${result.routeCount} routes.`
          : `Finished with ${result.unassignedCustomers.length} unassigned customer(s) and ${result.errors.length} constraint issue(s).`,
        algorithm: result.algorithm,
        selectedAlgorithm: result.algorithm,
        elapsedMs: result.runtimeMs,
        customersAssigned: result.routes.reduce((a, r) => a + r.customers.length, 0),
        customersTotal: parsed.data.customers.length,
        customersUnassigned: result.unassignedCustomers.length,
        vehiclesAllocated: result.routeCount,
        vehiclesTotal: result.vehicleAllocations.filter((v) => v.status !== 'inactive').length,
        routesGenerated: result.routeCount,
        bestDistance: result.totalDistance,
        validationStatus: result.feasible ? 'feasible' : 'infeasible',
        analysis: result.datasetAnalysis,
        evaluations: result.adaptiveReport?.evaluations,
        result,
      });
    } catch (err) {
      const isTimeout = timedOut || (err instanceof Error && err.name === 'TimeoutError');
      const msg = isTimeout
        ? `Adaptive optimization timed out after ${timeoutSec}s.`
        : err instanceof Error
          ? err.message
          : 'Adaptive optimization failed unexpectedly.';
      writeEvent({
        type: 'error',
        stage: 'algorithm',
        stageStatus: 'error',
        executionStatus: isTimeout ? 'timed-out' : 'failed',
        percent: 100,
        message: msg,
        error: msg,
        elapsedMs: 0,
        customersAssigned: 0,
        customersTotal: parsed.data.customers.length,
        customersUnassigned: parsed.data.customers.length,
        vehiclesAllocated: 0,
        vehiclesTotal: 0,
        routesGenerated: 0,
        validationStatus: 'error',
      });
    } finally {
      clearTimeout(hardTimeout);
      if (!res.writableEnded) res.end();
    }
  });

  // Real-time NDJSON streaming optimization endpoint
  app.post('/api/optimize/stream', async (req: Request, res: Response) => {
    const parsed = OptimizeBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Invalid optimization request payload.',
        details: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
      });
      return;
    }

    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const abortController = new AbortController();
    let timedOut = false;
    const timeoutSec = parsed.data.seconds + 25;
    const hardTimeout = setTimeout(() => {
      timedOut = true;
      abortController.abort();
    }, timeoutSec * 1000);
    let closed = false;

    const writeEvent = (evt: LiveProgressEvent) => {
      if (closed || res.writableEnded) return;
      try {
        res.write(`${JSON.stringify(evt)}\n`);
      } catch {
        closed = true;
        abortController.abort();
      }
    };

    res.on('close', () => {
      if (!res.writableEnded) {
        closed = true;
        abortController.abort();
      }
    });

    try {
      const result = await executeOptimizationJob(parsed.data, writeEvent, abortController.signal);
      const execStatus: ExecutionStatus = result.feasible ? 'completed' : 'infeasible';
      // Emit final enriched result (including OSRM road geometry & INR cost engine)
      writeEvent({
        type: 'result',
        stage: 'final-results',
        stageStatus: result.feasible ? 'done' : 'warning',
        executionStatus: execStatus,
        percent: 100,
        message: result.feasible
          ? `Feasible: ${result.totalDistance.toFixed(2)} ${result.distanceUnit} across ${result.routeCount} routes.`
          : `Finished with ${result.unassignedCustomers.length} unassigned customer(s) and ${result.errors.length} constraint issue(s).`,
        algorithm: result.algorithm,
        selectedAlgorithm: result.algorithm,
        elapsedMs: result.runtimeMs,
        customersAssigned: result.routes.reduce((a, r) => a + r.customers.length, 0),
        customersTotal: parsed.data.customers.length,
        customersUnassigned: result.unassignedCustomers.length,
        vehiclesAllocated: result.routeCount,
        vehiclesTotal: result.vehicleAllocations.filter((v) => v.status !== 'inactive').length,
        routesGenerated: result.routeCount,
        bestDistance: result.totalDistance,
        validationStatus: result.feasible ? 'feasible' : 'infeasible',
        analysis: result.datasetAnalysis,
        result,
      });
    } catch (err) {
      const isTimeout = timedOut || (err instanceof Error && err.name === 'TimeoutError');
      const msg = isTimeout
        ? `Optimization timed out after ${timeoutSec}s.`
        : err instanceof Error
          ? err.message
          : 'Optimization failed unexpectedly.';
      writeEvent({
        type: 'error',
        stage: 'algorithm',
        stageStatus: 'error',
        executionStatus: isTimeout ? 'timed-out' : 'failed',
        percent: 100,
        message: msg,
        error: msg,
        algorithm: parsed.data.algorithm,
        elapsedMs: 0,
        customersAssigned: 0,
        customersTotal: parsed.data.customers.length,
        customersUnassigned: parsed.data.customers.length,
        vehiclesAllocated: 0,
        vehiclesTotal: 0,
        routesGenerated: 0,
        validationStatus: 'error',
      });
    } finally {
      clearTimeout(hardTimeout);
      if (!res.writableEnded) res.end();
    }
  });

  // Standard JSON optimization endpoint (fallback & API consumers)
  app.post('/api/optimize', async (req: Request, res: Response) => {
    const parsed = OptimizeBodySchema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Invalid optimization request payload.',
        details: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
      });
      return;
    }

    try {
      const result = await executeOptimizationJob(parsed.data);
      res.json(result);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Optimization failed.';
      res.status(400).json({ error: msg });
    }
  });

  // Real OSRM road route endpoint — never fakes road paths on failure
  app.post('/api/osrm/route', async (req: Request, res: Response) => {
    const Schema = z.object({
      points: z
        .array(z.object({ lat: z.number().finite().min(-90).max(90), lng: z.number().finite().min(-180).max(180) }))
        .min(2)
        .max(50),
    });
    const parsed = Schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Invalid route waypoints.',
        details: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
      });
      return;
    }
    const details = await tryOsrmRouteDetails(parsed.data.points);
    if ('geometry' in details) {
      res.json({ source: 'osrm', ...details });
    } else {
      res.status(502).json({
        error: details.error,
        source: 'unavailable',
      });
    }
  });

  // Real OSRM distance & duration matrix endpoint
  app.post('/api/osrm/matrix', async (req: Request, res: Response) => {
    const Schema = z.object({
      points: z
        .array(z.object({ lat: z.number().finite().min(-90).max(90), lng: z.number().finite().min(-180).max(180) }))
        .min(2)
        .max(60),
      unit: z.enum(['km', 'mi', 'units']).default('km'),
    });
    const parsed = Schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({
        error: 'Invalid coordinate list for OSRM matrix.',
        details: parsed.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`),
      });
      return;
    }
    const matrix = await tryOsrmTable(parsed.data.points, parsed.data.unit);
    if ('distMat' in matrix) {
      res.json({
        source: 'osrm',
        unit: parsed.data.unit,
        distances: matrix.distMat,
        durationsMin: matrix.durMat,
      });
    } else {
      res.status(502).json({ error: matrix.error, source: 'unavailable' });
    }
  });

  // Policy-compliant Nominatim forward geocoding (<= 1 req/sec throttle + 24h cache)
  app.get('/api/geocode/search', async (req: Request, res: Response) => {
    const q = String(req.query.q ?? '').trim();
    const limitRaw = Number(req.query.limit ?? 5);
    const limit = Number.isFinite(limitRaw) ? Math.max(1, Math.min(8, Math.floor(limitRaw))) : 5;

    if (q.length < 2 || q.length > 200) {
      res.status(400).json({ error: 'Search query must be between 2 and 200 characters.' });
      return;
    }

    const cacheKey = `search:${limit}:${q.toLowerCase()}`;
    const cached = getGeocodeCached<unknown[]>(cacheKey);
    if (cached) {
      res.json({ results: cached, cached: true, source: 'nominatim', query: q });
      return;
    }

    try {
      const results = await runThrottledNominatim(async () => {
        const url = new URL(`${NOMINATIM_BASE}/search`);
        url.searchParams.set('q', q);
        url.searchParams.set('format', 'jsonv2');
        url.searchParams.set('addressdetails', '1');
        url.searchParams.set('limit', String(limit));

        const upstream = await fetchWithTimeout(url.toString(), 9000, NOMINATIM_USER_AGENT);
        if (upstream.status === 429) {
          throw new Error('RATE_LIMIT');
        }
        if (!upstream.ok) {
          throw new Error(`HTTP_${upstream.status}`);
        }
        const rawText = await upstream.text();
        let rows: Array<Record<string, unknown>>;
        try {
          rows = JSON.parse(rawText);
        } catch {
          throw new Error('MALFORMED_JSON');
        }
        if (!Array.isArray(rows)) throw new Error('MALFORMED_JSON');

        return rows
          .map((row) => {
            const lat = Number(row.lat);
            const lng = Number(row.lon);
            if (!Number.isFinite(lat) || !Number.isFinite(lng) || lat < -90 || lat > 90 || lng < -180 || lng > 180) {
              return null;
            }
            return {
              displayName: String(row.display_name ?? ''),
              lat,
              lng,
              type: String(row.type ?? ''),
              category: String(row.category ?? row.class ?? ''),
              importance: Number(row.importance ?? 0),
              address:
                row.address && typeof row.address === 'object'
                  ? (row.address as Record<string, string>)
                  : undefined,
            };
          })
          .filter(Boolean);
      });

      setGeocodeCached(cacheKey, results);
      res.json({ results, cached: false, source: 'nominatim', query: q });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'UNKNOWN';
      if (msg === 'RATE_LIMIT') {
        res.status(429).json({ error: 'Nominatim rate limit reached. Wait a moment and retry.' });
        return;
      }
      if (msg === 'MALFORMED_JSON') {
        res.status(502).json({ error: 'Geocoding service returned malformed JSON.' });
        return;
      }
      if ((err as Error)?.name === 'AbortError') {
        res.status(504).json({ error: 'Geocoding request timed out. Please retry.' });
        return;
      }
      res.status(502).json({ error: `Geocoding service error (${msg}).` });
    }
  });

  // Policy-compliant Nominatim reverse geocoding
  app.get('/api/geocode/reverse', async (req: Request, res: Response) => {
    const lat = Number(req.query.lat);
    const lng = Number(req.query.lng);
    if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) {
      res.status(400).json({ error: 'Valid latitude (-90..90) and longitude (-180..180) are required.' });
      return;
    }

    const cacheKey = `rev:${lat.toFixed(5)}:${lng.toFixed(5)}`;
    const cached = getGeocodeCached<{ displayName: string; lat: number; lng: number; address?: Record<string, string> }>(
      cacheKey,
    );
    if (cached) {
      res.json({ ...cached, cached: true, source: 'nominatim' });
      return;
    }

    try {
      const result = await runThrottledNominatim(async () => {
        const url = new URL(`${NOMINATIM_BASE}/reverse`);
        url.searchParams.set('lat', lat.toFixed(6));
        url.searchParams.set('lon', lng.toFixed(6));
        url.searchParams.set('format', 'jsonv2');
        url.searchParams.set('addressdetails', '1');

        const upstream = await fetchWithTimeout(url.toString(), 9000, NOMINATIM_USER_AGENT);
        if (upstream.status === 429) throw new Error('RATE_LIMIT');
        if (!upstream.ok) throw new Error(`HTTP_${upstream.status}`);
        const data = JSON.parse(await upstream.text()) as {
          error?: string;
          display_name?: string;
          address?: Record<string, string>;
        };
        if (data.error || !data.display_name) {
          throw new Error(data.error || 'NOT_FOUND');
        }
        return {
          displayName: String(data.display_name),
          lat,
          lng,
          address: data.address,
        };
      });

      setGeocodeCached(cacheKey, result);
      res.json({ ...result, cached: false, source: 'nominatim' });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'UNKNOWN';
      if (msg === 'RATE_LIMIT') {
        res.status(429).json({ error: 'Nominatim rate limit reached. Wait a moment and retry.' });
        return;
      }
      if (msg === 'NOT_FOUND') {
        res.status(404).json({ error: 'No street address found for those coordinates.' });
        return;
      }
      if ((err as Error)?.name === 'AbortError') {
        res.status(504).json({ error: 'Reverse geocoding timed out.' });
        return;
      }
      res.status(502).json({ error: `Reverse geocoding failed (${msg}).` });
    }
  });

  app.post('/api/validate', (req: Request, res: Response) => {
    const Schema = z.object({
      depots: z.array(DepotSchema),
      customers: z.array(CustomerSchema),
      vehicles: z.array(VehicleSchema).optional(),
      routes: z.array(z.any()),
      coordinateMode: z.enum(['planar', 'geo']).default('planar'),
      distanceUnit: z.enum(['units', 'km', 'mi']).default('units'),
    });
    const parsed = Schema.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ error: 'Invalid validation payload.' });
      return;
    }
    const errors = validateRoutes(
      parsed.data.depots,
      parsed.data.customers,
      parsed.data.routes as OptimizedRoute[],
      parsed.data.coordinateMode,
      parsed.data.distanceUnit,
      parsed.data.vehicles,
    );
    res.json({ feasible: errors.length === 0, errors });
  });

  // Always return JSON for unknown /api/* routes (prevents Vite HTML "Not valid JSON" crashes!)
  app.use('/api/*', (_req: Request, res: Response) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  // Global Express JSON error handler
  app.use((err: unknown, req: Request, res: Response, next: NextFunction) => {
    if (res.headersSent) {
      next(err);
      return;
    }
    const message = err instanceof Error ? err.message : 'Internal server error.';
    if (req.path.startsWith('/api/')) {
      res.status(500).json({ error: message });
      return;
    }
    next(err);
  });

  if (process.env.NODE_ENV === 'production') {
    const distDir = path.resolve(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  } else {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`ROUTIX server listening on http://localhost:${PORT}`);
  });
}

startServer();
