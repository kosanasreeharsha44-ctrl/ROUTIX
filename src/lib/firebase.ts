import { initializeApp } from 'firebase/app';
import {
  getAuth,
  GoogleAuthProvider,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocFromServer,
  getDocs,
  getFirestore,
  limit,
  query,
  serverTimestamp,
  setDoc,
  updateDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import firebaseConfig from '../../firebase-applet-config.json';
import type { Customer, Depot, OptimizationRun, Vehicle, Workspace } from '../types/routix.ts';

const app = initializeApp(firebaseConfig);
export const db = getFirestore(app, firebaseConfig.firestoreDatabaseId);
export const auth = getAuth(app);
const googleProvider = new GoogleAuthProvider();

export const OperationType = {
  CREATE: 'create',
  UPDATE: 'update',
  DELETE: 'delete',
  LIST: 'list',
  GET: 'get',
  WRITE: 'write',
} as const;

export type OperationTypeValue = (typeof OperationType)[keyof typeof OperationType];

export interface FirestoreErrorInfo {
  error: string;
  operationType: OperationTypeValue;
  path: string | null;
  authInfo: {
    userId?: string | null;
    email?: string | null;
    emailVerified?: boolean | null;
    isAnonymous?: boolean | null;
    tenantId?: string | null;
    providerInfo?: {
      providerId?: string | null;
      email?: string | null;
    }[];
  };
}

export function handleFirestoreError(
  error: unknown,
  operationType: OperationTypeValue,
  path: string | null,
): never {
  const errInfo: FirestoreErrorInfo = {
    error: error instanceof Error ? error.message : String(error),
    authInfo: {
      userId: auth.currentUser?.uid,
      email: auth.currentUser?.email,
      emailVerified: auth.currentUser?.emailVerified,
      isAnonymous: auth.currentUser?.isAnonymous,
      tenantId: auth.currentUser?.tenantId,
      providerInfo:
        auth.currentUser?.providerData?.map((provider) => ({
          providerId: provider.providerId,
          email: provider.email,
        })) || [],
    },
    operationType,
    path,
  };
  console.error('Firestore Error:', JSON.stringify(errInfo));
  throw new Error(JSON.stringify(errInfo));
}

let connectionTested = false;
export async function testFirestoreConnection(): Promise<'connected' | 'offline' | 'error'> {
  if (connectionTested) return 'connected';
  connectionTested = true;
  try {
    await getDocFromServer(doc(db, 'test', 'connection'));
    return 'connected';
  } catch (error) {
    if (error instanceof Error && error.message.toLowerCase().includes('the client is offline')) {
      console.error('Please check your Firebase configuration.');
      return 'offline';
    }
    // Permission denied proves Firestore responded securely to the default-deny rule
    return 'connected';
  }
}

export function sanitizeId(raw: string): string {
  const cleaned = raw.replace(/[^a-zA-Z0-9_-]/g, '-').slice(0, 100);
  return cleaned.length > 0 ? cleaned : `id-${Date.now()}`;
}

export async function signInWithGoogle(): Promise<User> {
  const cred = await signInWithPopup(auth, googleProvider);
  const user = cred.user;
  const userPath = `users/${user.uid}`;
  try {
    const snap = await getDoc(doc(db, 'users', user.uid));
    if (!snap.exists()) {
      await setDoc(doc(db, 'users', user.uid), {
        uid: user.uid,
        displayName: (user.displayName || user.email || 'ROUTIX User').slice(0, 120),
        email: (user.email || '').slice(0, 200),
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });
    } else {
      await updateDoc(doc(db, 'users', user.uid), {
        displayName: (user.displayName || user.email || 'ROUTIX User').slice(0, 120),
        email: (user.email || '').slice(0, 200),
        updatedAt: serverTimestamp(),
      });
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, userPath);
  }
  return user;
}

export async function signOutUser(): Promise<void> {
  await signOut(auth);
}

export interface WorkspaceBundle {
  workspace: Workspace;
  depots: Depot[];
  vehicles: Vehicle[];
  customers: Customer[];
  runs: OptimizationRun[];
}

export async function loadUserWorkspaces(uid: string): Promise<Workspace[]> {
  const path = 'workspaces';
  try {
    const q = query(collection(db, path), where('ownerId', '==', uid), limit(50));
    const snap = await getDocs(q);
    return snap.docs.map((d) => {
      const data = d.data();
      return {
        id: d.id,
        name: String(data.name ?? 'Untitled'),
        description: String(data.description ?? ''),
        coordinateMode: data.coordinateMode === 'geo' ? 'geo' : 'planar',
        distanceUnit: data.distanceUnit === 'km' || data.distanceUnit === 'mi' ? data.distanceUnit : 'units',
        costPerUnit: Number(data.costPerUnit ?? 0),
        fixedVehicleCost: Number(data.fixedVehicleCost ?? 0),
        avgSpeedKmh: Number(data.avgSpeedKmh ?? 40),
        createdAt: data.createdAt?.toDate?.()?.toISOString?.() ?? new Date().toISOString(),
        updatedAt: data.updatedAt?.toDate?.()?.toISOString?.() ?? new Date().toISOString(),
        synced: true,
      };
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.LIST, path);
  }
}

export async function loadWorkspaceBundle(uid: string, workspace: Workspace): Promise<WorkspaceBundle> {
  const wsId = sanitizeId(workspace.id);
  const [depSnap, vehSnap, custSnap, runSnap] = await Promise.all([
    getDocs(query(collection(db, `workspaces/${wsId}/depots`), where('ownerId', '==', uid), limit(100))).catch((e) =>
      handleFirestoreError(e, OperationType.LIST, `workspaces/${wsId}/depots`),
    ),
    getDocs(query(collection(db, `workspaces/${wsId}/vehicles`), where('ownerId', '==', uid), limit(200))).catch((e) =>
      handleFirestoreError(e, OperationType.LIST, `workspaces/${wsId}/vehicles`),
    ),
    getDocs(query(collection(db, `workspaces/${wsId}/customers`), where('ownerId', '==', uid), limit(250))).catch((e) =>
      handleFirestoreError(e, OperationType.LIST, `workspaces/${wsId}/customers`),
    ),
    getDocs(query(collection(db, `workspaces/${wsId}/runs`), where('ownerId', '==', uid), limit(50))).catch((e) =>
      handleFirestoreError(e, OperationType.LIST, `workspaces/${wsId}/runs`),
    ),
  ]);

  const depots: Depot[] = depSnap.docs.map((d) => {
    const x = d.data();
    return {
      id: d.id,
      code: String(x.code),
      name: String(x.name),
      x: Number(x.x),
      y: Number(x.y),
      ...(typeof x.lat === 'number' ? { lat: x.lat } : {}),
      ...(typeof x.lng === 'number' ? { lng: x.lng } : {}),
      vehicles: Number(x.vehicles),
      capacity: Number(x.capacity),
      ...(typeof x.address === 'string' ? { address: x.address } : {}),
      ...(typeof x.operatingHoursStart === 'string' && x.operatingHoursStart ? { operatingHoursStart: x.operatingHoursStart } : {}),
      ...(typeof x.operatingHoursEnd === 'string' && x.operatingHoursEnd ? { operatingHoursEnd: x.operatingHoursEnd } : {}),
      ...(typeof x.maxDailyOrders === 'number' ? { maxDailyOrders: x.maxDailyOrders } : {}),
      active: Boolean(x.active),
    };
  });

  const vehicles: Vehicle[] = vehSnap.docs.map((d) => {
    const x = d.data();
    return {
      id: d.id,
      code: String(x.code),
      name: String(x.name),
      depotCode: String(x.depotCode),
      ...(typeof x.vehicleType === 'string' && x.vehicleType ? { vehicleType: x.vehicleType } : {}),
      capacity: Number(x.capacity),
      costPerUnit: Number(x.costPerUnit),
      fixedCost: Number(x.fixedCost),
      ...(typeof x.maxDistance === 'number' ? { maxDistance: x.maxDistance } : {}),
      ...(x.fuelType === 'diesel' || x.fuelType === 'petrol' || x.fuelType === 'cng' || x.fuelType === 'ev'
        ? { fuelType: x.fuelType }
        : {}),
      ...(typeof x.mileageKmPerUnit === 'number' ? { mileageKmPerUnit: x.mileageKmPerUnit } : {}),
      ...(typeof x.driverCostPerRoute === 'number' ? { driverCostPerRoute: x.driverCostPerRoute } : {}),
      ...(typeof x.driverCostPerKm === 'number' ? { driverCostPerKm: x.driverCostPerKm } : {}),
      ...(typeof x.maintenanceCostPerKm === 'number' ? { maintenanceCostPerKm: x.maintenanceCostPerKm } : {}),
      ...(typeof x.otherExpensePerRoute === 'number' ? { otherExpensePerRoute: x.otherExpensePerRoute } : {}),
      ...(typeof x.gpsLat === 'number' ? { gpsLat: x.gpsLat } : {}),
      ...(typeof x.gpsLng === 'number' ? { gpsLng: x.gpsLng } : {}),
      ...(typeof x.gpsUpdatedAt === 'string' && x.gpsUpdatedAt ? { gpsUpdatedAt: x.gpsUpdatedAt } : {}),
      active: Boolean(x.active),
    };
  });

  const customers: Customer[] = custSnap.docs.map((d) => {
    const x = d.data();
    return {
      id: d.id,
      code: String(x.code),
      name: String(x.name),
      x: Number(x.x),
      y: Number(x.y),
      ...(typeof x.lat === 'number' ? { lat: x.lat } : {}),
      ...(typeof x.lng === 'number' ? { lng: x.lng } : {}),
      demand: Number(x.demand),
      eligibleDepots: Array.isArray(x.eligibleDepots) ? x.eligibleDepots.slice(0, 20).map(String) : [],
      ...(typeof x.address === 'string' ? { address: x.address } : {}),
      ...(typeof x.timeWindowStart === 'string' && x.timeWindowStart ? { timeWindowStart: x.timeWindowStart } : {}),
      ...(typeof x.timeWindowEnd === 'string' && x.timeWindowEnd ? { timeWindowEnd: x.timeWindowEnd } : {}),
      ...(typeof x.serviceDurationMin === 'number' ? { serviceDurationMin: x.serviceDurationMin } : {}),
      priority: x.priority === 'high' || x.priority === 'critical' ? x.priority : 'standard',
    };
  });

  const runs: OptimizationRun[] = runSnap.docs
    .map((d) => {
      const x = d.data();
      const routes = Array.isArray(x.routes) ? x.routes : [];
      const totalDemand = routes.reduce((acc: number, r: { load?: number }) => acc + Number(r.load ?? 0), 0);
      const totalCap = routes.reduce(
        (acc: number, r: { vehicleCapacity?: number }) => acc + Number(r.vehicleCapacity ?? 0),
        0,
      );
      const totalVar = routes.reduce((acc: number, r: { variableCost?: number }) => acc + Number(r.variableCost ?? 0), 0);
      const totalFix = routes.reduce((acc: number, r: { fixedCost?: number }) => acc + Number(r.fixedCost ?? 0), 0);
      return {
        id: d.id,
        workspaceId: wsId,
        label: String(x.label),
        algorithm: x.algorithm,
        ...(typeof x.engineVersion === 'string' && x.engineVersion ? { engineVersion: x.engineVersion } : {}),
        seconds: Number(x.seconds),
        runtimeMs: Number(x.runtimeMs),
        seed: Number(x.seed),
        coordinateMode: x.coordinateMode === 'geo' ? 'geo' : 'planar',
        distanceSource: x.distanceSource,
        distanceUnit: x.distanceUnit,
        totalDistance: Number(x.totalDistance),
        totalCost: Number(x.totalCost),
        totalVariableCost: Number(totalVar.toFixed(2)),
        totalFixedCost: Number(totalFix.toFixed(2)),
        totalDurationMin: Number(x.totalDurationMin),
        totalDemandServed: Number(totalDemand.toFixed(2)),
        totalCapacityDeployed: Number(totalCap.toFixed(2)),
        routeCount: Number(x.routeCount),
        vehicleUtilizationPct: Number(x.vehicleUtilizationPct),
        feasible: Boolean(x.feasible),
        ...(typeof x.executionStatus === 'string' ? { executionStatus: x.executionStatus } : {}),
        ...(Array.isArray(x.unsupportedConstraints) ? { unsupportedConstraints: x.unsupportedConstraints.map(String) } : {}),
        ...(typeof x.capacityViolations === 'number' ? { capacityViolations: x.capacityViolations } : {}),
        errors: Array.isArray(x.errors) ? x.errors.map(String) : [],
        routes,
        history: Array.isArray(x.history) ? x.history : [],
        log: Array.isArray(x.log) ? x.log.map(String) : [],
        unassignedCustomers: Array.isArray(x.unassignedCustomers) ? x.unassignedCustomers : [],
        depotAssignments: Array.isArray(x.depotAssignments) ? x.depotAssignments : [],
        vehicleAllocations: Array.isArray(x.vehicleAllocations) ? x.vehicleAllocations : [],
        stages: Array.isArray(x.stages) ? x.stages : [],
        createdAt: x.createdAt?.toDate?.()?.toISOString?.() ?? new Date().toISOString(),
        synced: true,
      } as OptimizationRun;
    })
    .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));

  return { workspace, depots, vehicles, customers, runs };
}

