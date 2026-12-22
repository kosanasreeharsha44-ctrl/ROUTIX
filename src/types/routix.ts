export type CoordinateMode = 'planar' | 'geo';
export type DistanceUnit = 'units' | 'km' | 'mi';
export type DistanceSource = 'euclidean' | 'haversine' | 'osrm';
export type AlgorithmId =
  | 'ortools'
  | 'pyvrp'
  | 'graph-matching'
  | 'tabu'
  | 'vns'
  | 'hybrid';
export type PriorityLevel = 'standard' | 'high' | 'critical';
export type FuelType = 'diesel' | 'petrol' | 'cng' | 'ev';

export interface FuelPriceConfig {
  prices: Record<FuelType, number | null>;
  source: 'live' | 'manual' | 'unconfigured';
  sourceName: string;
  location?: string;
  lastUpdated: string | null;
  note?: string;
}

export interface FuelPriceApiResponse {
  configured: boolean;
  status: 'live' | 'unavailable';
  source: 'live' | 'unconfigured';
  sourceName: string;
  location?: string;
  prices: Record<FuelType, number | null>;
  lastUpdated: string | null;
  message: string;
}

export interface RouteCostBreakdown {
  distanceKm: number;
  fuelType: FuelType | null;
  mileageKmPerUnit: number | null;
  fuelUnit: 'L' | 'kg' | 'kWh' | null;
  fuelConsumed: number | null;
  fuelPricePerUnit: number | null;
  fuelCost: number;
  driverCost: number;
  maintenanceCost: number;
  otherExpense: number;
  fixedCost: number;
  totalEstimatedCost: number;
  costPerKm: number | null;
  isConfigured: boolean;
  missingInputs: string[];
}

export interface CostSummary {
  currency: 'INR';
  totalFuelCost: number;
  totalDriverCost: number;
  totalMaintenanceCost: number;
  totalOtherExpense: number;
  totalFixedCost: number;
  totalEstimatedCost: number;
  costPerKm: number | null;
  totalFuelConsumedByUnit: Partial<Record<'L' | 'kg' | 'kWh', number>>;
  priceSource: 'live' | 'manual' | 'unconfigured';
  priceSourceName: string;
  priceLocation?: string;
  priceLastUpdated: string | null;
  configuredRoutes: number;
  totalRoutes: number;
  unconfiguredVehicles: string[];
  disclaimer: string;
}

export interface DatasetAnalysis {
  depotCount: number;
  activeDepotCount: number;
  customerCount: number;
  activeVehicleCount: number;
  totalDemand: number;
  totalCapacity: number;
  demandToCapacityRatio: number;
  demandMean: number;
  demandStdDev: number;
  demandMax: number;
  avgDepotToCustomerDist: number;
  maxDepotToCustomerDist: number;
  geoBoundingSpan: number;
  clusteringIndex: number; // 0 = dispersed, 1 = tightly clustered
  restrictedCustomerCount: number;
  maxDistanceConstraintCount: number;
  sizeTier: 'tiny' | 'small' | 'medium' | 'large';
  complexityScore: number; // 0..100
  constraintTightness: 'low' | 'moderate' | 'tight' | 'over-capacity';
  summaryLines: string[];
}

export interface AlgorithmEvaluation {
  algorithm: AlgorithmId;
  name: string;
  shortName: string;
  score: number; // 0..100
  compatible: boolean;
  reasons: string[];
  expectedTimeSec: number;
  historicalAvgDist?: number;
  historicalFeasibleRate?: number;
}

export interface AlgorithmSwitchEvent {
  step: number;
  fromAlgorithm: AlgorithmId;
  toAlgorithm: AlgorithmId;
  reason: string;
  elapsedMs: number;
  feasible: boolean;
  bestDistanceSoFar: number | null;
  unassignedCount: number;
}

export interface AdaptiveAttemptSummary {
  algorithm: AlgorithmId;
  runtimeMs: number;
  totalDistance: number;
  totalEstimatedCost: number;
  routeCount: number;
  feasible: boolean;
  unassignedCount: number;
  capacityViolations: number;
  error?: string;
}

export interface AdaptiveExecutionReport {
  enabled: boolean;
  analysis: DatasetAnalysis;
  evaluations: AlgorithmEvaluation[];
  initialAlgorithm: AlgorithmId;
  finalAlgorithm: AlgorithmId;
  reasonSelected: string;
  switchEvents: AlgorithmSwitchEvent[];
  attempts: AdaptiveAttemptSummary[];
  bestKeptAcrossSwitch: boolean;
}

export interface AlgorithmMeta {
  id: AlgorithmId;
  name: string;
  shortName: string;
  category: string;
  description: string;
  supportsTimeBudget: boolean;
}

