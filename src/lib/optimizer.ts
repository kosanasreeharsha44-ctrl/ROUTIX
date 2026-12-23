import type {
  AlgorithmId,
  ConvergencePoint,
  CoordinateMode,
  Customer,
  Depot,
  DepotAssignment,
  DistanceSource,
  DistanceUnit,
  LiveProgressEvent,
  OptimizationRun,
  OptimizedRoute,
  OptimizerInput,
  PipelineStageState,
  RouteStop,
  UnassignedCustomer,
  Vehicle,
  VehicleAllocation,
} from '../types/routix.ts';

export interface RunOptions {
  onProgress?: (event: LiveProgressEvent) => void;
  signal?: AbortSignal;
  emitFinalResult?: boolean;
}

const yieldTick = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

export function createRng(seed: number): () => number {
  let t = (seed >>> 0) || 1;
  return () => {
    t += 0x6d2b79f5;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);
    return ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  };
}

function randInt(rng: () => number, min: number, max: number): number {
  if (max <= min) return min;
  return min + Math.floor(rng() * (max - min + 1));
}

export function haversineKm(lat1: number, lng1: number, lat2: number, lng2: number): number {
  const R = 6371.0088;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(lat2 - lat1);
  const dLng = toRad(lng2 - lng1);
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLng / 2) * Math.sin(dLng / 2);
  return R * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function computePairDistance(
  n1: { x: number; y: number; lat?: number; lng?: number },
  n2: { x: number; y: number; lat?: number; lng?: number },
  mode: CoordinateMode,
  unit: DistanceUnit,
): number {
  if (mode === 'geo') {
    const lat1 = Number.isFinite(n1.lat) ? (n1.lat as number) : n1.y;
    const lng1 = Number.isFinite(n1.lng) ? (n1.lng as number) : n1.x;
    const lat2 = Number.isFinite(n2.lat) ? (n2.lat as number) : n2.y;
    const lng2 = Number.isFinite(n2.lng) ? (n2.lng as number) : n2.x;
    const km = haversineKm(lat1, lng1, lat2, lng2);
    return unit === 'mi' ? km * 0.621371 : km;
  }
  return Math.hypot(n1.x - n2.x, n1.y - n2.y);
}

interface InternalVehicleSlot {
  depotIdx: number;
  vehicleCode: string;
  vehicleName: string;
  vehicleType?: string;
  capacity: number;
  costPerUnit: number;
  fixedCost: number;
  maxDistance: number;
}

interface InternalRoute {
  depotIdx: number;
  slotIdx: number;
  customers: number[];
}

interface ProblemContext {
  allDepots: Depot[];
  depots: Depot[]; // active depots
  allVehicles: Vehicle[];
  allCustomers: Customer[];
  customers: Customer[]; // eligible customers that enter the solver
  unassigned: UnassignedCustomer[]; // customers rejected with explicit reasons before/during solve
  slots: InternalVehicleSlot[];
  depotSlots: number[][];
  distMat: number[][]; // [0..D-1 depots, D..D+C-1 eligible customers]
  durMat: number[][];
  D: number;
  C: number;
  mode: CoordinateMode;
  unit: DistanceUnit;
  source: DistanceSource;
  depotAssignments: DepotAssignment[];
  validationErrors: string[];
}

function isDepotEligible(c: Customer, depot: Depot): boolean {
  return !c.eligibleDepots || c.eligibleDepots.length === 0 || c.eligibleDepots.includes(depot.code);
}

export function validateDatasetPreCheck(input: OptimizerInput): {
  valid: boolean;
  errors: string[];
  warnings: string[];
} {
  const errors: string[] = [];
  const warnings: string[] = [];

  if (!input.depots || input.depots.length === 0) {
    errors.push('Dataset requires at least one depot.');
  }
  if (!input.customers || input.customers.length === 0) {
    errors.push('Dataset requires at least one customer.');
  }

  const activeDepots = (input.depots || []).filter((d) => d.active);
  if (input.depots?.length > 0 && activeDepots.length === 0) {
    errors.push('No active depots found. Activate at least one depot before optimizing.');
  }

  const seenDep = new Set<string>();
  for (const d of input.depots || []) {
    if (!d.code?.trim()) errors.push('A depot is missing a code.');
    if (seenDep.has(d.code)) errors.push(`Duplicate depot code detected: "${d.code}".`);
    seenDep.add(d.code);
    if (!Number.isFinite(d.x) || !Number.isFinite(d.y)) errors.push(`Depot ${d.code}: invalid coordinates.`);
    if (d.active && d.capacity <= 0) warnings.push(`Active depot ${d.code} has capacity 0.`);
  }

  const seenCust = new Set<string>();
  for (const c of input.customers || []) {
    if (!c.code?.trim()) errors.push('A customer is missing an ID/code.');
    if (seenCust.has(c.code)) errors.push(`Duplicate customer code detected: "${c.code}".`);
    seenCust.add(c.code);
    if (!Number.isFinite(c.x) || !Number.isFinite(c.y)) errors.push(`Customer ${c.code}: invalid coordinates.`);
    if (!Number.isFinite(c.demand) || c.demand < 0) errors.push(`Customer ${c.code}: invalid demand (${c.demand}).`);
  }

  return { valid: errors.length === 0, errors, warnings };
}

function buildContext(input: OptimizerInput): ProblemContext {
  const pre = validateDatasetPreCheck(input);
  if (!pre.valid) {
    throw new Error(pre.errors.join(' '));
  }

  const activeDepots = input.depots.filter((d) => d.active);
  const allVehicles = input.vehicles ?? [];
  const depotCodeSet = new Set(activeDepots.map((d) => d.code));
  const activeVehicles = allVehicles.filter((v) => v.active && depotCodeSet.has(v.depotCode));

  const slots: InternalVehicleSlot[] = [];
  const depotSlots: number[][] = activeDepots.map(() => []);

  for (let k = 0; k < activeDepots.length; k++) {
    const dep = activeDepots[k];
    const custom = activeVehicles.filter((v) => v.depotCode === dep.code);
    if (custom.length > 0) {
      for (const v of custom) {
        const idx = slots.length;
        slots.push({
          depotIdx: k,
          vehicleCode: v.code,
          vehicleName: v.name,
          vehicleType: v.vehicleType,
          capacity: Math.max(0, v.capacity),
          costPerUnit: Number.isFinite(v.costPerUnit) ? v.costPerUnit : input.costPerUnit,
          fixedCost: Number.isFinite(v.fixedCost) ? v.fixedCost : input.fixedVehicleCost,
          maxDistance: v.maxDistance && v.maxDistance > 0 ? v.maxDistance : Infinity,
        });
        depotSlots[k].push(idx);
      }
    } else {
      const count = Math.max(0, Math.floor(dep.vehicles));
      for (let v = 0; v < count; v++) {
        const idx = slots.length;
        slots.push({
          depotIdx: k,
          vehicleCode: `${dep.code}-V${v + 1}`,
          vehicleName: `${dep.name || dep.code} Unit ${v + 1}`,
          vehicleType: 'Standard',
          capacity: Math.max(0, dep.capacity),
          costPerUnit: input.costPerUnit,
          fixedCost: input.fixedVehicleCost,
          maxDistance: Infinity,
        });
        depotSlots[k].push(idx);
      }
    }
  }

  if (slots.length === 0) {
    throw new Error('No active vehicles are available across active depots.');
  }

  // Classify customers: never silently discard! Record exact reasons for any ineligible customer.
  const eligibleCustomers: Customer[] = [];
  const unassigned: UnassignedCustomer[] = [];
  const eligibleOriginalIndices: number[] = [];

  for (let origIdx = 0; origIdx < input.customers.length; origIdx++) {
    const c = input.customers[origIdx];
    const matchingDepots = activeDepots.filter((d) => isDepotEligible(c, d));

    if (matchingDepots.length === 0) {
      unassigned.push({
        code: c.code,
        name: c.name,
        demand: c.demand,
        eligibleDepots: c.eligibleDepots,
        reason:
          c.eligibleDepots.length > 0
            ? `Restricted depot(s) [${c.eligibleDepots.join(', ')}] do not exist or are inactive.`
            : 'No active depot available.',
      });
      continue;
    }

    const matchingSlots = slots.filter(
      (s) => isDepotEligible(c, activeDepots[s.depotIdx]),
    );
    if (matchingSlots.length === 0) {
      unassigned.push({
        code: c.code,
        name: c.name,
        demand: c.demand,
        eligibleDepots: c.eligibleDepots,
        reason: `Eligible depot(s) [${matchingDepots.map((d) => d.code).join(', ')}] have 0 active vehicles.`,
      });
      continue;
    }

    const maxSlotCap = Math.max(...matchingSlots.map((s) => s.capacity));
    if (c.demand > maxSlotCap + 1e-9) {
      unassigned.push({
        code: c.code,
        name: c.name,
        demand: c.demand,
        eligibleDepots: c.eligibleDepots,
        reason: `Demand (${c.demand}) exceeds maximum eligible vehicle capacity (${maxSlotCap}).`,
      });
      continue;
    }

    // Check minimum possible round-trip distance vs maxDistance if limited
    const hasFeasibleDistanceSlot = matchingSlots.some((s) => {
      if (!Number.isFinite(s.maxDistance)) return true;
      const dep = activeDepots[s.depotIdx];
      const rtDist = 2 * computePairDistance(dep, c, input.coordinateMode, input.distanceUnit);
      return rtDist <= s.maxDistance + 1e-6 && c.demand <= s.capacity + 1e-9;
    });
    if (!hasFeasibleDistanceSlot) {
      unassigned.push({
        code: c.code,
        name: c.name,
        demand: c.demand,
        eligibleDepots: c.eligibleDepots,
        reason: 'Round-trip distance from every eligible depot exceeds vehicle max-distance constraint.',
      });
      continue;
    }

    eligibleCustomers.push(c);
    eligibleOriginalIndices.push(origIdx);
  }

  const D = activeDepots.length;
  const C = eligibleCustomers.length;
  const totalNodes = D + C;
  const allNodes = [...activeDepots, ...eligibleCustomers];
  const speed = Math.max(1, input.avgSpeedKmh || 40);

  const expectedOrigTotal = D + input.customers.length;
  const hasMatrix =
    Array.isArray(input.distanceMatrix) &&
    input.distanceMatrix.length === expectedOrigTotal &&
    input.distanceMatrix[0]?.length === expectedOrigTotal;

  const distMat: number[][] = Array.from({ length: totalNodes }, () => new Array<number>(totalNodes).fill(0));
  const durMat: number[][] = Array.from({ length: totalNodes }, () => new Array<number>(totalNodes).fill(0));

  for (let i = 0; i < totalNodes; i++) {
    const origI = i < D ? i : D + eligibleOriginalIndices[i - D];
    for (let j = 0; j < totalNodes; j++) {
      if (i === j) continue;
      const origJ = j < D ? j : D + eligibleOriginalIndices[j - D];
      if (hasMatrix) {
        const dVal = input.distanceMatrix![origI][origJ];
        distMat[i][j] = Number.isFinite(dVal)
          ? Math.max(0, dVal)
          : computePairDistance(allNodes[i], allNodes[j], input.coordinateMode, input.distanceUnit);
        if (input.durationMatrixMin && Number.isFinite(input.durationMatrixMin[origI]?.[origJ])) {
          durMat[i][j] = Math.max(0, input.durationMatrixMin[origI][origJ]);
        } else {
          durMat[i][j] = (distMat[i][j] / speed) * 60;
        }
      } else {
        const dVal = computePairDistance(allNodes[i], allNodes[j], input.coordinateMode, input.distanceUnit);
        distMat[i][j] = dVal;
        durMat[i][j] = (dVal / speed) * 60;
      }
    }
  }

  // Initial nearest-eligible customer-to-depot assignment summary
  const depAssignMap = new Map<number, string[]>();
  activeDepots.forEach((_, idx) => depAssignMap.set(idx, []));
  for (let cIdx = 0; cIdx < C; cIdx++) {
    const c = eligibleCustomers[cIdx];
    let bestK = -1;
    let bestD = Infinity;
    for (let k = 0; k < D; k++) {
      if (!isDepotEligible(c, activeDepots[k]) || depotSlots[k].length === 0) continue;
      if (distMat[k][D + cIdx] < bestD) {
        bestD = distMat[k][D + cIdx];
        bestK = k;
      }
    }
    if (bestK >= 0) depAssignMap.get(bestK)!.push(c.code);
  }

  const depotAssignments: DepotAssignment[] = activeDepots.map((dep, k) => {
    const codes = depAssignMap.get(k) ?? [];
    const cap = depotSlots[k].reduce((a, sIdx) => a + slots[sIdx].capacity, 0);
    const dem = codes.reduce((a, code) => {
      const found = eligibleCustomers.find((c) => c.code === code);
      return a + (found?.demand ?? 0);
    }, 0);
    return {
      depotCode: dep.code,
      depotName: dep.name,
      customerCodes: codes,
      assignedDemand: Number(dem.toFixed(2)),
      availableCapacity: Number(cap.toFixed(2)),
      vehicleCount: depotSlots[k].length,
    };
  });

  const source: DistanceSource = hasMatrix
    ? input.distanceSource || 'osrm'
    : input.coordinateMode === 'geo'
      ? 'haversine'
      : 'euclidean';

  return {
    allDepots: input.depots,
    depots: activeDepots,
    allVehicles,
    allCustomers: input.customers,
    customers: eligibleCustomers,
    unassigned,
    slots,
    depotSlots,
    distMat,
    durMat,
    D,
    C,
    mode: input.coordinateMode,
    unit: input.distanceUnit,
    source,
    depotAssignments,
    validationErrors: pre.errors,
  };
}