export async function saveWorkspaceToCloud(
  uid: string,
  bundle: WorkspaceBundle,
): Promise<void> {
  const wsId = sanitizeId(bundle.workspace.id);
  const wsRef = doc(db, 'workspaces', wsId);
  const existing = await getDoc(wsRef).catch((e) =>
    handleFirestoreError(e, OperationType.GET, `workspaces/${wsId}`),
  );

  const wsPayload = {
    ownerId: uid,
    name: bundle.workspace.name.slice(0, 120) || 'ROUTIX Workspace',
    description: (bundle.workspace.description || '').slice(0, 500),
    coordinateMode: bundle.workspace.coordinateMode,
    distanceUnit: bundle.workspace.distanceUnit,
    costPerUnit: Math.max(0, Math.min(1000000, Number(bundle.workspace.costPerUnit) || 0)),
    fixedVehicleCost: Math.max(0, Math.min(10000000, Number(bundle.workspace.fixedVehicleCost) || 0)),
    avgSpeedKmh: Math.max(1, Math.min(500, Number(bundle.workspace.avgSpeedKmh) || 40)),
    updatedAt: serverTimestamp(),
  };

  try {
    if (!existing.exists()) {
      await setDoc(wsRef, { ...wsPayload, createdAt: serverTimestamp() });
    } else {
      await updateDoc(wsRef, wsPayload);
    }
  } catch (error) {
    handleFirestoreError(error, OperationType.WRITE, `workspaces/${wsId}`);
  }

  // Track existing subcollection IDs when updating an existing workspace so immutable createdAt is never overwritten
  const existingDepotIds = new Set<string>();
  const existingVehicleIds = new Set<string>();
  const existingCustomerIds = new Set<string>();

  if (existing.exists()) {
    const [depSnap, vehSnap, custSnap] = await Promise.all([
      getDocs(query(collection(db, `workspaces/${wsId}/depots`), where('ownerId', '==', uid), limit(200))).catch((e) =>
        handleFirestoreError(e, OperationType.LIST, `workspaces/${wsId}/depots`),
      ),
      getDocs(query(collection(db, `workspaces/${wsId}/vehicles`), where('ownerId', '==', uid), limit(300))).catch((e) =>
        handleFirestoreError(e, OperationType.LIST, `workspaces/${wsId}/vehicles`),
      ),
      getDocs(query(collection(db, `workspaces/${wsId}/customers`), where('ownerId', '==', uid), limit(400))).catch((e) =>
        handleFirestoreError(e, OperationType.LIST, `workspaces/${wsId}/customers`),
      ),
    ]);
    depSnap.forEach((d) => existingDepotIds.add(d.id));
    vehSnap.forEach((d) => existingVehicleIds.add(d.id));
    custSnap.forEach((d) => existingCustomerIds.add(d.id));
  }

  const clampNum = (val: unknown, minVal: number, maxVal: number, fallback = 0): number => {
    const n = Number(val);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(minVal, Math.min(maxVal, n));
  };

  // Batch write/delete depots, vehicles, customers (respecting Firestore 500 op limit per batch)
  const ops: Array<{ mode: 'set' | 'update' | 'delete'; ref: ReturnType<typeof doc>; data?: Record<string, unknown> }> = [];
  const nextDepotIds = new Set<string>();
  const nextVehicleIds = new Set<string>();
  const nextCustomerIds = new Set<string>();

  for (const dep of bundle.depots.slice(0, 100)) {
    const depId = sanitizeId(dep.id);
    nextDepotIds.add(depId);
    const isUpdate = existingDepotIds.has(depId);
    const data: Record<string, unknown> = {
      code: (dep.code || depId).slice(0, 64),
      name: (dep.name || dep.code || depId).slice(0, 120),
      x: clampNum(dep.x, -1000000, 1000000, 0),
      y: clampNum(dep.y, -1000000, 1000000, 0),
      vehicles: Math.max(0, Math.min(500, Math.floor(Number(dep.vehicles) || 0))),
      capacity: clampNum(dep.capacity, 0, 10000000, 0),
      active: Boolean(dep.active),
      updatedAt: serverTimestamp(),
    };
    if (!isUpdate) {
      data.ownerId = uid;
      data.workspaceId = wsId;
      data.createdAt = serverTimestamp();
    }
    if (typeof dep.lat === 'number' && Number.isFinite(dep.lat) && dep.lat >= -90 && dep.lat <= 90) data.lat = dep.lat;
    if (typeof dep.lng === 'number' && Number.isFinite(dep.lng) && dep.lng >= -180 && dep.lng <= 180) data.lng = dep.lng;
    if (dep.address) data.address = dep.address.slice(0, 240);
    if (dep.operatingHoursStart) data.operatingHoursStart = dep.operatingHoursStart.slice(0, 16);
    if (dep.operatingHoursEnd) data.operatingHoursEnd = dep.operatingHoursEnd.slice(0, 16);
    if (typeof dep.maxDailyOrders === 'number' && Number.isFinite(dep.maxDailyOrders) && dep.maxDailyOrders >= 0) {
      data.maxDailyOrders = Math.min(100000, Math.floor(dep.maxDailyOrders));
    }
    ops.push({ mode: isUpdate ? 'update' : 'set', ref: doc(db, `workspaces/${wsId}/depots`, depId), data });
  }

  for (const v of bundle.vehicles.slice(0, 200)) {
    const vehId = sanitizeId(v.id);
    nextVehicleIds.add(vehId);
    const isUpdate = existingVehicleIds.has(vehId);
    const data: Record<string, unknown> = {
      code: (v.code || vehId).slice(0, 64),
      name: (v.name || v.code || vehId).slice(0, 120),
      depotCode: (v.depotCode || 'DEPOT').slice(0, 64),
      capacity: clampNum(v.capacity, 0, 10000000, 0),
      costPerUnit: clampNum(v.costPerUnit, 0, 1000000, 0),
      fixedCost: clampNum(v.fixedCost, 0, 10000000, 0),
      active: Boolean(v.active),
      updatedAt: serverTimestamp(),
    };
    if (!isUpdate) {
      data.ownerId = uid;
      data.workspaceId = wsId;
      data.createdAt = serverTimestamp();
    }
    if (v.vehicleType) data.vehicleType = v.vehicleType.slice(0, 64);
    if (typeof v.maxDistance === 'number' && Number.isFinite(v.maxDistance) && v.maxDistance >= 0) {
      data.maxDistance = clampNum(v.maxDistance, 0, 10000000, 0);
    }
    if (v.fuelType) data.fuelType = v.fuelType;
    if (typeof v.mileageKmPerUnit === 'number' && Number.isFinite(v.mileageKmPerUnit) && v.mileageKmPerUnit > 0) {
      data.mileageKmPerUnit = Math.min(1000, v.mileageKmPerUnit);
    }
    if (typeof v.driverCostPerRoute === 'number' && Number.isFinite(v.driverCostPerRoute) && v.driverCostPerRoute >= 0) {
      data.driverCostPerRoute = Math.min(1000000, v.driverCostPerRoute);
    }
    if (typeof v.driverCostPerKm === 'number' && Number.isFinite(v.driverCostPerKm) && v.driverCostPerKm >= 0) {
      data.driverCostPerKm = Math.min(100000, v.driverCostPerKm);
    }
    if (typeof v.maintenanceCostPerKm === 'number' && Number.isFinite(v.maintenanceCostPerKm) && v.maintenanceCostPerKm >= 0) {
      data.maintenanceCostPerKm = Math.min(100000, v.maintenanceCostPerKm);
    }
    if (typeof v.otherExpensePerRoute === 'number' && Number.isFinite(v.otherExpensePerRoute) && v.otherExpensePerRoute >= 0) {
      data.otherExpensePerRoute = Math.min(1000000, v.otherExpensePerRoute);
    }
    if (typeof v.gpsLat === 'number' && Number.isFinite(v.gpsLat) && v.gpsLat >= -90 && v.gpsLat <= 90) data.gpsLat = v.gpsLat;
    if (typeof v.gpsLng === 'number' && Number.isFinite(v.gpsLng) && v.gpsLng >= -180 && v.gpsLng <= 180) data.gpsLng = v.gpsLng;
    if (v.gpsUpdatedAt) data.gpsUpdatedAt = v.gpsUpdatedAt.slice(0, 64);
    ops.push({ mode: isUpdate ? 'update' : 'set', ref: doc(db, `workspaces/${wsId}/vehicles`, vehId), data });
  }

  for (const c of bundle.customers.slice(0, 250)) {
    const custId = sanitizeId(c.id);
    nextCustomerIds.add(custId);
    const isUpdate = existingCustomerIds.has(custId);
    const data: Record<string, unknown> = {
      code: (c.code || custId).slice(0, 64),
      name: (c.name || c.code || custId).slice(0, 120),
      x: clampNum(c.x, -1000000, 1000000, 0),
      y: clampNum(c.y, -1000000, 1000000, 0),
      demand: clampNum(c.demand, 0, 10000000, 0),
      eligibleDepots: (c.eligibleDepots || []).slice(0, 20).map((s) => String(s).slice(0, 64)),
      priority: c.priority === 'high' || c.priority === 'critical' ? c.priority : 'standard',
      updatedAt: serverTimestamp(),
    };
    if (!isUpdate) {
      data.ownerId = uid;
      data.workspaceId = wsId;
      data.createdAt = serverTimestamp();
    }
    if (typeof c.lat === 'number' && Number.isFinite(c.lat) && c.lat >= -90 && c.lat <= 90) data.lat = c.lat;
    if (typeof c.lng === 'number' && Number.isFinite(c.lng) && c.lng >= -180 && c.lng <= 180) data.lng = c.lng;
    if (c.address) data.address = c.address.slice(0, 240);
    if (c.timeWindowStart) data.timeWindowStart = c.timeWindowStart.slice(0, 16);
    if (c.timeWindowEnd) data.timeWindowEnd = c.timeWindowEnd.slice(0, 16);
    if (typeof c.serviceDurationMin === 'number' && Number.isFinite(c.serviceDurationMin) && c.serviceDurationMin >= 0) {
      data.serviceDurationMin = Math.min(1440, c.serviceDurationMin);
    }
    ops.push({ mode: isUpdate ? 'update' : 'set', ref: doc(db, `workspaces/${wsId}/customers`, custId), data });
  }

  // Delete remote subcollection documents removed locally so they do not reappear on reload
  for (const oldId of existingDepotIds) {
    if (!nextDepotIds.has(oldId)) ops.push({ mode: 'delete', ref: doc(db, `workspaces/${wsId}/depots`, oldId) });
  }
  for (const oldId of existingVehicleIds) {
    if (!nextVehicleIds.has(oldId)) ops.push({ mode: 'delete', ref: doc(db, `workspaces/${wsId}/vehicles`, oldId) });
  }
  for (const oldId of existingCustomerIds) {
    if (!nextCustomerIds.has(oldId)) ops.push({ mode: 'delete', ref: doc(db, `workspaces/${wsId}/customers`, oldId) });
  }

  // Commit in chunks of 400
  for (let i = 0; i < ops.length; i += 400) {
    const batch = writeBatch(db);
    for (const op of ops.slice(i, i + 400)) {
      if (op.mode === 'delete') {
        batch.delete(op.ref);
      } else if (op.mode === 'update' && op.data) {
        batch.update(op.ref, op.data);
      } else if (op.data) {
        batch.set(op.ref, op.data);
      }
    }
    try {
      await batch.commit();
    } catch (error) {
      handleFirestoreError(error, OperationType.WRITE, `workspaces/${wsId}`);
    }
  }
}