export const ALL_ALGORITHMS: AlgorithmMeta[] = [
  {
    id: 'ortools',
    name: 'Google OR-Tools',
    shortName: 'OR-Tools',
    category: 'Official Solver (Py)',
    description: 'Official Google OR-Tools routing solver (Parallel Cheapest Insertion + Guided Local Search) from google/or-tools.',
    supportsTimeBudget: true,
  },
  {
    id: 'pyvrp',
    name: 'PyVRP',
    shortName: 'PyVRP',
    category: 'Official Solver (Py)',
    description: 'Official PyVRP Hybrid Genetic Search (multi-depot, heterogeneous fleet, max distance) from PyVRP/PyVRP.',
    supportsTimeBudget: true,
  },
  {
    id: 'graph-matching',
    name: 'Graph Matching',
    shortName: 'Graph Matching',
    category: 'Graph Optimisation',
    description: 'Weighted bipartite depot-customer assignment with minimum-weight edge-matching tour construction and 2-opt refinement.',
    supportsTimeBudget: false,
  },
  {
    id: 'tabu',
    name: 'Tabu Search',
    shortName: 'Tabu Search',
    category: 'Metaheuristic',
    description: 'Short-term tabu tenure memory on inter/intra-route relocation moves with aspiration criteria and perturbation kicks.',
    supportsTimeBudget: true,
  },
  {
    id: 'vns',
    name: 'Variable Neighbourhood Search (VNS)',
    shortName: 'VNS',
    category: 'Local Search',
    description: 'Systematic shaking across cycling neighbourhoods: 2-opt, Or-opt, cross-depot relocate, swap, and 2-opt*.',
    supportsTimeBudget: true,
  },
  {
    id: 'hybrid',
    name: 'Adaptive Algorithm Selection / Hybrid',
    shortName: 'Adaptive Hybrid',
    category: 'Adaptive / Hybrid',
    description: 'Analyzes dataset constraints, ranks solvers, runs Hybrid Genetic Search + ALNS with adaptive switching, and retains the best feasible plan.',
    supportsTimeBudget: true,
  },
];

export function getAlgorithmShortName(id: string): string {
  const found = ALL_ALGORITHMS.find((a) => a.id === id);
  if (found) return found.shortName;
  if (id === 'alns') return 'ALNS';
  if (id === 'clarke-wright') return 'Clarke-Wright';
  if (id === 'nearest-neighbor') return 'Nearest Neighbor';
  return id;
}

export function getAlgorithmName(id: string): string {
  const found = ALL_ALGORITHMS.find((a) => a.id === id);
  if (found) return found.name;
  return getAlgorithmShortName(id);
}

export type PipelineStageId =
  | 'validation'
  | 'depot-assignment'
  | 'vehicle-allocation'
  | 'algorithm'
  | 'route-generation'
  | 'constraint-validation'
  | 'final-results';

export interface PipelineStageState {
  id: PipelineStageId;
  label: string;
  status: 'pending' | 'running' | 'done' | 'warning' | 'error';
  detail: string;
  elapsedMs?: number;
}

export type ExecutionStatus = 'running' | 'completed' | 'failed' | 'infeasible' | 'timed-out';

export interface LiveProgressEvent {
  type: 'stage' | 'progress' | 'result' | 'error' | 'analysis' | 'evaluation' | 'switch';
  stage?: PipelineStageId;
  stageStatus?: 'running' | 'done' | 'warning' | 'error';
  executionStatus?: ExecutionStatus;
  percent: number;
  message: string;
  algorithm?: AlgorithmId;
  selectedAlgorithm?: AlgorithmId;
  elapsedMs: number;
  customersAssigned: number;
  customersTotal: number;
  customersUnassigned: number;
  vehiclesAllocated: number;
  vehiclesTotal: number;
  routesGenerated: number;
  bestDistance?: number | null;
  iteration?: number;
  validationStatus?: 'pending' | 'feasible' | 'infeasible' | 'error';
  analysis?: DatasetAnalysis;
  evaluations?: AlgorithmEvaluation[];
  switchEvent?: AlgorithmSwitchEvent;
  result?: OptimizationRun;
  error?: string;
}

export interface Workspace {
  id: string;
  name: string;
  description: string;
  coordinateMode: CoordinateMode;
  distanceUnit: DistanceUnit;
  costPerUnit: number;
  fixedVehicleCost: number;
  avgSpeedKmh: number;
  sourceLabel?: string;
  createdAt: string;
  updatedAt: string;
  synced?: boolean;
}

export interface Depot {
  id: string;
  code: string;
  name: string;
  x: number;
  y: number;
  lat?: number;
  lng?: number;
  vehicles: number;
  capacity: number;
  address?: string;
  operatingHoursStart?: string;
  operatingHoursEnd?: string;
  maxDailyOrders?: number;
  active: boolean;
}

export interface Vehicle {
  id: string;
  code: string;
  name: string;
  depotCode: string;
  vehicleType?: string;
  capacity: number;
  costPerUnit: number;
  fixedCost: number;
  maxDistance?: number;
  fuelType?: FuelType;
  mileageKmPerUnit?: number;
  driverCostPerRoute?: number;
  driverCostPerKm?: number;
  maintenanceCostPerKm?: number;
  otherExpensePerRoute?: number;
  gpsLat?: number;
  gpsLng?: number;
  gpsUpdatedAt?: string;
  active: boolean;
}