function routeLoad(ctx: ProblemContext, cs: number[]): number {
  let s = 0;
  for (let i = 0; i < cs.length; i++) s += ctx.customers[cs[i]].demand;
  return s;
}

function routeDistance(ctx: ProblemContext, depotIdx: number, cs: number[]): number {
  if (cs.length === 0) return 0;
  const dm = ctx.distMat;
  const D = ctx.D;
  let d = dm[depotIdx][D + cs[0]];
  for (let i = 0; i < cs.length - 1; i++) d += dm[D + cs[i]][D + cs[i + 1]];
  d += dm[D + cs[cs.length - 1]][depotIdx];
  return d;
}

function totalDistance(ctx: ProblemContext, sol: InternalRoute[]): number {
  let sum = 0;
  for (let i = 0; i < sol.length; i++) sum += routeDistance(ctx, sol[i].depotIdx, sol[i].customers);
  return sum;
}

function cloneSol(sol: InternalRoute[]): InternalRoute[] {
  return sol.map((r) => ({ depotIdx: r.depotIdx, slotIdx: r.slotIdx, customers: r.customers.slice() }));
}

function usedSlotSet(sol: InternalRoute[]): Set<number> {
  const used = new Set<number>();
  for (const r of sol) used.add(r.slotIdx);
  return used;
}

function assignedCustomerCount(sol: InternalRoute[]): number {
  let n = 0;
  for (const r of sol) n += r.customers.length;
  return n;
}

interface InsertionOption {
  delta: number;
  routeIdx: number;
  pos: number;
  depotIdx: number;
  slotIdx: number;
}

function insertionOptions(ctx: ProblemContext, sol: InternalRoute[], custIdx: number): InsertionOption[] {
  const c = ctx.customers[custIdx];
  const dm = ctx.distMat;
  const D = ctx.D;
  const out: InsertionOption[] = [];
  const used = usedSlotSet(sol);
  const cNode = D + custIdx;

  for (let r = 0; r < sol.length; r++) {
    const rt = sol[r];
    const dep = ctx.depots[rt.depotIdx];
    const slot = ctx.slots[rt.slotIdx];
    if (!isDepotEligible(c, dep)) continue;
    if (routeLoad(ctx, rt.customers) + c.demand > slot.capacity + 1e-9) continue;

    const cs = rt.customers;
    const baseDist = Number.isFinite(slot.maxDistance) ? routeDistance(ctx, rt.depotIdx, cs) : 0;
    let bestDelta = Infinity;
    let bestPos = 0;

    for (let p = 0; p <= cs.length; p++) {
      const prev = p === 0 ? rt.depotIdx : D + cs[p - 1];
      const next = p === cs.length ? rt.depotIdx : D + cs[p];
      const delta = dm[prev][cNode] + dm[cNode][next] - dm[prev][next];
      if (delta < bestDelta) {
        bestDelta = delta;
        bestPos = p;
      }
    }
    if (!Number.isFinite(slot.maxDistance) || baseDist + bestDelta <= slot.maxDistance + 1e-9) {
      out.push({ delta: bestDelta, routeIdx: r, pos: bestPos, depotIdx: rt.depotIdx, slotIdx: rt.slotIdx });
    }
  }

  for (let k = 0; k < D; k++) {
    const dep = ctx.depots[k];
    if (!isDepotEligible(c, dep)) continue;
    const available = ctx.depotSlots[k].filter(
      (sIdx) => !used.has(sIdx) && c.demand <= ctx.slots[sIdx].capacity + 1e-9,
    );
    if (available.length === 0) continue;

    const roundTrip = dm[k][cNode] + dm[cNode][k];
    const fitSlots = available
      .filter((sIdx) => roundTrip <= ctx.slots[sIdx].maxDistance + 1e-9)
      .sort((a, b) => ctx.slots[b].capacity - ctx.slots[a].capacity);

    if (fitSlots.length > 0) {
      out.push({ delta: roundTrip, routeIdx: -1, pos: 0, depotIdx: k, slotIdx: fitSlots[0] });
    }
  }

  out.sort((a, b) => a.delta - b.delta);
  return out;
}

// Strict repair that returns BOTH assigned routes and any leftover customers (never silently drops)
function repairPartial(
  ctx: ProblemContext,
  baseSol: InternalRoute[],
  poolInput: number[],
  regret: boolean,
): { sol: InternalRoute[]; leftover: number[] } {
  const sol = cloneSol(baseSol);
  const pool = poolInput.slice();
  const leftover: number[] = [];

  while (pool.length > 0) {
    let bestScore = -Infinity;
    let bestCustPos = -1;
    let bestOpt: InsertionOption | null = null;

    for (let idx = 0; idx < pool.length; idx++) {
      const custIdx = pool[idx];
      const opts = insertionOptions(ctx, sol, custIdx);
      if (opts.length === 0) continue;
      const score = regret
        ? opts.length > 1
          ? opts[1].delta - opts[0].delta
          : 1e15 - opts[0].delta
        : -opts[0].delta;
      if (score > bestScore) {
        bestScore = score;
        bestCustPos = idx;
        bestOpt = opts[0];
      }
    }

    if (!bestOpt || bestCustPos < 0) {
      leftover.push(...pool);
      break;
    }

    const custIdx = pool[bestCustPos];
    if (bestOpt.routeIdx < 0) {
      sol.push({ depotIdx: bestOpt.depotIdx, slotIdx: bestOpt.slotIdx, customers: [custIdx] });
    } else {
      sol[bestOpt.routeIdx].customers.splice(bestOpt.pos, 0, custIdx);
    }
    pool.splice(bestCustPos, 1);
  }

  return { sol, leftover };
}

function repairFull(
  ctx: ProblemContext,
  baseSol: InternalRoute[],
  poolInput: number[],
  regret: boolean,
): InternalRoute[] | null {
  const res = repairPartial(ctx, baseSol, poolInput, regret);
  return res.leftover.length === 0 ? res.sol : null;
}

function dropCustomers(sol: InternalRoute[], out: Set<number>): InternalRoute[] {
  const next: InternalRoute[] = [];
  for (const r of sol) {
    const filtered = r.customers.filter((c) => !out.has(c));
    if (filtered.length > 0) {
      next.push({ depotIdx: r.depotIdx, slotIdx: r.slotIdx, customers: filtered });
    }
  }
  return next;
}

function destroy(
  ctx: ProblemContext,
  sol: InternalRoute[],
  op: 'random' | 'related' | 'worst',
  count: number,
  rng: () => number,
): Set<number> {
  const ids: number[] = [];
  for (const r of sol) {
    for (const c of r.customers) ids.push(c);
  }
  if (ids.length === 0) return new Set();
  const n = Math.max(1, Math.min(count, ids.length));

  if (op === 'random') {
    const copy = ids.slice();
    const out = new Set<number>();
    for (let i = 0; i < n; i++) {
      const idx = randInt(rng, 0, copy.length - 1);
      out.add(copy[idx]);
      copy.splice(idx, 1);
    }
    return out;
  }

  if (op === 'related') {
    const seedCust = ids[randInt(rng, 0, ids.length - 1)];
    const dm = ctx.distMat;
    const D = ctx.D;
    const sorted = ids.slice().sort((a, b) => dm[D + seedCust][D + a] - dm[D + seedCust][D + b]);
    return new Set(sorted.slice(0, n));
  }

  const dm = ctx.distMat;
  const D = ctx.D;
  const scores: { id: number; gain: number }[] = [];
  for (const r of sol) {
    const cs = r.customers;
    for (let i = 0; i < cs.length; i++) {
      const prev = i === 0 ? r.depotIdx : D + cs[i - 1];
      const curr = D + cs[i];
      const next = i === cs.length - 1 ? r.depotIdx : D + cs[i + 1];
      const gain = (dm[prev][curr] + dm[curr][next] - dm[prev][next]) * (0.7 + rng() * 0.6);
      scores.push({ id: cs[i], gain });
    }
  }
  scores.sort((a, b) => b.gain - a.gain);
  return new Set(scores.slice(0, n).map((s) => s.id));
}

function twoOptRoute(ctx: ProblemContext, route: InternalRoute): boolean {
  const cs = route.customers;
  if (cs.length < 3) return false;
  let improved = false;
  const dm = ctx.distMat;
  const D = ctx.D;

  let found = true;
  while (found) {
    found = false;
    for (let a = 0; a < cs.length - 1; a++) {
      const prevA = a === 0 ? route.depotIdx : D + cs[a - 1];
      const nodeA = D + cs[a];
      for (let b = a + 1; b < cs.length; b++) {
        const nodeB = D + cs[b];
        const nextB = b === cs.length - 1 ? route.depotIdx : D + cs[b + 1];
        const delta = dm[prevA][nodeB] + dm[nodeA][nextB] - dm[prevA][nodeA] - dm[nodeB][nextB];
        if (delta < -1e-9) {
          let l = a;
          let r = b;
          while (l < r) {
            const tmp = cs[l];
            cs[l] = cs[r];
            cs[r] = tmp;
            l++;
            r--;
          }
          found = true;
          improved = true;
        }
      }
    }
  }
  return improved;
}