export async function saveRunToCloud(
  uid: string,
  workspaceId: string,
  run: OptimizationRun,
): Promise<void> {
  const wsId = sanitizeId(workspaceId);
  const runId = sanitizeId(run.id);
  const path = `workspaces/${wsId}/runs/${runId}`;

  // Strip heavy road geometry polylines before saving to Firestore (keep docs compact)
  const compactRoutes = run.routes.slice(0, 200).map((r) => ({
    routeIndex: r.routeIndex,
    depotCode: r.depotCode,
    depotName: r.depotName,
    vehicleCode: r.vehicleCode,
    vehicleName: r.vehicleName,
    ...(r.vehicleType ? { vehicleType: r.vehicleType } : {}),
    vehicleCapacity: r.vehicleCapacity,
    customers: r.customers,
    load: r.load,
    ...(typeof r.remainingCapacity === 'number' ? { remainingCapacity: r.remainingCapacity } : {}),
    utilizationPct: r.utilizationPct,
    distance: r.distance,
    durationMin: r.durationMin,
    ...(typeof r.serviceDurationMin === 'number' ? { serviceDurationMin: r.serviceDurationMin } : {}),
    variableCost: r.variableCost,
    fixedCost: r.fixedCost,
    totalCost: r.totalCost,
    ...(typeof r.feasible === 'boolean' ? { feasible: r.feasible } : {}),
    ...(r.allocationReason ? { allocationReason: r.allocationReason } : {}),
    stops: r.stops.map((s) => ({
      code: s.code,
      name: s.name,
      x: s.x,
      y: s.y,
      ...(typeof s.lat === 'number' ? { lat: s.lat } : {}),
      ...(typeof s.lng === 'number' ? { lng: s.lng } : {}),
      demand: s.demand,
      cumulativeLoad: s.cumulativeLoad,
      legDistance: s.legDistance,
      legDurationMin: s.legDurationMin,
      ...(typeof s.serviceDurationMin === 'number' ? { serviceDurationMin: s.serviceDurationMin } : {}),
      ...(s.timeWindowStart ? { timeWindowStart: s.timeWindowStart } : {}),
      ...(s.timeWindowEnd ? { timeWindowEnd: s.timeWindowEnd } : {}),
      ...(typeof s.estimatedArrivalMin === 'number' ? { estimatedArrivalMin: s.estimatedArrivalMin } : {}),
      ...(s.timeWindowStatus ? { timeWindowStatus: s.timeWindowStatus } : {}),
    })),
  }));

  const clampRunNum = (val: unknown, minVal: number, maxVal: number, fallback = 0): number => {
    const n = Number(val);
    if (!Number.isFinite(n)) return fallback;
    return Math.max(minVal, Math.min(maxVal, n));
  };

  try {
    await setDoc(doc(db, `workspaces/${wsId}/runs`, runId), {
      ownerId: uid,
      workspaceId: wsId,
      label: (run.label || 'Optimization Run').trim().slice(0, 120) || 'Optimization Run',
      algorithm: run.algorithm,
      ...(run.engineVersion ? { engineVersion: run.engineVersion.slice(0, 64) } : {}),
      seconds: clampRunNum(run.seconds, 0, 300, 0),
      runtimeMs: clampRunNum(run.runtimeMs, 0, 600000, 0),
      seed: clampRunNum(run.seed, -1000000000, 1000000000, 0),
      coordinateMode: run.coordinateMode === 'geo' ? 'geo' : 'planar',
      distanceSource:
        run.distanceSource === 'osrm' || run.distanceSource === 'haversine' ? run.distanceSource : 'euclidean',
      distanceUnit: run.distanceUnit === 'km' || run.distanceUnit === 'mi' ? run.distanceUnit : 'units',
      totalDistance: clampRunNum(run.totalDistance, 0, 100000000, 0),
      totalCost: clampRunNum(run.totalCost, 0, 1000000000, 0),
      totalDurationMin: clampRunNum(run.totalDurationMin, 0, 10000000, 0),
      routeCount: clampRunNum(run.routeCount, 0, 500, 0),
      vehicleUtilizationPct: clampRunNum(run.vehicleUtilizationPct, 0, 100, 0),
      feasible: Boolean(run.feasible),
      ...(run.executionStatus ? { executionStatus: run.executionStatus } : {}),
      ...(run.unsupportedConstraints?.length
        ? { unsupportedConstraints: run.unsupportedConstraints.slice(0, 20).map((s) => String(s)) }
        : {}),
      ...(typeof run.capacityViolations === 'number' && Number.isFinite(run.capacityViolations)
        ? { capacityViolations: clampRunNum(run.capacityViolations, 0, 10000, 0) }
        : {}),
      errors: run.errors.slice(0, 50).map((s) => String(s)),
      routes: compactRoutes,
      history: run.history.slice(0, 200),
      log: run.log.slice(0, 50).map((s) => String(s)),
      createdAt: serverTimestamp(),
    });
  } catch (error) {
    handleFirestoreError(error, OperationType.CREATE, path);
  }
}

export async function deleteRunFromCloud(workspaceId: string, runId: string): Promise<void> {
  const wsId = sanitizeId(workspaceId);
  const rId = sanitizeId(runId);
  const path = `workspaces/${wsId}/runs/${rId}`;
  try {
    await deleteDoc(doc(db, `workspaces/${wsId}/runs`, rId));
  } catch (error) {
    handleFirestoreError(error, OperationType.DELETE, path);
  }
}