export interface Customer {
  id: string;
  code: string;
  name: string;
  x: number;
  y: number;
  lat?: number;
  lng?: number;
  demand: number;
  eligibleDepots: string[];
  address?: string;
  timeWindowStart?: string;
  timeWindowEnd?: string;
  serviceDurationMin?: number;
  priority: PriorityLevel;
}

export interface UnassignedCustomer {
  code: string;
  name: string;
  demand: number;
  eligibleDepots: string[];
  reason: string;
}

export interface DepotAssignment {
  depotCode: string;
  depotName: string;
  customerCodes: string[];
  assignedDemand: number;
  availableCapacity: number;
  vehicleCount: number;
}

export interface VehicleAllocation {
  vehicleCode: string;
  vehicleName: string;
  depotCode: string;
  capacity: number;
  assignedRouteIndex: number | null;
  assignedLoad: number;
  utilizationPct: number;
  status: 'allocated' | 'idle' | 'inactive';
  note?: string;
}

export interface ConvergencePoint {
  timeSec: number;
  cost: number;
  phase: string;
}

export interface RouteStop {
  code: string;
  name: string;
  x: number;
  y: number;
  lat?: number;
  lng?: number;
  demand: number;
  cumulativeLoad: number;
  legDistance: number;
  legDurationMin: number;
  serviceDurationMin?: number;
  timeWindowStart?: string;
  timeWindowEnd?: string;
  estimatedArrivalMin?: number;
  timeWindowStatus?: 'on-time' | 'early' | 'late';
}

export interface OptimizedRoute {
  routeIndex: number;
  depotCode: string;
  depotName: string;
  vehicleCode: string;
  vehicleName: string;
  vehicleType?: string;
  vehicleCapacity: number;
  customers: string[];
  stops: RouteStop[];
  load: number;
  remainingCapacity?: number;
  utilizationPct: number;
  distance: number;
  durationMin: number;
  serviceDurationMin?: number;
  variableCost: number;
  fixedCost: number;
  totalCost: number;
  feasible?: boolean;
  allocationReason?: string;
  costBreakdown?: RouteCostBreakdown;
  geometry?: [number, number][];
  geometrySource?: 'osrm' | 'straight';
  geometryError?: string;
  roadDistance?: number;
  roadDurationMin?: number;
}

export interface OptimizationRun {
  id: string;
  workspaceId: string;
  label: string;
  algorithm: AlgorithmId;
  engineVersion?: string;
  seconds: number;
  runtimeMs: number;
  seed: number;
  coordinateMode: CoordinateMode;
  distanceSource: DistanceSource;
  distanceUnit: DistanceUnit;
  totalDistance: number;
  totalCost: number;
  totalVariableCost: number;
  totalFixedCost: number;
  costSummary?: CostSummary;
  totalDurationMin: number;
  totalDemandServed: number;
  totalCapacityDeployed: number;
  routeCount: number;
  vehicleUtilizationPct: number;
  feasible: boolean;
  executionStatus?: ExecutionStatus;
  unsupportedConstraints?: string[];
  capacityViolations?: number;
  errors: string[];
  unassignedCustomers: UnassignedCustomer[];
  depotAssignments: DepotAssignment[];
  vehicleAllocations: VehicleAllocation[];
  stages: PipelineStageState[];
  routes: OptimizedRoute[];
  history: ConvergencePoint[];
  log: string[];
  datasetAnalysis?: DatasetAnalysis;
  adaptiveReport?: AdaptiveExecutionReport;
  createdAt: string;
  synced?: boolean;
}

export interface AlgorithmComparisonEntry {
  algorithm: AlgorithmId;
  name: string;
  shortName: string;
  status: 'pending' | 'running' | 'success' | 'error';
  error?: string;
  run?: OptimizationRun;
}

export interface OptimizerInput {
  depots: Depot[];
  vehicles?: Vehicle[];
  customers: Customer[];
  coordinateMode: CoordinateMode;
  distanceUnit: DistanceUnit;
  costPerUnit: number;
  fixedVehicleCost: number;
  avgSpeedKmh: number;
  algorithm: AlgorithmId;
  seconds: number;
  seed: number;
  fuelPrices?: FuelPriceConfig;
  useOsrmMatrix?: boolean;
  distanceMatrix?: number[][];
  durationMatrixMin?: number[][];
  distanceSource?: DistanceSource;
  label?: string;
}

export interface MapProviderConfig {
  provider: string;
  styleUrl: string;
  lightStyleUrl: string;
  osrmEndpoint: string;
  nominatimEndpoint: string;
  requiresApiKey: boolean;
}

export interface ServerHealth {
  status: string;
  solver: string;
  algorithms: AlgorithmId[];
  pythonAvailable: boolean;
  pythonVersion?: string;
  pythonOrtoolsAvailable: boolean;
  pythonOrtoolsVersion?: string;
  pythonPyvrpAvailable?: boolean;
  pythonPyvrpVersion?: string;
  osrmEndpoint: string;
  fuelPriceConfigured?: boolean;
  mapConfig?: MapProviderConfig;
  version: string;
}

export type NavSection =
  | 'overview'
  | 'inputs'
  | 'optimize'
  | 'compare'
  | 'results'
  | 'history'
  | 'settings';