function orOptRoute(ctx: ProblemContext, route: InternalRoute): boolean {
  const cs = route.customers;
  if (cs.length < 4) return false;
  let improved = false;
  let bestDist = routeDistance(ctx, route.depotIdx, cs);

  for (const segLen of [1, 2]) {
    let found = true;
    while (found && cs.length > segLen + 1) {
      found = false;
      for (let i = 0; i <= cs.length - segLen; i++) {
        const seg = cs.slice(i, i + segLen);
        const rem = cs.slice(0, i).concat(cs.slice(i + segLen));
        for (let j = 0; j <= rem.length; j++) {
          if (j === i) continue;
          const cand = rem.slice(0, j).concat(seg, rem.slice(j));
          const d = routeDistance(ctx, route.depotIdx, cand);
          if (d < bestDist - 1e-9) {
            route.customers = cand;
            bestDist = d;
            found = true;
            improved = true;
            break;
          }
        }
        if (found) break;
      }
    }
  }
  return improved;
}

function interRouteSwap(ctx: ProblemContext, sol: InternalRoute[], deadline: number): boolean {
  for (let r1 = 0; r1 < sol.length && Date.now() < deadline; r1++) {
    for (let r2 = r1 + 1; r2 < sol.length && Date.now() < deadline; r2++) {
      const a = sol[r1];
      const b = sol[r2];
      const loadA = routeLoad(ctx, a.customers);
      const loadB = routeLoad(ctx, b.customers);
      const capA = ctx.slots[a.slotIdx].capacity;
      const capB = ctx.slots[b.slotIdx].capacity;
      const depA = ctx.depots[a.depotIdx];
      const depB = ctx.depots[b.depotIdx];
      const baseCost = routeDistance(ctx, a.depotIdx, a.customers) + routeDistance(ctx, b.depotIdx, b.customers);

      for (let i = 0; i < a.customers.length; i++) {
        const caIdx = a.customers[i];
        const ca = ctx.customers[caIdx];
        if (!isDepotEligible(ca, depB)) continue;
        for (let j = 0; j < b.customers.length; j++) {
          const cbIdx = b.customers[j];
          const cb = ctx.customers[cbIdx];
          if (!isDepotEligible(cb, depA)) continue;
          if (loadA - ca.demand + cb.demand > capA + 1e-9) continue;
          if (loadB - cb.demand + ca.demand > capB + 1e-9) continue;

          a.customers[i] = cbIdx;
          b.customers[j] = caIdx;
          const distA = routeDistance(ctx, a.depotIdx, a.customers);
          const distB = routeDistance(ctx, b.depotIdx, b.customers);
          if (
            distA <= ctx.slots[a.slotIdx].maxDistance + 1e-9 &&
            distB <= ctx.slots[b.slotIdx].maxDistance + 1e-9 &&
            distA + distB < baseCost - 1e-9
          ) {
            twoOptRoute(ctx, a);
            twoOptRoute(ctx, b);
            return true;
          }
          a.customers[i] = caIdx;
          b.customers[j] = cbIdx;
        }
      }
    }
  }
  return false;
}

// Inter-route 2-opt* (tail swap across two routes, including cross-depot)
function interRouteTwoOptStar(ctx: ProblemContext, sol: InternalRoute[], deadline: number): boolean {
  for (let r1 = 0; r1 < sol.length && Date.now() < deadline; r1++) {
    for (let r2 = r1 + 1; r2 < sol.length && Date.now() < deadline; r2++) {
      const a = sol[r1];
      const b = sol[r2];
      const depA = ctx.depots[a.depotIdx];
      const depB = ctx.depots[b.depotIdx];
      const capA = ctx.slots[a.slotIdx].capacity;
      const capB = ctx.slots[b.slotIdx].capacity;
      const baseCost = routeDistance(ctx, a.depotIdx, a.customers) + routeDistance(ctx, b.depotIdx, b.customers);

      for (let i = 1; i < a.customers.length; i++) {
        for (let j = 1; j < b.customers.length; j++) {
          const headA = a.customers.slice(0, i);
          const tailA = a.customers.slice(i);
          const headB = b.customers.slice(0, j);
          const tailB = b.customers.slice(j);

          if (!tailB.every((idx) => isDepotEligible(ctx.customers[idx], depA))) continue;
          if (!tailA.every((idx) => isDepotEligible(ctx.customers[idx], depB))) continue;

          const newA = headA.concat(tailB);
          const newB = headB.concat(tailA);
          if (routeLoad(ctx, newA) > capA + 1e-9) continue;
          if (routeLoad(ctx, newB) > capB + 1e-9) continue;

          const distA = routeDistance(ctx, a.depotIdx, newA);
          const distB = routeDistance(ctx, b.depotIdx, newB);
          if (
            distA <= ctx.slots[a.slotIdx].maxDistance + 1e-9 &&
            distB <= ctx.slots[b.slotIdx].maxDistance + 1e-9 &&
            distA + distB < baseCost - 1e-9
          ) {
            a.customers = newA;
            b.customers = newB;
            return true;
          }
        }
      }
    }
  }
  return false;
}

function relocatePass(ctx: ProblemContext, sol: InternalRoute[], deadline: number): { sol: InternalRoute[]; improved: boolean } {
  let current = sol;
  let curTotal = totalDistance(ctx, current);
  let improved = false;

  const ids: number[] = [];
  for (const r of current) {
    for (const c of r.customers) ids.push(c);
  }

  for (const i of ids) {
    if (Date.now() >= deadline) break;
    const dropped = dropCustomers(current, new Set([i]));
    const cand = repairFull(ctx, dropped, [i], false);
    if (cand) {
      const candCost = totalDistance(ctx, cand);
      if (candCost < curTotal - 1e-9) {
        current = cand;
        curTotal = candCost;
        improved = true;
      }
    }
  }
  return { sol: current, improved };
}

function localSearch(ctx: ProblemContext, solInput: InternalRoute[], deadline: number, deep: boolean): InternalRoute[] {
  let sol = cloneSol(solInput);
  let better = true;
  let pass = 0;
  const maxPasses = deep ? 40 : 12;

  while (better && Date.now() < deadline && pass < maxPasses) {
    better = false;
    pass++;
    for (const r of sol) {
      if (twoOptRoute(ctx, r)) better = true;
      if (deep && orOptRoute(ctx, r)) better = true;
    }
    const rel = relocatePass(ctx, sol, deadline);
    if (rel.improved) {
      sol = rel.sol;
      better = true;
    }
    if (deep && Date.now() < deadline) {
      if (interRouteSwap(ctx, sol, deadline)) better = true;
      if (interRouteTwoOptStar(ctx, sol, deadline)) better = true;
    }
  }
  return sol;
}

// Initial builder that tracks any unassignable customers due to tight fleet capacity
function buildInitial(
  ctx: ProblemContext,
  rng: () => number,
  deadline: number,
): { sol: InternalRoute[]; leftover: number[] } {
  const pool = Array.from({ length: ctx.C }, (_, i) => i);
  const regret = repairPartial(ctx, [], pool, true);
  if (regret.leftover.length === 0) return regret;

  let best = regret;
  const order = pool.slice().sort((a, b) => ctx.customers[b].demand - ctx.customers[a].demand);
  let attempts = 0;
  while (Date.now() < deadline && attempts < 20) {
    attempts++;
    const trial = repairPartial(ctx, [], order, false);
    if (trial.leftover.length === 0) return trial;
    if (trial.leftover.length < best.leftover.length) best = trial;
    for (let i = order.length - 1; i > 0; i--) {
      const j = randInt(rng, 0, i);
      const tmp = order[i];
      order[i] = order[j];
      order[j] = tmp;
    }
  }
  return best;
}

// Helper to parse HH:MM time strings into minutes since midnight
function parseTimeMinutes(value?: string): number | null {
  if (!value) return null;
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const h = Number(match[1]);
  const m = Number(match[2]);
  if (h < 0 || h > 23 || m < 0 || m > 59) return null;
  return h * 60 + m;
}

// Genuine Graph Matching MD-CVRP solver:
// Phase 1: Weighted bipartite matching between customers and depot vehicle-slots (capacity-aware regret assignment)
// Phase 2: Iterative minimum-weight perfect/partial endpoint edge matching to pair & merge chains per depot
// Phase 3: Best-fit vehicle-slot matching and 2-opt tour polishing within each matched route
function solveGraphMatching(ctx: ProblemContext): { sol: InternalRoute[]; leftover: number[] } {
  const dm = ctx.distMat;
  const D = ctx.D;
  const C = ctx.C;
  const leftover: number[] = [];

  // Phase 1: Weighted bipartite customer-to-depot assignment using regret (second-best - best cost)
  const depotRemainingCap = ctx.depotSlots.map((slotIndices) =>
    slotIndices.reduce((acc, sIdx) => acc + ctx.slots[sIdx].capacity, 0),
  );
  const depotMaxSlotCap = ctx.depotSlots.map((slotIndices) =>
    slotIndices.length > 0 ? Math.max(...slotIndices.map((sIdx) => ctx.slots[sIdx].capacity)) : 0,
  );
  const assignedDepot = new Int32Array(C).fill(-1);

  const unassignedCusts = Array.from({ length: C }, (_, i) => i);
  const getEdgeWeight = (cIdx: number, k: number): number => {
    const c = ctx.customers[cIdx];
    const baseDist = dm[k][D + cIdx];
    // Slight congestion penalty so tightly-loaded depots balance toward alternate feasible depots
    const totalDepCap = ctx.depotSlots[k].reduce((a, s) => a + ctx.slots[s].capacity, 0);
    const loadRatio = totalDepCap > 0 ? 1 - depotRemainingCap[k] / totalDepCap : 1;
    const priorityFactor = c.priority === 'critical' ? 0.85 : c.priority === 'high' ? 0.93 : 1;
    return baseDist * priorityFactor * (1 + 0.18 * loadRatio);
  };

  while (unassignedCusts.length > 0) {
    let pickPos = -1;
    let pickDepot = -1;
    let bestRegret = -1;
    let bestWeight = Infinity;

    for (let pos = 0; pos < unassignedCusts.length; pos++) {
      const cIdx = unassignedCusts[pos];
      const c = ctx.customers[cIdx];
      let firstW = Infinity;
      let secondW = Infinity;
      let firstK = -1;

      for (let k = 0; k < D; k++) {
        if (!isDepotEligible(c, ctx.depots[k])) continue;
        if (ctx.depotSlots[k].length === 0) continue;
        if (c.demand > depotMaxSlotCap[k] + 1e-9) continue;
        if (c.demand > depotRemainingCap[k] + 1e-9) continue;
        const w = getEdgeWeight(cIdx, k);
        if (w < firstW) {
          secondW = firstW;
          firstW = w;
          firstK = k;
        } else if (w < secondW) {
          secondW = w;
        }
      }

      if (firstK < 0) continue;
      const regret = Number.isFinite(secondW) ? secondW - firstW : 1e6 - firstW;
      if (regret > bestRegret + 1e-9 || (Math.abs(regret - bestRegret) <= 1e-9 && firstW < bestWeight)) {
        bestRegret = regret;
        bestWeight = firstW;
        pickPos = pos;
        pickDepot = firstK;
      }
    }

    if (pickPos < 0) {
      for (const rem of unassignedCusts) leftover.push(rem);
      break;
    }

    const cIdx = unassignedCusts[pickPos];
    unassignedCusts.splice(pickPos, 1);
    assignedDepot[cIdx] = pickDepot;
    depotRemainingCap[pickDepot] -= ctx.customers[cIdx].demand;
  }

  // Phase 2 & 3: For each depot, perform minimum-weight endpoint edge matching to form vehicle tours
  const sol: InternalRoute[] = [];
  for (let k = 0; k < D; k++) {
    const cluster: number[] = [];
    for (let cIdx = 0; cIdx < C; cIdx++) {
      if (assignedDepot[cIdx] === k) cluster.push(cIdx);
    }
    if (cluster.length === 0) continue;

    const slotList = ctx.depotSlots[k]
      .slice()
      .sort((a, b) => ctx.slots[a].capacity - ctx.slots[b].capacity);
    const maxCap = Math.max(...slotList.map((sIdx) => ctx.slots[sIdx].capacity));
    const maxAllowedDist = Math.max(...slotList.map((sIdx) => ctx.slots[sIdx].maxDistance));

    // Each chain starts as a single customer [c]
    const chains: number[][] = cluster.map((c) => [c]);
    const chainLoads: number[] = cluster.map((c) => ctx.customers[c].demand);

    // Repeated greedy minimum-weight matching over chain endpoints (4 orientations per pair)
    // Edge objective balances direct connection distance minus depot round-trip cost reduction
    let mergedAny = true;
    while (mergedAny && chains.length > 1) {
      mergedAny = false;
      const used = new Uint8Array(chains.length);
      const candidates: {
        i: number;
        j: number;
        orient: 0 | 1 | 2 | 3;
        weight: number;
      }[] = [];

      for (let i = 0; i < chains.length; i++) {
        for (let j = i + 1; j < chains.length; j++) {
          if (chainLoads[i] + chainLoads[j] > maxCap + 1e-9) continue;
          const a = chains[i];
          const b = chains[j];
          const a0 = a[0];
          const a1 = a[a.length - 1];
          const b0 = b[0];
          const b1 = b[b.length - 1];

          // Compare all 4 endpoint matchings:
          // 0: a1 -> b0, 1: b1 -> a0, 2: a1 -> rev(b1), 3: rev(a0) -> b0
          const opts: Array<{ orient: 0 | 1 | 2 | 3; w: number }> = [
            { orient: 0, w: dm[D + a1][D + b0] - (dm[D + a1][k] + dm[k][D + b0]) },
            { orient: 1, w: dm[D + b1][D + a0] - (dm[D + b1][k] + dm[k][D + a0]) },
            { orient: 2, w: dm[D + a1][D + b1] - (dm[D + a1][k] + dm[k][D + b1]) },
            { orient: 3, w: dm[D + a0][D + b0] - (dm[D + a0][k] + dm[k][D + b0]) },
          ];
          let bestOpt = opts[0];
          for (let t = 1; t < opts.length; t++) {
            if (opts[t].w < bestOpt.w) bestOpt = opts[t];
          }
          // Only match pairs with genuine edge-matching savings or when we have more chains than vehicles
          if (bestOpt.w <= 0 || chains.length > slotList.length) {
            candidates.push({ i, j, orient: bestOpt.orient, weight: bestOpt.w });
          }
        }
      }

      if (candidates.length === 0) break;
      candidates.sort((x, y) => x.weight - y.weight);

      const newChains: number[][] = [];
      const newLoads: number[] = [];

      for (const cand of candidates) {
        if (used[cand.i] || used[cand.j]) continue;
        const a = chains[cand.i];
        const b = chains[cand.j];
        let combined: number[];
        if (cand.orient === 0) combined = a.concat(b);
        else if (cand.orient === 1) combined = b.concat(a);
        else if (cand.orient === 2) combined = a.concat(b.slice().reverse());
        else combined = a.slice().reverse().concat(b);

        if (Number.isFinite(maxAllowedDist) && routeDistance(ctx, k, combined) > maxAllowedDist + 1e-9) {
          continue;
        }
        used[cand.i] = 1;
        used[cand.j] = 1;
        newChains.push(combined);
        newLoads.push(chainLoads[cand.i] + chainLoads[cand.j]);
        mergedAny = true;
      }

      for (let i = 0; i < chains.length; i++) {
        if (!used[i]) {
          newChains.push(chains[i]);
          newLoads.push(chainLoads[i]);
        }
      }
      chains.length = 0;
      chainLoads.length = 0;
      chains.push(...newChains);
      chainLoads.push(...newLoads);
    }

    // Polish each chain with 2-opt, then best-fit match chains to vehicle slots (largest load first)
    const polished = chains
      .map((r) => {
        const tempRoute: InternalRoute = { depotIdx: k, slotIdx: slotList[0], customers: r.slice() };
        while (twoOptRoute(ctx, tempRoute)) {
          // repeat until 2-opt local optimum
        }
        return tempRoute.customers;
      })
      .sort((a, b) => routeLoad(ctx, b) - routeLoad(ctx, a));

    const usedSlots = new Set<number>();
    for (const r of polished) {
      const load = routeLoad(ctx, r);
      const dist = routeDistance(ctx, k, r);
      // Best-fit vehicle matching: smallest available slot whose capacity and maxDistance fit
      const slot = slotList.find(
        (sIdx) =>
          !usedSlots.has(sIdx) &&
          ctx.slots[sIdx].capacity + 1e-9 >= load &&
          dist <= ctx.slots[sIdx].maxDistance + 1e-9,
      );
      if (slot !== undefined) {
        usedSlots.add(slot);
        sol.push({ depotIdx: k, slotIdx: slot, customers: r });
      } else {
        leftover.push(...r);
      }
    }
  }

  // Final repair attempt across depots for any leftover customers
  if (leftover.length > 0) {
    return repairPartial(ctx, sol, leftover, true);
  }
  return { sol, leftover: [] };
}

// Internal helper: Nearest Neighbor + Relocate (used by hybrid / fallback only)
function solveNearestNeighbor(ctx: ProblemContext): { sol: InternalRoute[]; leftover: number[] } {
  const unvisited = new Set<number>(Array.from({ length: ctx.C }, (_, i) => i));
  const sol: InternalRoute[] = [];
  const byDepot: number[][] = ctx.depots.map(() => []);

  for (const cIdx of unvisited) {
    const c = ctx.customers[cIdx];
    let bestK = -1;
    let bestD = Infinity;
    for (let k = 0; k < ctx.D; k++) {
      if (!isDepotEligible(c, ctx.depots[k]) || ctx.depotSlots[k].length === 0) continue;
      if (ctx.distMat[k][ctx.D + cIdx] < bestD) {
        bestD = ctx.distMat[k][ctx.D + cIdx];
        bestK = k;
      }
    }
    if (bestK >= 0) byDepot[bestK].push(cIdx);
  }

  for (let k = 0; k < ctx.D; k++) {
    const remaining = new Set<number>(byDepot[k]);
    for (const sIdx of ctx.depotSlots[k]) {
      if (remaining.size === 0) break;
      const cap = ctx.slots[sIdx].capacity;
      const maxD = ctx.slots[sIdx].maxDistance;
      let load = 0;
      let currNode = k;
      const route: number[] = [];

      while (remaining.size > 0) {
        let bestNext = -1;
        let bestDist = Infinity;
        for (const cIdx of remaining) {
          const dem = ctx.customers[cIdx].demand;
          if (load + dem > cap + 1e-9) continue;
          const d = ctx.distMat[currNode][ctx.D + cIdx];
          if (d < bestDist) {
            if (Number.isFinite(maxD) && routeDistance(ctx, k, [...route, cIdx]) > maxD + 1e-9) continue;
            bestDist = d;
            bestNext = cIdx;
          }
        }
        if (bestNext < 0) break;
        route.push(bestNext);
        load += ctx.customers[bestNext].demand;
        currNode = ctx.D + bestNext;
        remaining.delete(bestNext);
        unvisited.delete(bestNext);
      }
      if (route.length > 0) {
        sol.push({ depotIdx: k, slotIdx: sIdx, customers: route });
      }
    }
  }

  if (unvisited.size > 0) {
    return repairPartial(ctx, sol, Array.from(unvisited), true);
  }
  return { sol, leftover: [] };
}

// Algorithm 2: Multi-Depot Clarke-Wright Savings + 2-opt
function solveClarkeWright(ctx: ProblemContext): { sol: InternalRoute[]; leftover: number[] } {
  const byDepot: number[][] = ctx.depots.map(() => []);
  const overflow: number[] = [];

  for (let cIdx = 0; cIdx < ctx.C; cIdx++) {
    const c = ctx.customers[cIdx];
    let bestK = -1;
    let bestD = Infinity;
    for (let k = 0; k < ctx.D; k++) {
      if (!isDepotEligible(c, ctx.depots[k]) || ctx.depotSlots[k].length === 0) continue;
      if (ctx.distMat[k][ctx.D + cIdx] < bestD) {
        bestD = ctx.distMat[k][ctx.D + cIdx];
        bestK = k;
      }
    }
    if (bestK >= 0) byDepot[bestK].push(cIdx);
    else overflow.push(cIdx);
  }

  const sol: InternalRoute[] = [];
  const dm = ctx.distMat;
  const D = ctx.D;

  for (let k = 0; k < ctx.D; k++) {
    const custs = byDepot[k];
    if (custs.length === 0) continue;
    const slotList = ctx.depotSlots[k].slice().sort((a, b) => ctx.slots[b].capacity - ctx.slots[a].capacity);
    if (slotList.length === 0) {
      overflow.push(...custs);
      continue;
    }

    let routes: number[][] = custs.map((c) => [c]);
    const savings: { i: number; j: number; s: number }[] = [];
    for (let a = 0; a < custs.length; a++) {
      for (let b = a + 1; b < custs.length; b++) {
        const i = custs[a];
        const j = custs[b];
        const s = dm[k][D + i] + dm[k][D + j] - dm[D + i][D + j];
        if (s > 0) savings.push({ i, j, s });
      }
    }
    savings.sort((a, b) => b.s - a.s);

    const maxCap = Math.max(...slotList.map((sIdx) => ctx.slots[sIdx].capacity));
    for (const { i, j } of savings) {
      const rI = routes.findIndex((r) => r[0] === i || r[r.length - 1] === i);
      const rJ = routes.findIndex((r) => r[0] === j || r[r.length - 1] === j);
      if (rI < 0 || rJ < 0 || rI === rJ) continue;
      const ra = routes[rI];
      const rb = routes[rJ];
      if (routeLoad(ctx, ra) + routeLoad(ctx, rb) > maxCap + 1e-9) continue;

      let merged: number[] | null = null;
      if (ra[ra.length - 1] === i && rb[0] === j) merged = ra.concat(rb);
      else if (ra[0] === i && rb[rb.length - 1] === j) merged = rb.concat(ra);
      else if (ra[ra.length - 1] === i && rb[rb.length - 1] === j) merged = ra.concat(rb.slice().reverse());
      else if (ra[0] === i && rb[0] === j) merged = ra.slice().reverse().concat(rb);

      if (merged) {
        routes[rI] = merged;
        routes.splice(rJ, 1);
      }
    }

    routes = routes.sort((a, b) => routeLoad(ctx, b) - routeLoad(ctx, a));
    const used = new Set<number>();
    for (const r of routes) {
      const load = routeLoad(ctx, r);
      const dist = routeDistance(ctx, k, r);
      const slot = slotList.find(
        (sIdx) =>
          !used.has(sIdx) &&
          load <= ctx.slots[sIdx].capacity + 1e-9 &&
          dist <= ctx.slots[sIdx].maxDistance + 1e-9,
      );
      if (slot !== undefined) {
        used.add(slot);
        sol.push({ depotIdx: k, slotIdx: slot, customers: r });
      } else {
        overflow.push(...r);
      }
    }
  }

  let finalSol = sol;
  let leftover: number[] = [];
  if (overflow.length > 0) {
    const rep = repairPartial(ctx, sol, overflow, true);
    finalSol = rep.sol;
    leftover = rep.leftover;
  }
  for (const r of finalSol) twoOptRoute(ctx, r);
  return { sol: finalSol, leftover };
}

type EmitFn = (partial: Omit<LiveProgressEvent, 'elapsedMs' | 'customersTotal' | 'vehiclesTotal'>) => void;

// Algorithm 3: Adaptive Large Neighborhood Search (ALNS)
async function runAlnsAsync(
  ctx: ProblemContext,
  seconds: number,
  seed: number,
  startSol: InternalRoute[] | null,
  startTimeMs: number,
  history: ConvergencePoint[],
  emit: EmitFn,
  signal?: AbortSignal,
  phaseLabel = 'ALNS',
): Promise<{ sol: InternalRoute[]; leftover: number[]; iterations: number }> {
  const rng = createRng(seed);
  const t0 = Date.now();
  const budgetMs = Math.max(400, seconds * 1000);
  const deadline = t0 + budgetMs;

  const init = startSol ? { sol: cloneSol(startSol), leftover: [] } : buildInitial(ctx, rng, t0 + 800);
  let cur = init.sol;
  let best = cloneSol(cur);
  let curCost = totalDistance(ctx, cur);
  let bestCost = curCost;
  const leftover = init.leftover;

  history.push({ timeSec: Number(((Date.now() - startTimeMs) / 1000).toFixed(2)), cost: Number(bestCost.toFixed(3)), phase: phaseLabel });

  const ops: { name: 'random' | 'related' | 'worst'; regret: boolean; weight: number }[] = [
    { name: 'random', regret: false, weight: 1 },
    { name: 'random', regret: true, weight: 1 },
    { name: 'related', regret: false, weight: 1 },
    { name: 'related', regret: true, weight: 1 },
    { name: 'worst', regret: false, weight: 1 },
    { name: 'worst', regret: true, weight: 1 },
  ];

  const t0Cost = Math.max(1e-6, curCost);
  const alnsCutoff = t0 + budgetMs * 0.85;
  const maxRemove = Math.max(1, Math.min(28, Math.floor(ctx.C / 4)));
  let iterations = 0;
  let lastEmit = 0;

  while (Date.now() < alnsCutoff && !signal?.aborted) {
    iterations++;
    const now = Date.now();
    const frac = Math.min(0.99, (now - t0) / (budgetMs * 0.85));

    const totalW = ops.reduce((a, o) => a + o.weight, 0);
    let pick = rng() * totalW;
    let op = ops[0];
    for (const o of ops) {
      pick -= o.weight;
      if (pick <= 0) {
        op = o;
        break;
      }
    }

    const q = randInt(rng, 1, maxRemove);
    const removed = destroy(ctx, cur, op.name, q, rng);
    const cand = repairFull(ctx, dropCustomers(cur, removed), Array.from(removed), op.regret);
    let score = 0.1;

    if (cand) {
      const candCost = totalDistance(ctx, cand);
      const delta = candCost - curCost;
      if (candCost < bestCost - 1e-9) {
        best = cand;
        cur = cand;
        bestCost = candCost;
        curCost = candCost;
        score = 5;
        history.push({
          timeSec: Number(((now - startTimeMs) / 1000).toFixed(2)),
          cost: Number(bestCost.toFixed(3)),
          phase: phaseLabel,
        });
      } else {
        const temp = 0.015 * t0Cost * (1 - frac) + 1e-9;
        if (delta < 0 || rng() < Math.exp(-delta / temp)) {
          cur = cand;
          curCost = candCost;
          score = delta < 0 ? 2 : 0.5;
        }
      }
    }
    op.weight = Math.max(0.05, 0.9 * op.weight + 0.1 * score);

    if (now - lastEmit >= 160) {
      lastEmit = now;
      emit({
        type: 'progress',
        stage: 'algorithm',
        stageStatus: 'running',
        percent: Math.round(35 + frac * 42),
        message: `${phaseLabel} iteration ${iterations} — best ${bestCost.toFixed(2)} ${ctx.unit}`,
        customersAssigned: assignedCustomerCount(best),
        customersUnassigned: leftover.length + ctx.unassigned.length,
        vehiclesAllocated: best.length,
        routesGenerated: best.length,
        bestDistance: Number(bestCost.toFixed(3)),
        iteration: iterations,
      });
      await yieldTick();
    }
  }

  best = localSearch(ctx, best, deadline, true);
  history.push({
    timeSec: Number(((Date.now() - startTimeMs) / 1000).toFixed(2)),
    cost: Number(totalDistance(ctx, best).toFixed(3)),
    phase: `${phaseLabel} + LS`,
  });

  return { sol: best, leftover, iterations };
}

// Algorithm 4: Variable Neighborhood Search (VNS)
async function runVnsAsync(
  ctx: ProblemContext,
  seconds: number,
  seed: number,
  startTimeMs: number,
  history: ConvergencePoint[],
  emit: EmitFn,
  signal?: AbortSignal,
): Promise<{ sol: InternalRoute[]; leftover: number[]; iterations: number }> {
  const rng = createRng(seed);
  const t0 = Date.now();
  const budgetMs = Math.max(400, seconds * 1000);
  const deadline = t0 + budgetMs;

  const init = solveClarkeWright(ctx);
  let best = localSearch(ctx, init.sol, t0 + Math.min(400, budgetMs * 0.25), true);
  let bestCost = totalDistance(ctx, best);
  history.push({ timeSec: Number(((Date.now() - startTimeMs) / 1000).toFixed(2)), cost: Number(bestCost.toFixed(3)), phase: 'VNS Init' });

  let k = 1;
  const kMax = 5;
  let iterations = 0;
  let staleIters = 0;
  const maxStaleIters = Math.max(25, kMax * 8);
  const minExploreMs = Math.min(budgetMs, 450);
  let lastEmit = 0;

  while (Date.now() < deadline && !signal?.aborted) {
    iterations++;
    // Shaking proportional to neighborhood k (ruin k*2 related/random stops + regret reinsert)
    const shakeSize = Math.max(2, Math.min(ctx.C - 1, k * 2 + 1));
    const op = k % 2 === 0 ? 'related' : 'random';
    const removed = destroy(ctx, best, op, shakeSize, rng);
    const shaken = repairFull(ctx, dropCustomers(best, removed), Array.from(removed), true);

    if (shaken) {
      let cand = shaken;
      // Cycle systematically through neighborhoods
      for (const r of cand) {
        twoOptRoute(ctx, r);
        if (k >= 2) orOptRoute(ctx, r);
      }
      if (k >= 3) {
        const rel = relocatePass(ctx, cand, Math.min(deadline, Date.now() + 90));
        cand = rel.sol;
      }
      if (k >= 4) interRouteSwap(ctx, cand, Math.min(deadline, Date.now() + 90));
      if (k >= 5) interRouteTwoOptStar(ctx, cand, Math.min(deadline, Date.now() + 90));

      const candCost = totalDistance(ctx, cand);
      if (candCost < bestCost - 1e-9) {
        best = cand;
        bestCost = candCost;
        k = 1;
        staleIters = 0;
        history.push({
          timeSec: Number(((Date.now() - startTimeMs) / 1000).toFixed(2)),
          cost: Number(bestCost.toFixed(3)),
          phase: `VNS N${k}`,
        });
      } else {
        k = k >= kMax ? 1 : k + 1;
        staleIters++;
      }
    } else {
      k = k >= kMax ? 1 : k + 1;
      staleIters++;
    }

    if (staleIters >= maxStaleIters && Date.now() - t0 >= minExploreMs) {
      break;
    }

    const now = Date.now();
    if (now - lastEmit >= 160) {
      lastEmit = now;
      const frac = Math.min(0.99, (now - t0) / budgetMs);
      emit({
        type: 'progress',
        stage: 'algorithm',
        stageStatus: 'running',
        percent: Math.round(35 + frac * 42),
        message: `VNS neighborhood k=${k}/${kMax} (iter ${iterations}) — best ${bestCost.toFixed(2)} ${ctx.unit}`,
        customersAssigned: assignedCustomerCount(best),
        customersUnassigned: init.leftover.length + ctx.unassigned.length,
        vehiclesAllocated: best.length,
        routesGenerated: best.length,
        bestDistance: Number(bestCost.toFixed(3)),
        iteration: iterations,
      });
      await yieldTick();
    }
  }

  return { sol: best, leftover: init.leftover, iterations };
}

// Algorithm 5: Tabu Search (short-term tenure memory + aspiration + diversification)
async function runTabuAsync(
  ctx: ProblemContext,
  seconds: number,
  seed: number,
  startTimeMs: number,
  history: ConvergencePoint[],
  emit: EmitFn,
  signal?: AbortSignal,
): Promise<{ sol: InternalRoute[]; leftover: number[]; iterations: number }> {
  const rng = createRng(seed);
  const t0 = Date.now();
  const budgetMs = Math.max(400, seconds * 1000);
  const deadline = t0 + budgetMs;

  const init = solveClarkeWright(ctx);
  let cur = cloneSol(init.sol);
  for (const r of cur) twoOptRoute(ctx, r);
  let best = cloneSol(cur);
  let bestCost = totalDistance(ctx, best);
  history.push({ timeSec: Number(((Date.now() - startTimeMs) / 1000).toFixed(2)), cost: Number(bestCost.toFixed(3)), phase: 'Tabu Init' });

  const tenure = Math.max(6, Math.min(24, Math.floor(ctx.C * 0.35)));
  const tabuUntil = new Map<string, number>(); // key = `${custIdx}:${slotIdx}`
  let iter = 0;
  let stale = 0;
  let staleCycles = 0;
  const maxStaleCycles = 3;
  const minExploreMs = Math.min(budgetMs, 400);
  let lastEmit = 0;

  while (Date.now() < deadline && !signal?.aborted) {
    iter++;
    let bestMoveSol: InternalRoute[] | null = null;
    let bestMoveCost = Infinity;
    let bestMoveKey = '';

    // Sample candidate relocate moves across active customers (keeps iteration crisp on large sets)
    const sampleCount = Math.min(ctx.C, 18);
    const curIds: number[] = [];
    for (const r of cur) {
      for (const c of r.customers) curIds.push(c);
    }

    for (let s = 0; s < sampleCount && curIds.length > 0; s++) {
      const custIdx = curIds[randInt(rng, 0, curIds.length - 1)];
      const curRoute = cur.find((r) => r.customers.includes(custIdx));
      if (!curRoute) continue;

      const dropped = dropCustomers(cur, new Set([custIdx]));
      const opts = insertionOptions(ctx, dropped, custIdx).slice(0, 4);

      for (const opt of opts) {
        const cand = cloneSol(dropped);
        if (opt.routeIdx < 0) {
          cand.push({ depotIdx: opt.depotIdx, slotIdx: opt.slotIdx, customers: [custIdx] });
        } else {
          cand[opt.routeIdx].customers.splice(opt.pos, 0, custIdx);
        }
        const cost = totalDistance(ctx, cand);
        const moveKey = `${custIdx}:${opt.slotIdx}`;
        const isTabu = (tabuUntil.get(moveKey) ?? 0) > iter;
        const aspiration = cost < bestCost - 1e-9;

        if ((!isTabu || aspiration) && cost < bestMoveCost) {
          bestMoveCost = cost;
          bestMoveSol = cand;
          bestMoveKey = moveKey;
        }
      }
    }

    if (bestMoveSol) {
      cur = bestMoveSol;
      for (const r of cur) twoOptRoute(ctx, r);
      const polishedCost = totalDistance(ctx, cur);
      tabuUntil.set(bestMoveKey, iter + tenure + randInt(rng, 0, 3));

      if (polishedCost < bestCost - 1e-9) {
        best = cloneSol(cur);
        bestCost = polishedCost;
        stale = 0;
        staleCycles = 0;
        history.push({
          timeSec: Number(((Date.now() - startTimeMs) / 1000).toFixed(2)),
          cost: Number(bestCost.toFixed(3)),
          phase: 'Tabu Search',
        });
      } else {
        stale++;
      }
    } else {
      stale++;
    }

    // Diversification kick if stagnated; stop cleanly after repeated stagnant cycles
    if (stale >= 18) {
      stale = 0;
      staleCycles++;
      if (staleCycles >= maxStaleCycles && Date.now() - t0 >= minExploreMs) {
        break;
      }
      const removed = destroy(ctx, cur, 'worst', Math.max(2, Math.floor(ctx.C * 0.15)), rng);
      const kicked = repairFull(ctx, dropCustomers(cur, removed), Array.from(removed), true);
      if (kicked) cur = kicked;
    }

    const now = Date.now();
    if (now - lastEmit >= 160) {
      lastEmit = now;
      const frac = Math.min(0.99, (now - t0) / budgetMs);
      emit({
        type: 'progress',
        stage: 'algorithm',
        stageStatus: 'running',
        percent: Math.round(35 + frac * 42),
        message: `Tabu Search iter ${iter} (tenure ${tenure}) — best ${bestCost.toFixed(2)} ${ctx.unit}`,
        customersAssigned: assignedCustomerCount(best),
        customersUnassigned: init.leftover.length + ctx.unassigned.length,
        vehiclesAllocated: best.length,
        routesGenerated: best.length,
        bestDistance: Number(bestCost.toFixed(3)),
        iteration: iter,
      });
      await yieldTick();
    }
  }

  return { sol: best, leftover: init.leftover, iterations: iter };
}

function encodeGiantTour(sol: InternalRoute[]): number[] {
  const out: number[] = [];
  for (const r of sol) {
    for (const c of r.customers) out.push(c);
  }
  return out;
}

function orderCrossover(p1: number[], p2: number[], rng: () => number): number[] {
  const n = p1.length;
  if (n <= 2) return p1.slice();
  const a = randInt(rng, 0, n - 2);
  const b = randInt(rng, a + 1, n - 1);
  const child = new Array<number>(n).fill(-1);
  const inChild = new Set<number>();
  for (let i = a; i <= b; i++) {
    child[i] = p1[i];
    inChild.add(p1[i]);
  }
  let pos = (b + 1) % n;
  for (let i = 0; i < n; i++) {
    const gene = p2[(b + 1 + i) % n];
    if (!inChild.has(gene)) {
      child[pos] = gene;
      pos = (pos + 1) % n;
    }
  }
  return child;
}

function decodeTour(ctx: ProblemContext, tour: number[]): InternalRoute[] | null {
  const sol: InternalRoute[] = [];
  for (const cIdx of tour) {
    const opts = insertionOptions(ctx, sol, cIdx);
    if (opts.length === 0) return null;
    const chosen = opts[0];
    if (chosen.routeIdx < 0) sol.push({ depotIdx: chosen.depotIdx, slotIdx: chosen.slotIdx, customers: [cIdx] });
    else sol[chosen.routeIdx].customers.splice(chosen.pos, 0, cIdx);
  }
  return sol;
}

// Algorithm 6: Hybrid Genetic Search + ALNS + VNS
async function runHybridAsync(
  ctx: ProblemContext,
  seconds: number,
  seed: number,
  startTimeMs: number,
  history: ConvergencePoint[],
  emit: EmitFn,
  signal?: AbortSignal,
): Promise<{ sol: InternalRoute[]; leftover: number[]; log: string[] }> {
  const rng = createRng(seed);
  const log: string[] = [];
  const totalMs = Math.max(800, seconds * 1000);
  const t0 = Date.now();

  const cw = solveClarkeWright(ctx);
  const nn = solveNearestNeighbor(ctx);
  const reg = buildInitial(ctx, rng, t0 + 300);

  const candidates = [cw, nn, reg].filter((x) => x.leftover.length === 0);
  const poolSource = candidates.length > 0 ? candidates : [cw, nn, reg].sort((a, b) => a.leftover.length - b.leftover.length);

  const pop = poolSource
    .map((x) => ({ sol: x.sol, tour: encodeGiantTour(x.sol), cost: totalDistance(ctx, x.sol), leftover: x.leftover }))
    .sort((a, b) => a.leftover.length - b.leftover.length || a.cost - b.cost);

  let best = cloneSol(pop[0].sol);
  let bestCost = pop[0].cost;
  const leftover = pop[0].leftover;
  history.push({ timeSec: Number(((Date.now() - startTimeMs) / 1000).toFixed(2)), cost: Number(bestCost.toFixed(3)), phase: 'HGS Init' });
  log.push(`Initial population best: ${bestCost.toFixed(2)} ${ctx.unit} (${leftover.length} unassigned)`);

  const hgsDeadline = t0 + totalMs * 0.35;
  let gens = 0;
  let lastEmit = 0;

  while (Date.now() < hgsDeadline && gens < 160 && !signal?.aborted && leftover.length === 0) {
    gens++;
    const p1 = pop[randInt(rng, 0, Math.min(pop.length - 1, 5))];
    const p2 = pop[randInt(rng, 0, pop.length - 1)];
    if (p1.tour.length === 0 || p2.tour.length === 0) break;

    const childTour = orderCrossover(p1.tour, p2.tour, rng);
    if (rng() < 0.25 && childTour.length > 1) {
      const i = randInt(rng, 0, childTour.length - 1);
      const j = randInt(rng, 0, childTour.length - 1);
      const tmp = childTour[i];
      childTour[i] = childTour[j];
      childTour[j] = tmp;
    }

    const decoded = decodeTour(ctx, childTour);
    if (!decoded) continue;
    const educated = localSearch(ctx, decoded, Math.min(hgsDeadline, Date.now() + 70), false);
    const cost = totalDistance(ctx, educated);
    pop.push({ sol: educated, tour: encodeGiantTour(educated), cost, leftover: [] });
    pop.sort((a, b) => a.cost - b.cost);
    if (pop.length > 12) pop.length = 12;
    if (cost < bestCost - 1e-9) {
      best = cloneSol(educated);
      bestCost = cost;
      history.push({ timeSec: Number(((Date.now() - startTimeMs) / 1000).toFixed(2)), cost: Number(bestCost.toFixed(3)), phase: 'HGS Crossover' });
    }

    const now = Date.now();
    if (now - lastEmit >= 160) {
      lastEmit = now;
      emit({
        type: 'progress',
        stage: 'algorithm',
        stageStatus: 'running',
        percent: Math.round(35 + ((now - t0) / totalMs) * 35),
        message: `HGS generation ${gens} — best ${bestCost.toFixed(2)} ${ctx.unit}`,
        customersAssigned: assignedCustomerCount(best),
        customersUnassigned: leftover.length + ctx.unassigned.length,
        vehiclesAllocated: best.length,
        routesGenerated: best.length,
        bestDistance: Number(bestCost.toFixed(3)),
        iteration: gens,
      });
      await yieldTick();
    }
  }
  log.push(`HGS (${gens} generations): ${bestCost.toFixed(2)} ${ctx.unit}`);

  const remainingSec = Math.max(0.4, (t0 + totalMs - Date.now()) / 1000);
  if (leftover.length === 0 && !signal?.aborted) {
    const alnsRes = await runAlnsAsync(ctx, remainingSec, seed + 101, best, startTimeMs, history, emit, signal, 'ALNS+VNS');
    best = alnsRes.sol;
    log.push(`ALNS + VNS (${alnsRes.iterations} iterations): ${totalDistance(ctx, best).toFixed(2)} ${ctx.unit}`);
  }

  return { sol: best, leftover, log };
}

// Independent Feasibility Validator
export function validateRoutes(
  depots: Depot[],
  customers: Customer[],
  routes: OptimizedRoute[],
  mode: CoordinateMode,
  unit: DistanceUnit,
  vehicles?: Vehicle[],
  distanceMatrix?: number[][],
  ignoreMissingCodes?: Set<string>,
): string[] {
  const errors: string[] = [];
  const activeDepots = depots.filter((d) => d.active);
  const depotMap = new Map(activeDepots.map((d, idx) => [d.code, { depot: d, idx }]));
  const custMap = new Map(customers.map((c, idx) => [c.code, { cust: c, idx }]));
  const vehicleMap = new Map((vehicles ?? []).filter((v) => v.active).map((v) => [v.code, v]));

  const seenCustomers: string[] = [];
  const depotUsedCount = new Map<string, number>();
  const usedVehicleCodes = new Set<string>();
  const D = activeDepots.length;

  for (let i = 0; i < routes.length; i++) {
    const r = routes[i];
    const depEntry = depotMap.get(r.depotCode);
    if (!depEntry) {
      errors.push(`Route ${i + 1}: unknown or inactive depot ${r.depotCode}`);
      continue;
    }

    if (usedVehicleCodes.has(r.vehicleCode)) {
      errors.push(`Route ${i + 1}: duplicate vehicle assignment ${r.vehicleCode}`);
    }
    usedVehicleCodes.add(r.vehicleCode);
    depotUsedCount.set(r.depotCode, (depotUsedCount.get(r.depotCode) ?? 0) + 1);

    let calcLoad = 0;
    let calcDist = 0;
    let prevNodeIdx = depEntry.idx;
    let prevObj: { x: number; y: number; lat?: number; lng?: number } = depEntry.depot;

    for (const cCode of r.customers) {
      const cEntry = custMap.get(cCode);
      if (!cEntry) {
        errors.push(`Route ${i + 1}: unknown customer ${cCode}`);
        continue;
      }
      seenCustomers.push(cCode);
      calcLoad += cEntry.cust.demand;
      if (!isDepotEligible(cEntry.cust, depEntry.depot)) {
        errors.push(`Route ${i + 1}: customer ${cCode} ineligible for depot ${r.depotCode}`);
      }
      const nextNodeIdx = D + cEntry.idx;
      calcDist += distanceMatrix
        ? distanceMatrix[prevNodeIdx][nextNodeIdx]
        : computePairDistance(prevObj, cEntry.cust, mode, unit);
      prevNodeIdx = nextNodeIdx;
      prevObj = cEntry.cust;
    }

    calcDist += distanceMatrix
      ? distanceMatrix[prevNodeIdx][depEntry.idx]
      : computePairDistance(prevObj, depEntry.depot, mode, unit);

    const customV = vehicleMap.get(r.vehicleCode);
    const maxCap = customV ? customV.capacity : depEntry.depot.capacity;
    if (calcLoad > maxCap + 1e-6) {
      errors.push(`Route ${i + 1} (${r.vehicleCode}): load ${calcLoad.toFixed(1)} exceeds capacity ${maxCap.toFixed(1)}`);
    }
    if (customV?.maxDistance && customV.maxDistance > 0 && calcDist > customV.maxDistance + 1e-4) {
      errors.push(`Route ${i + 1} (${r.vehicleCode}): distance ${calcDist.toFixed(2)} exceeds max ${customV.maxDistance.toFixed(2)}`);
    }
    if (Math.abs(calcDist - r.distance) > 1e-2) {
      errors.push(`Route ${i + 1}: distance mismatch (reported ${r.distance.toFixed(3)}, actual ${calcDist.toFixed(3)})`);
    }
  }

  const counts = new Map<string, number>();
  for (const c of seenCustomers) counts.set(c, (counts.get(c) ?? 0) + 1);
  for (const c of customers) {
    if (ignoreMissingCodes?.has(c.code)) continue;
    const cnt = counts.get(c.code) ?? 0;
    if (cnt === 0) errors.push(`Customer ${c.code} was not served by any route`);
    else if (cnt > 1) errors.push(`Customer ${c.code} was served ${cnt} times (duplicate assignment)`);
  }

  for (const [depCode, count] of depotUsedCount.entries()) {
    const depEntry = depotMap.get(depCode);
    if (!depEntry) continue;
    const customForDep = (vehicles ?? []).filter((v) => v.active && v.depotCode === depCode);
    const limit = customForDep.length > 0 ? customForDep.length : depEntry.depot.vehicles;
    if (count > limit) {
      errors.push(`Depot ${depCode}: ${count} routes exceed available vehicles (${limit})`);
    }
  }

  return errors;
}

export async function runOptimizationAsync(
  input: OptimizerInput,
  options: RunOptions = {},
): Promise<OptimizationRun> {
  const startTimeMs = Date.now();
  const { onProgress, signal } = options;
  const totalCustomers = input.customers?.length ?? 0;
  const totalActiveVehicles = (() => {
    const activeDepots = (input.depots || []).filter((d) => d.active);
    return activeDepots.reduce((sum, dep) => {
      const custom = (input.vehicles || []).filter((v) => v.active && v.depotCode === dep.code);
      return sum + (custom.length > 0 ? custom.length : Math.max(0, Math.floor(dep.vehicles)));
    }, 0);
  })();

  const stages: PipelineStageState[] = [
    { id: 'validation', label: 'Dataset validation', status: 'pending', detail: 'Pending' },
    { id: 'depot-assignment', label: 'Customer-to-depot assignment', status: 'pending', detail: 'Pending' },
    { id: 'vehicle-allocation', label: 'Vehicle allocation', status: 'pending', detail: 'Pending' },
    { id: 'algorithm', label: 'Algorithm execution', status: 'pending', detail: 'Pending' },
    { id: 'route-generation', label: 'Route generation', status: 'pending', detail: 'Pending' },
    { id: 'constraint-validation', label: 'Constraint validation', status: 'pending', detail: 'Pending' },
    { id: 'final-results', label: 'Final optimization results', status: 'pending', detail: 'Pending' },
  ];

  const emit: EmitFn = (partial) => {
    onProgress?.({
      ...partial,
      algorithm: input.algorithm,
      elapsedMs: Date.now() - startTimeMs,
      customersTotal: totalCustomers,
      vehiclesTotal: totalActiveVehicles,
    });
  };

  const setStage = (
    id: PipelineStageState['id'],
    status: PipelineStageState['status'],
    detail: string,
    elapsedMs?: number,
  ) => {
    const st = stages.find((s) => s.id === id);
    if (st) {
      st.status = status;
      st.detail = detail;
      if (elapsedMs !== undefined) st.elapsedMs = elapsedMs;
    }
  };

  // Stage 1: Dataset Validation
  const s1Start = Date.now();
  setStage('validation', 'running', 'Checking depots, vehicles, customers, and coordinates…');
  emit({
    type: 'stage',
    stage: 'validation',
    stageStatus: 'running',
    percent: 5,
    message: 'Validating dataset integrity…',
    customersAssigned: 0,
    customersUnassigned: 0,
    vehiclesAllocated: 0,
    routesGenerated: 0,
  });
  await yieldTick();

  const ctx = buildContext(input);
  setStage(
    'validation',
    'done',
    `${ctx.depots.length} active depot(s), ${ctx.allCustomers.length} customer(s), ${ctx.slots.length} vehicle slot(s) verified`,
    Date.now() - s1Start,
  );
  emit({
    type: 'stage',
    stage: 'validation',
    stageStatus: 'done',
    percent: 14,
    message: `Validated ${ctx.allCustomers.length} customers across ${ctx.depots.length} active depots.`,
    customersAssigned: 0,
    customersUnassigned: ctx.unassigned.length,
    vehiclesAllocated: 0,
    routesGenerated: 0,
  });

  // Stage 2: Customer-to-Depot Assignment
  const s2Start = Date.now();
  setStage(
    'depot-assignment',
    ctx.unassigned.length > 0 ? 'warning' : 'done',
    `${ctx.C} eligible customer(s) mapped to ${ctx.depots.length} depot(s)${ctx.unassigned.length > 0 ? `; ${ctx.unassigned.length} ineligible` : ''}`,
    Date.now() - s2Start,
  );
  emit({
    type: 'stage',
    stage: 'depot-assignment',
    stageStatus: ctx.unassigned.length > 0 ? 'warning' : 'done',
    percent: 24,
    message: `Assigned ${ctx.C}/${ctx.allCustomers.length} eligible customers to suitable depots.`,
    customersAssigned: ctx.C,
    customersUnassigned: ctx.unassigned.length,
    vehiclesAllocated: 0,
    routesGenerated: 0,
  });
  await yieldTick();

  // Stage 3: Vehicle Allocation
  const s3Start = Date.now();
  const totalCap = ctx.slots.reduce((a, s) => a + s.capacity, 0);
  setStage(
    'vehicle-allocation',
    'done',
    `${ctx.slots.length} active vehicle slot(s) prepared (${totalCap.toFixed(0)} total capacity)`,
    Date.now() - s3Start,
  );
  emit({
    type: 'stage',
    stage: 'vehicle-allocation',
    stageStatus: 'done',
    percent: 32,
    message: `Prepared ${ctx.slots.length} active vehicles (${totalCap.toFixed(0)} capacity).`,
    customersAssigned: ctx.C,
    customersUnassigned: ctx.unassigned.length,
    vehiclesAllocated: ctx.slots.length,
    routesGenerated: 0,
  });
  await yieldTick();

  if (signal?.aborted) {
    throw new Error('Optimization cancelled by user.');
  }

  // Stage 4: Algorithm Execution
  const s4Start = Date.now();
  const seconds = Math.max(1, Math.min(90, input.seconds || 4));
  const seed = Number.isFinite(input.seed) ? Math.floor(input.seed) : 0;
  const history: ConvergencePoint[] = [];
  const log: string[] = [];

  setStage('algorithm', 'running', `Executing ${input.algorithm}…`);
  emit({
    type: 'stage',
    stage: 'algorithm',
    stageStatus: 'running',
    percent: 36,
    message: `Running ${input.algorithm.toUpperCase()} optimization…`,
    customersAssigned: 0,
    customersUnassigned: ctx.unassigned.length,
    vehiclesAllocated: 0,
    routesGenerated: 0,
  });

  let sol: InternalRoute[] = [];
  let solverLeftover: number[] = [];

  if (ctx.C === 0) {
    log.push('No eligible customers could enter the solver; check unassigned reasons.');
  } else if (input.algorithm === 'graph-matching') {
    const res = solveGraphMatching(ctx);
    sol = res.sol;
    solverLeftover = res.leftover;
    const d = totalDistance(ctx, sol);
    history.push({ timeSec: Number(((Date.now() - startTimeMs) / 1000).toFixed(2)), cost: Number(d.toFixed(3)), phase: 'Graph Matching' });
    log.push(`Graph Matching (weighted bipartite + min-weight edge pairing + 2-opt): ${d.toFixed(2)} ${ctx.unit} (${solverLeftover.length} unassigned)`);
  } else if (input.algorithm === 'vns') {
    const res = await runVnsAsync(ctx, seconds, seed, startTimeMs, history, emit, signal);
    sol = res.sol;
    solverLeftover = res.leftover;
    log.push(`VNS (${res.iterations} iterations): ${totalDistance(ctx, sol).toFixed(2)} ${ctx.unit}`);
  } else if (input.algorithm === 'tabu') {
    const res = await runTabuAsync(ctx, seconds, seed, startTimeMs, history, emit, signal);
    sol = res.sol;
    solverLeftover = res.leftover;
    log.push(`Tabu Search (${res.iterations} iterations): ${totalDistance(ctx, sol).toFixed(2)} ${ctx.unit}`);
  } else {
    const res = await runHybridAsync(ctx, seconds, seed, startTimeMs, history, emit, signal);
    sol = res.sol;
    solverLeftover = res.leftover;
    log.push(...res.log);
  }

  if (signal?.aborted) {
    throw new Error('Optimization cancelled by user.');
  }

  // Record any solver leftover customers explicitly with capacity/fleet reason
  const allUnassigned: UnassignedCustomer[] = ctx.unassigned.slice();
  for (const cIdx of solverLeftover) {
    const c = ctx.customers[cIdx];
    allUnassigned.push({
      code: c.code,
      name: c.name,
      demand: c.demand,
      eligibleDepots: c.eligibleDepots,
      reason: `Insufficient remaining vehicle capacity or route distance limit across eligible depots to pack demand (${c.demand}).`,
    });
  }

  setStage(
    'algorithm',
    'done',
    `Completed ${input.algorithm} — distance ${totalDistance(ctx, sol).toFixed(2)} ${ctx.unit}`,
    Date.now() - s4Start,
  );
  emit({
    type: 'stage',
    stage: 'algorithm',
    stageStatus: 'done',
    percent: 80,
    message: `Algorithm finished. Building route manifests…`,
    customersAssigned: assignedCustomerCount(sol),
    customersUnassigned: allUnassigned.length,
    vehiclesAllocated: sol.length,
    routesGenerated: sol.length,
    bestDistance: Number(totalDistance(ctx, sol).toFixed(3)),
  });

  // Stage 5: Route Generation
  const s5Start = Date.now();
  const routes: OptimizedRoute[] = sol.map((rt, idx) => {
    const dep = ctx.depots[rt.depotIdx];
    const slot = ctx.slots[rt.slotIdx];
    const dm = ctx.distMat;
    const tm = ctx.durMat;
    const D = ctx.D;

    let cumLoad = 0;
    let totalDist = 0;
    let travelDur = 0;
    let totalServiceDur = 0;
    let prevNode = rt.depotIdx;
    const depotStartMin = parseTimeMinutes(dep.operatingHoursStart) ?? 8 * 60; // 08:00 default clock reference
    let clockMin = depotStartMin;
    let eligibleViolations = 0;
    let altDistSum = 0;
    let thisDistSum = 0;
    let altCount = 0;

    const stops: RouteStop[] = rt.customers.map((cIdx) => {
      const c = ctx.customers[cIdx];
      const nextNode = D + cIdx;
      const legDist = dm[prevNode][nextNode];
      const legDur = tm[prevNode][nextNode];
      const svcMin = c.serviceDurationMin && c.serviceDurationMin > 0 ? c.serviceDurationMin : 0;
      cumLoad += c.demand;
      totalDist += legDist;
      travelDur += legDur;
      clockMin += legDur;
      totalServiceDur += svcMin;
      prevNode = nextNode;

      if (!isDepotEligible(c, dep)) eligibleViolations++;
      thisDistSum += dm[rt.depotIdx][nextNode];
      let nearestAlt = Infinity;
      for (let ok = 0; ok < ctx.D; ok++) {
        if (ok === rt.depotIdx || !isDepotEligible(c, ctx.depots[ok])) continue;
        if (dm[ok][nextNode] < nearestAlt) nearestAlt = dm[ok][nextNode];
      }
      if (Number.isFinite(nearestAlt)) {
        altDistSum += nearestAlt;
        altCount++;
      }

      const twStart = parseTimeMinutes(c.timeWindowStart);
      const twEnd = parseTimeMinutes(c.timeWindowEnd);
      let twStatus: RouteStop['timeWindowStatus'];
      if (twStart !== null && clockMin < twStart) twStatus = 'early';
      else if (twEnd !== null && clockMin > twEnd) twStatus = 'late';
      else if (twStart !== null || twEnd !== null) twStatus = 'on-time';

      const estArrival = Number(clockMin.toFixed(1));
      clockMin += svcMin;

      return {
        code: c.code,
        name: c.name,
        x: c.x,
        y: c.y,
        lat: c.lat,
        lng: c.lng,
        demand: c.demand,
        cumulativeLoad: Number(cumLoad.toFixed(2)),
        legDistance: Number(legDist.toFixed(3)),
        legDurationMin: Number(legDur.toFixed(2)),
        serviceDurationMin: svcMin || undefined,
        timeWindowStart: c.timeWindowStart,
        timeWindowEnd: c.timeWindowEnd,
        estimatedArrivalMin: estArrival,
        timeWindowStatus: twStatus,
      };
    });

    totalDist += dm[prevNode][rt.depotIdx];
    travelDur += tm[prevNode][rt.depotIdx];
    const totalDur = travelDur + totalServiceDur;

    const variableCost = totalDist * slot.costPerUnit;
    const fixedCost = slot.fixedCost;
    const utilizationPct = slot.capacity > 0 ? Math.min(100, (cumLoad / slot.capacity) * 100) : 0;
    const remainingCapacity = Math.max(0, Number((slot.capacity - cumLoad).toFixed(2)));
    const routeFeasible =
      cumLoad <= slot.capacity + 1e-6 &&
      eligibleViolations === 0 &&
      (!Number.isFinite(slot.maxDistance) || totalDist <= slot.maxDistance + 1e-6);

    const avgThis = stops.length > 0 ? thisDistSum / stops.length : 0;
    const avgAlt = altCount > 0 ? altDistSum / altCount : null;
    const restrictedStops = rt.customers.filter((ci) => ctx.customers[ci].eligibleDepots.length > 0).length;
    const lateStops = stops.filter((s) => s.timeWindowStatus === 'late').length;

    const reasonParts: string[] = [];
    if (avgAlt !== null && avgThis <= avgAlt + 1e-3) {
      reasonParts.push(
        `Closest eligible depot (${dep.code} avg ${avgThis.toFixed(1)} ${ctx.unit} vs ${avgAlt.toFixed(1)} ${ctx.unit} next depot)`,
      );
    } else if (avgAlt !== null) {
      reasonParts.push(
        `Balanced to ${dep.code} for fleet capacity (avg ${avgThis.toFixed(1)} ${ctx.unit} vs ${avgAlt.toFixed(1)} ${ctx.unit} alternate)`,
      );
    } else {
      reasonParts.push(`Only eligible active depot (${dep.code}) for assigned stops`);
    }
    reasonParts.push(
      `${slot.vehicleCode} holds ${cumLoad.toFixed(1)}/${slot.capacity} load (${utilizationPct.toFixed(0)}% utilised, ${remainingCapacity.toFixed(1)} spare)`,
    );
    if (restrictedStops > 0) {
      reasonParts.push(`${restrictedStops} stop(s) had explicit depot restrictions`);
    }
    if (lateStops > 0) {
      reasonParts.push(`${lateStops} stop(s) arrive after stated time window`);
    }

    return {
      routeIndex: idx + 1,
      depotCode: dep.code,
      depotName: dep.name,
      vehicleCode: slot.vehicleCode,
      vehicleName: slot.vehicleName,
      vehicleType: slot.vehicleType,
      vehicleCapacity: slot.capacity,
      customers: rt.customers.map((cIdx) => ctx.customers[cIdx].code),
      stops,
      load: Number(cumLoad.toFixed(2)),
      remainingCapacity,
      utilizationPct: Number(utilizationPct.toFixed(1)),
      distance: Number(totalDist.toFixed(3)),
      durationMin: Number(totalDur.toFixed(2)),
      serviceDurationMin: totalServiceDur > 0 ? Number(totalServiceDur.toFixed(1)) : undefined,
      variableCost: Number(variableCost.toFixed(2)),
      fixedCost: Number(fixedCost.toFixed(2)),
      totalCost: Number((variableCost + fixedCost).toFixed(2)),
      feasible: routeFeasible,
      allocationReason: reasonParts.join('. ') + '.',
      geometrySource: 'straight',
    };
  });

  // Update final depotAssignments from actual generated routes
  const finalDepotAssignments: DepotAssignment[] = ctx.depots.map((dep, k) => {
    const depRoutes = routes.filter((r) => r.depotCode === dep.code);
    const customerCodes = depRoutes.flatMap((r) => r.customers);
    const assignedDemand = depRoutes.reduce((a, r) => a + r.load, 0);
    const availableCapacity = ctx.depotSlots[k].reduce((a, sIdx) => a + ctx.slots[sIdx].capacity, 0);
    return {
      depotCode: dep.code,
      depotName: dep.name,
      customerCodes,
      assignedDemand: Number(assignedDemand.toFixed(2)),
      availableCapacity: Number(availableCapacity.toFixed(2)),
      vehicleCount: ctx.depotSlots[k].length,
    };
  });

  // Record every single vehicle allocation status (never silently discard idle/inactive vehicles)
  const routeByVeh = new Map(routes.map((r) => [r.vehicleCode, r]));
  const vehicleAllocations: VehicleAllocation[] = ctx.slots.map((s) => {
    const rt = routeByVeh.get(s.vehicleCode);
    if (rt) {
      return {
        vehicleCode: s.vehicleCode,
        vehicleName: s.vehicleName,
        depotCode: ctx.depots[s.depotIdx].code,
        capacity: s.capacity,
        assignedRouteIndex: rt.routeIndex,
        assignedLoad: rt.load,
        utilizationPct: rt.utilizationPct,
        status: 'allocated',
      };
    }
    return {
      vehicleCode: s.vehicleCode,
      vehicleName: s.vehicleName,
      depotCode: ctx.depots[s.depotIdx].code,
      capacity: s.capacity,
      assignedRouteIndex: null,
      assignedLoad: 0,
      utilizationPct: 0,
      status: 'idle',
      note: 'Not required for current optimal route set (spare capacity).',
    };
  });
  for (const v of ctx.allVehicles) {
    if (!v.active) {
      vehicleAllocations.push({
        vehicleCode: v.code,
        vehicleName: v.name,
        depotCode: v.depotCode,
        capacity: v.capacity,
        assignedRouteIndex: null,
        assignedLoad: 0,
        utilizationPct: 0,
        status: 'inactive',
        note: 'Marked inactive in fleet configuration.',
      });
    }
  }

  setStage('route-generation', 'done', `${routes.length} route manifest(s) generated`, Date.now() - s5Start);
  emit({
    type: 'stage',
    stage: 'route-generation',
    stageStatus: 'done',
    percent: 88,
    message: `Generated ${routes.length} route manifest(s) covering ${assignedCustomerCount(sol)} customer(s).`,
    customersAssigned: assignedCustomerCount(sol),
    customersUnassigned: allUnassigned.length,
    vehiclesAllocated: routes.length,
    routesGenerated: routes.length,
    bestDistance: Number(routes.reduce((a, r) => a + r.distance, 0).toFixed(3)),
  });

  // Stage 6: Constraint Validation
  const s6Start = Date.now();
  const routeErrors = validateRoutes(
    ctx.allDepots,
    ctx.allCustomers,
    routes,
    ctx.mode,
    ctx.unit,
    input.vehicles,
    input.distanceMatrix,
  );
  const feasible = routeErrors.length === 0 && allUnassigned.length === 0;
  setStage(
    'constraint-validation',
    feasible ? 'done' : 'warning',
    feasible ? 'All constraints satisfied (0 violations)' : `${routeErrors.length} constraint issue(s), ${allUnassigned.length} unassigned`,
    Date.now() - s6Start,
  );
  emit({
    type: 'stage',
    stage: 'constraint-validation',
    stageStatus: feasible ? 'done' : 'warning',
    percent: 95,
    message: feasible
      ? 'Constraint validation passed: zero duplicates, all capacities respected.'
      : `Validation flagged ${routeErrors.length} issue(s) and ${allUnassigned.length} unassigned customer(s).`,
    customersAssigned: assignedCustomerCount(sol),
    customersUnassigned: allUnassigned.length,
    vehiclesAllocated: routes.length,
    routesGenerated: routes.length,
    bestDistance: Number(routes.reduce((a, r) => a + r.distance, 0).toFixed(3)),
  });

  // Stage 7: Final Results
  const totalDist = routes.reduce((a, r) => a + r.distance, 0);
  const totalVarCost = routes.reduce((a, r) => a + r.variableCost, 0);
  const totalFixCost = routes.reduce((a, r) => a + r.fixedCost, 0);
  const totalDur = routes.reduce((a, r) => a + r.durationMin, 0);
  const totalDemand = routes.reduce((a, r) => a + r.load, 0);
  const totalCapDeployed = routes.reduce((a, r) => a + r.vehicleCapacity, 0);
  const utilPct = totalCapDeployed > 0 ? (totalDemand / totalCapDeployed) * 100 : 0;
  const runtimeMs = Math.max(1, Date.now() - startTimeMs);

  log.push(
    `Validator: ${feasible ? 'FEASIBLE (all customers served once, all capacities respected)' : `INFEASIBLE (${routeErrors.length} error(s), ${allUnassigned.length} unassigned)`}`,
  );
  log.push(`Distance source: ${ctx.source.toUpperCase()} (${ctx.unit})`);

  setStage(
    'final-results',
    feasible ? 'done' : 'warning',
    `${routes.length} routes · ${totalDist.toFixed(2)} ${ctx.unit} · ${totalDemand}/${ctx.allCustomers.reduce((a, c) => a + c.demand, 0)} demand served`,
    runtimeMs,
  );

  const result: OptimizationRun = {
    id: `run-${Date.now()}-${Math.floor(Math.random() * 10000)}`,
    workspaceId: '',
    label: input.label?.trim() || `${input.algorithm.toUpperCase()} · Seed ${seed} · ${routes.length} routes`,
    algorithm: input.algorithm,
    seconds,
    runtimeMs,
    seed,
    coordinateMode: ctx.mode,
    distanceSource: ctx.source,
    distanceUnit: ctx.unit,
    totalDistance: Number(totalDist.toFixed(3)),
    totalCost: Number((totalVarCost + totalFixCost).toFixed(2)),
    totalVariableCost: Number(totalVarCost.toFixed(2)),
    totalFixedCost: Number(totalFixCost.toFixed(2)),
    totalDurationMin: Number(totalDur.toFixed(2)),
    totalDemandServed: Number(totalDemand.toFixed(2)),
    totalCapacityDeployed: Number(totalCapDeployed.toFixed(2)),
    routeCount: routes.length,
    vehicleUtilizationPct: Number(Math.min(100, utilPct).toFixed(1)),
    feasible,
    errors: routeErrors,
    unassignedCustomers: allUnassigned,
    depotAssignments: finalDepotAssignments,
    vehicleAllocations,
    stages,
    routes,
    history,
    log,
    createdAt: new Date().toISOString(),
  };

  if (options.emitFinalResult !== false) {
    emit({
      type: 'result',
      stage: 'final-results',
      stageStatus: feasible ? 'done' : 'warning',
      percent: 100,
      message: feasible
        ? `Completed: ${totalDist.toFixed(2)} ${ctx.unit} across ${routes.length} routes.`
        : `Completed with ${allUnassigned.length} unassigned customer(s) and ${routeErrors.length} constraint issue(s).`,
      customersAssigned: assignedCustomerCount(sol),
      customersUnassigned: allUnassigned.length,
      vehiclesAllocated: routes.length,
      routesGenerated: routes.length,
      bestDistance: Number(totalDist.toFixed(3)),
      result,
    });
  }

  return result;
}
