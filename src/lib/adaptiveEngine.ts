import {
  ALL_ALGORITHMS,
  type AdaptiveAttemptSummary,
  type AdaptiveExecutionReport,
  type AlgorithmEvaluation,
  type AlgorithmId,
  type AlgorithmSwitchEvent,
  type DatasetAnalysis,
  type LiveProgressEvent,
  type OptimizationRun,
  type OptimizerInput,
} from '../types/routix.ts';
import { applyCostEngineToRun, countCapacityViolations } from './costEngine.ts';
import { computePairDistance, runOptimizationAsync, validateDatasetPreCheck, type RunOptions } from './optimizer.ts';

export interface HistoricalRunMetric {
  algorithm: AlgorithmId;
  customerCount: number;
  depotCount: number;
  coordinateMode: 'planar' | 'geo';
  feasible: boolean;
  totalDistance: number;
  runtimeMs: number;
}

export interface AdaptiveRunOptions {
  onProgress?: (event: LiveProgressEvent) => void;
  signal?: AbortSignal;
  emitFinalResult?: boolean;
  totalBudgetSec?: number;
  historicalRuns?: HistoricalRunMetric[];
  /** Optional list of currently available algorithms (e.g. hides unavailable Python solvers). */
  availableEngines?: AlgorithmId[];
  /** Optional runner for server-side external Python engines (pyvrp / ortools). */
  externalRunner?: (input: OptimizerInput, opts: RunOptions) => Promise<OptimizationRun>;
  /** Optional runner injection for automated unit testing of switch/fallback logic. */
  runnerOverride?: (input: OptimizerInput, opts: RunOptions) => Promise<OptimizationRun>;
}

function mean(values: number[]): number {
  if (values.length === 0) return 0;
  return values.reduce((a, b) => a + b, 0) / values.length;
}

function stdDev(values: number[], avg: number): number {
  if (values.length <= 1) return 0;
  const variance = values.reduce((acc, v) => acc + (v - avg) * (v - avg), 0) / values.length;
  return Math.sqrt(variance);
}

/**
 * Computes measurable structural, geometric, demand, and constraint metrics for an MD-CVRP dataset.
 */
export function analyzeDataset(input: OptimizerInput): DatasetAnalysis {
  const activeDepots = input.depots.filter((d) => d.active);
  const depotCodes = new Set(activeDepots.map((d) => d.code));
  const customVehicles = (input.vehicles ?? []).filter((v) => v.active && depotCodes.has(v.depotCode));

  let activeVehicleCount = 0;
  let totalCapacity = 0;
  let maxDistanceConstraintCount = 0;

  for (const dep of activeDepots) {
    const depVehs = customVehicles.filter((v) => v.depotCode === dep.code);
    if (depVehs.length > 0) {
      activeVehicleCount += depVehs.length;
      for (const v of depVehs) {
        totalCapacity += Math.max(0, v.capacity);
        if (v.maxDistance != null && v.maxDistance > 0) {
          maxDistanceConstraintCount += 1;
        }
      }
    } else {
      const slots = Math.max(0, Math.floor(dep.vehicles));
      activeVehicleCount += slots;
      totalCapacity += slots * Math.max(0, dep.capacity);
    }
  }

  const demands = input.customers.map((c) => Math.max(0, c.demand));
  const totalDemand = demands.reduce((a, b) => a + b, 0);
  const demandMean = mean(demands);
  const demandStdDev = stdDev(demands, demandMean);
  const demandMax = demands.length > 0 ? Math.max(...demands) : 0;
  const demandToCapacityRatio = totalCapacity > 0 ? totalDemand / totalCapacity : totalDemand > 0 ? Infinity : 0;

  const restrictedCustomerCount = input.customers.filter(
    (c) => Array.isArray(c.eligibleDepots) && c.eligibleDepots.length > 0,
  ).length;

  // Depot-to-customer distances (use precomputed matrix when provided, otherwise exact pair distance)
  const depotToCustDists: number[] = [];
  const D = activeDepots.length;
  for (let ci = 0; ci < input.customers.length; ci++) {
    const c = input.customers[ci];
    let best = Infinity;
    for (let di = 0; di < D; di++) {
      const d = activeDepots[di];
      const dist =
        input.distanceMatrix && input.distanceMatrix[di]?.[D + ci] != null
          ? input.distanceMatrix[di][D + ci]
          : computePairDistance(d, c, input.coordinateMode, input.distanceUnit);
      if (Number.isFinite(dist) && dist < best) best = dist;
    }
    if (Number.isFinite(best)) depotToCustDists.push(best);
  }
  const avgDepotToCustomerDist = mean(depotToCustDists);
  const maxDepotToCustomerDist = depotToCustDists.length > 0 ? Math.max(...depotToCustDists) : 0;

  // Geographic / planar bounding span
  const allPoints = [...activeDepots, ...input.customers];
  let geoBoundingSpan = 0;
  if (allPoints.length >= 2) {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const p of allPoints) {
      const px = input.coordinateMode === 'geo' && Number.isFinite(p.lng) ? (p.lng as number) : p.x;
      const py = input.coordinateMode === 'geo' && Number.isFinite(p.lat) ? (p.lat as number) : p.y;
      if (px < minX) minX = px;
      if (px > maxX) maxX = px;
      if (py < minY) minY = py;
      if (py > maxY) maxY = py;
    }
    const cornerA =
      input.coordinateMode === 'geo' ? { x: minX, y: minY, lat: minY, lng: minX } : { x: minX, y: minY };
    const cornerB =
      input.coordinateMode === 'geo' ? { x: maxX, y: maxY, lat: maxY, lng: maxX } : { x: maxX, y: maxY };
    geoBoundingSpan = computePairDistance(cornerA, cornerB, input.coordinateMode, input.distanceUnit);
  }

  // Spatial clustering index using nearest-neighbor distance vs expected uniform spacing
  let clusteringIndex = 0.5;
  if (input.customers.length >= 3 && geoBoundingSpan > 0) {
    const nnDists: number[] = [];
    for (let i = 0; i < input.customers.length; i++) {
      let minD = Infinity;
      for (let j = 0; j < input.customers.length; j++) {
        if (i === j) continue;
        const d = computePairDistance(input.customers[i], input.customers[j], input.coordinateMode, input.distanceUnit);
        if (d < minD) minD = d;
      }
      if (Number.isFinite(minD)) nnDists.push(minD);
    }
    const avgNN = mean(nnDists);
    // For a bounding box diagonal span, uniform expected NN spacing is ~0.5 * span / sqrt(2N)
    const expectedUniform = (0.5 * geoBoundingSpan) / Math.sqrt(Math.max(1, 2 * input.customers.length));
    if (expectedUniform > 0) {
      const ratio = avgNN / expectedUniform;
      clusteringIndex = Math.max(0, Math.min(1, 1 - ratio * 0.65));
    }
  }

  const cCount = input.customers.length;
  const sizeTier: DatasetAnalysis['sizeTier'] =
    cCount <= 12 ? 'tiny' : cCount <= 35 ? 'small' : cCount <= 90 ? 'medium' : 'large';

  const constraintTightness: DatasetAnalysis['constraintTightness'] =
    demandToCapacityRatio > 1
      ? 'over-capacity'
      : demandToCapacityRatio >= 0.85
        ? 'tight'
        : demandToCapacityRatio >= 0.6
          ? 'moderate'
          : 'low';

  const complexityScore = Math.round(
    Math.min(
      100,
      Math.min(40, cCount * 0.55) +
        Math.min(20, Math.max(0, activeDepots.length - 1) * 5) +
        Math.min(20, demandToCapacityRatio * 18) +
        (restrictedCustomerCount > 0 ? Math.min(10, (restrictedCustomerCount / Math.max(1, cCount)) * 12) : 0) +
        (maxDistanceConstraintCount > 0 ? 10 : 0),
    ),
  );

  const summaryLines = [
    `${activeDepots.length} active depot(s), ${cCount} customer(s), ${activeVehicleCount} active vehicle slot(s)`,
    `Total demand ${totalDemand.toFixed(1)} vs capacity ${totalCapacity.toFixed(1)} (${Number.isFinite(demandToCapacityRatio) ? `${(demandToCapacityRatio * 100).toFixed(1)}%` : '∞'})`,
    `Spatial span ${geoBoundingSpan.toFixed(2)} ${input.distanceUnit} · clustering index ${(clusteringIndex * 100).toFixed(0)}%`,
    `Complexity ${complexityScore}/100 (${sizeTier}) · tightness: ${constraintTightness}`,
  ];

  return {
    depotCount: input.depots.length,
    activeDepotCount: activeDepots.length,
    customerCount: cCount,
    activeVehicleCount,
    totalDemand: Number(totalDemand.toFixed(2)),
    totalCapacity: Number(totalCapacity.toFixed(2)),
    demandToCapacityRatio: Number.isFinite(demandToCapacityRatio) ? Number(demandToCapacityRatio.toFixed(4)) : 999,
    demandMean: Number(demandMean.toFixed(2)),
    demandStdDev: Number(demandStdDev.toFixed(2)),
    demandMax: Number(demandMax.toFixed(2)),
    avgDepotToCustomerDist: Number(avgDepotToCustomerDist.toFixed(3)),
    maxDepotToCustomerDist: Number(maxDepotToCustomerDist.toFixed(3)),
    geoBoundingSpan: Number(geoBoundingSpan.toFixed(3)),
    clusteringIndex: Number(clusteringIndex.toFixed(3)),
    restrictedCustomerCount,
    maxDistanceConstraintCount,
    sizeTier,
    complexityScore,
    constraintTightness,
    summaryLines,
  };
}

/**
 * Evaluates all available algorithms (including official PyVRP & OR-Tools when installed)
 * against dataset characteristics, constraints, time budget, and measured historical runs.
 */
export function evaluateAlgorithms(
  analysis: DatasetAnalysis,
  input: OptimizerInput,
  historicalRuns?: HistoricalRunMetric[],
  availableEngines?: AlgorithmId[],
): AlgorithmEvaluation[] {
  const budgetSec = Math.max(1, input.seconds || 3);
  const multiDepot = analysis.activeDepotCount > 1;
  const restrictedFrac = analysis.customerCount > 0 ? analysis.restrictedCustomerCount / analysis.customerCount : 0;
  const demandCV = analysis.demandMean > 0 ? analysis.demandStdDev / analysis.demandMean : 0;
  const tight = analysis.constraintTightness === 'tight' || analysis.constraintTightness === 'over-capacity';
  const hasMaxDist = analysis.maxDistanceConstraintCount > 0;

  // Match equivalent historical runs (same coordinate mode and similar size)
  const histByAlg = new Map<AlgorithmId, HistoricalRunMetric[]>();
  for (const h of historicalRuns ?? []) {
    const similarSize =
      h.coordinateMode === input.coordinateMode &&
      Math.abs(h.customerCount - analysis.customerCount) <= Math.max(5, analysis.customerCount * 0.35) &&
      Math.abs(h.depotCount - analysis.activeDepotCount) <= 1;
    if (!similarSize) continue;
    const list = histByAlg.get(h.algorithm) ?? [];
    list.push(h);
    histByAlg.set(h.algorithm, list);
  }

  let bestHistoricalAvg = Infinity;
  for (const list of histByAlg.values()) {
    const feas = list.filter((x) => x.feasible && x.totalDistance > 0);
    if (feas.length > 0) {
      const avg = mean(feas.map((x) => x.totalDistance));
      if (avg < bestHistoricalAvg) bestHistoricalAvg = avg;
    }
  }

  const availableSet = availableEngines ? new Set<AlgorithmId>(availableEngines) : null;
  const evaluations: AlgorithmEvaluation[] = ALL_ALGORITHMS.map((meta) => {
    const reasons: string[] = [];
    let score = 50;
    let expectedTimeSec = meta.supportsTimeBudget ? Math.min(budgetSec, Math.max(1, budgetSec * 0.75)) : 0.4;
    const isExternalPy = meta.id === 'pyvrp' || meta.id === 'ortools';
    const engineInstalled = availableSet ? availableSet.has(meta.id) : !isExternalPy;
    const compatible = analysis.activeDepotCount > 0 && analysis.customerCount > 0 && engineInstalled;
    if (!engineInstalled) {
      reasons.push(isExternalPy ? `${meta.shortName} Python package is not available in this runtime.` : 'Unavailable in current runtime.');
    }

    switch (meta.id) {
      case 'hybrid': {
        score = 70;
        if (analysis.complexityScore >= 40) {
          score += 14;
          reasons.push(`Strong global search for complexity ${analysis.complexityScore}/100`);
        }
        if (multiDepot) {
          score += 10;
          reasons.push(`Handles ${analysis.activeDepotCount} depots with crossover + adaptive repair`);
        }
        if (tight) {
          score += 8;
          reasons.push('Resilient under tight capacity utilization');
        }
        if (budgetSec >= 2) {
          score += 5;
          reasons.push(`Sufficient time budget (${budgetSec}s) for population evolution`);
        } else {
          score -= 8;
          reasons.push('Limited budget favors faster graph matching or VNS');
        }
        if (analysis.sizeTier === 'tiny') {
          score -= 6;
          reasons.push('Small dataset may converge faster with VNS or Graph Matching');
        }
        break;
      }
      case 'graph-matching': {
        score = 60;
        expectedTimeSec = 0.25;
        if (multiDepot) {
          score += 10;
          reasons.push('Weighted bipartite matching balances multi-depot customer assignment');
        }
        if (restrictedFrac > 0) {
          score += 8;
          reasons.push('Regret-based bipartite matching prioritizes depot-restricted stops');
        }
        if (demandCV > 0.45) {
          score += 6;
          reasons.push('Best-fit vehicle slot matching handles heterogeneous loads');
        }
        if (analysis.sizeTier === 'tiny' || analysis.sizeTier === 'small') {
          score += 6;
          reasons.push('Near-instant deterministic endpoint pairing + 2-opt');
        }
        if (budgetSec <= 1.5) {
          score += 8;
          reasons.push('Very fast deterministic execution under tight runtime budget');
        }
        break;
      }
      case 'vns': {
        score = 58;
        if (analysis.sizeTier === 'tiny' || analysis.sizeTier === 'small') {
          score += 16;
          reasons.push(`Fast neighborhood intensification suits ${analysis.sizeTier} instances`);
        }
        if (multiDepot) {
          score += 8;
          reasons.push('Cross-depot relocate & 2-opt* reduce inter-depot crossings');
        }
        if (analysis.clusteringIndex < 0.4) {
          score += 5;
          reasons.push('Multi-neighborhood shaking handles dispersed coordinates');
        }
        if (analysis.sizeTier === 'large') {
          score -= 10;
          reasons.push('Full neighborhood sweeps slow down on large instances');
        }
        break;
      }
      case 'tabu': {
        score = 56;
        if (analysis.sizeTier === 'small' || analysis.sizeTier === 'medium') {
          score += 14;
          reasons.push('Memory-guided search avoids cycling on mid-sized fleets');
        }
        if (tight) {
          score += 8;
          reasons.push('Aspiration criteria help escape tight capacity plateaus');
        }
        if (multiDepot) {
          score += 5;
          reasons.push('Relocation tenure helps balance load across depots');
        }
        if (hasMaxDist) {
          score += 4;
          reasons.push('Iterative relocation respects route distance caps');
        }
        if (budgetSec <= 1.5) {
          score -= 6;
          reasons.push('Needs modest runtime for effective tabu diversification');
        }
        break;
      }
      case 'pyvrp': {
        score = 72;
        expectedTimeSec = Math.min(budgetSec, Math.max(1, budgetSec * 0.85));
        if (engineInstalled) {
          if (analysis.sizeTier === 'medium' || analysis.sizeTier === 'large') {
            score += 14;
            reasons.push(`Official PyVRP HGS excels on ${analysis.sizeTier} routing problems`);
          }
          if (multiDepot) {
            score += 10;
            reasons.push(`Supports ${analysis.activeDepotCount} depots with per-depot routing profiles`);
          }
          if (hasMaxDist) {
            score += 7;
            reasons.push('Enforces vehicle-level maxDistance constraints natively');
          }
          if (budgetSec >= 2) {
            score += 4;
            reasons.push(`Strong anytime convergence within ${budgetSec}s runtime`);
          }
        }
        break;
      }
      case 'ortools': {
        score = 70;
        expectedTimeSec = Math.min(budgetSec, Math.max(1, budgetSec * 0.85));
        if (engineInstalled) {
          if (restrictedFrac > 0 || hasMaxDist) {
            score += 14;
            reasons.push('Exact constraint modeling for depot eligibility & max-distance bounds');
          }
          if (tight) {
            score += 10;
            reasons.push('Guided Local Search handles tight capacity & disjunction penalties cleanly');
          }
          if (input.distanceSource === 'osrm') {
            score += 6;
            reasons.push('Consumes exact OSRM road-distance matrix natively');
          }
          if (analysis.sizeTier === 'large') {
            score -= 6;
            reasons.push('May require higher time budget than PyVRP on very large fleets');
          }
        }
        break;
      }
    }

    // Fold in genuine measured historical performance when equivalent runs exist
    const hist = histByAlg.get(meta.id);
    let historicalAvgDist: number | undefined;
    let historicalFeasibleRate: number | undefined;
    if (hist && hist.length > 0) {
      historicalFeasibleRate = hist.filter((h) => h.feasible).length / hist.length;
      const feas = hist.filter((h) => h.feasible && h.totalDistance > 0);
      if (feas.length > 0) {
        historicalAvgDist = Number(mean(feas.map((h) => h.totalDistance)).toFixed(3));
        if (Number.isFinite(bestHistoricalAvg) && bestHistoricalAvg > 0) {
          const gap = (historicalAvgDist - bestHistoricalAvg) / bestHistoricalAvg;
          if (gap <= 0.01) {
            score += 8;
            reasons.push(`Best measured historical avg (${historicalAvgDist.toFixed(1)})`);
          } else if (gap > 0.1) {
            score -= 6;
            reasons.push(`Historical avg trailed best by ${(gap * 100).toFixed(1)}%`);
          }
        }
      }
      if (historicalFeasibleRate < 0.5) {
        score -= 12;
        reasons.push(`Low historical feasibility (${Math.round(historicalFeasibleRate * 100)}%)`);
      }
    }

    return {
      algorithm: meta.id,
      name: meta.name,
      shortName: meta.shortName,
      score: Math.max(5, Math.min(99, Math.round(score))),
      compatible,
      reasons: reasons.slice(0, 4),
      expectedTimeSec: Number(expectedTimeSec.toFixed(2)),
      historicalAvgDist,
      historicalFeasibleRate: historicalFeasibleRate != null ? Number(historicalFeasibleRate.toFixed(2)) : undefined,
    };
  });

  evaluations.sort((a, b) => {
    if (a.compatible !== b.compatible) return a.compatible ? -1 : 1;
    return b.score - a.score;
  });
  return evaluations;
}

function isBetterRun(candidate: OptimizationRun, incumbent: OptimizationRun | null): boolean {
  if (!incumbent) return true;
  if (candidate.feasible && !incumbent.feasible) return true;
  if (!candidate.feasible && incumbent.feasible) return false;

  const candUnassigned = candidate.unassignedCustomers.length;
  const incUnassigned = incumbent.unassignedCustomers.length;
  if (candUnassigned !== incUnassigned) return candUnassigned < incUnassigned;

  const candCap = candidate.capacityViolations ?? countCapacityViolations(candidate.errors);
  const incCap = incumbent.capacityViolations ?? countCapacityViolations(incumbent.errors);
  if (candCap !== incCap) return candCap < incCap;

  return candidate.totalDistance < incumbent.totalDistance;
}

function hasUnexpectedUnassigned(run: OptimizationRun, analysis: DatasetAnalysis): boolean {
  if (run.unassignedCustomers.length === 0) return false;
  // If total fleet capacity is sufficient to serve demand, check whether any unassigned customer wasn't inherently invalid
  if (analysis.demandToCapacityRatio <= 1) {
    const hardInvalid = run.unassignedCustomers.every((u) =>
      /invalid coordinates|missing|no eligible active depot|exceeds maximum single-vehicle capacity|no active vehicles/i.test(
        u.reason,
      ),
    );
    return !hardInvalid;
  }
  return false;
}

/**
 * Executes the 13-step adaptive optimization pipeline:
 * validate -> analyze -> score all 6 -> auto-select -> run -> validate -> switch/fallback if justified
 * -> preserve best feasible -> apply INR cost engine -> return winning OptimizationRun + report.
 */
export async function runAdaptiveOptimizationAsync(
  input: OptimizerInput,
  options: AdaptiveRunOptions = {},
): Promise<OptimizationRun> {
  const overallStart = Date.now();
  const totalBudgetMs = Math.max(3000, (options.totalBudgetSec ?? Math.max(6, (input.seconds || 3) * 2.5)) * 1000);
  const execRunner = (runInput: OptimizerInput, runOpts: RunOptions): Promise<OptimizationRun> => {
    if (options.runnerOverride) return options.runnerOverride(runInput, runOpts);
    if ((runInput.algorithm === 'pyvrp' || runInput.algorithm === 'ortools') && options.externalRunner) {
      return options.externalRunner(runInput, runOpts);
    }
    return runOptimizationAsync(runInput, runOpts);
  };

  const emit = (evt: Omit<LiveProgressEvent, 'elapsedMs'>) => {
    options.onProgress?.({ ...evt, elapsedMs: Date.now() - overallStart });
  };

  // Step 1-2: Validate dataset
  const pre = validateDatasetPreCheck(input);
  if (!pre.valid) {
    const errMsg = pre.errors.join(' ');
    emit({
      type: 'error',
      stage: 'validation',
      stageStatus: 'error',
      percent: 100,
      message: errMsg,
      customersAssigned: 0,
      customersTotal: input.customers?.length ?? 0,
      customersUnassigned: input.customers?.length ?? 0,
      vehiclesAllocated: 0,
      vehiclesTotal: input.vehicles?.length ?? 0,
      routesGenerated: 0,
      validationStatus: 'error',
      error: errMsg,
    });
    throw new Error(errMsg);
  }

  // Step 3-4: Analyze problem characteristics
  const analysis = analyzeDataset(input);
  emit({
    type: 'analysis',
    stage: 'validation',
    stageStatus: 'done',
    percent: 8,
    message: `Dataset analyzed: ${analysis.activeDepotCount} depot(s), ${analysis.customerCount} customer(s), complexity ${analysis.complexityScore}/100 (${analysis.constraintTightness}).`,
    customersAssigned: 0,
    customersTotal: analysis.customerCount,
    customersUnassigned: 0,
    vehiclesAllocated: 0,
    vehiclesTotal: analysis.activeVehicleCount,
    routesGenerated: 0,
    analysis,
  });

  // Step 5-6: Score all algorithms & auto-select best compatible
  const evaluations = evaluateAlgorithms(analysis, input, options.historicalRuns, options.availableEngines);
  const compatibleQueue = evaluations.filter((e) => e.compatible).map((e) => e.algorithm);
  if (compatibleQueue.length === 0) {
    throw new Error('No compatible optimization algorithms available for this dataset.');
  }

  const initialAlgorithm = compatibleQueue[0];
  const initialEval = evaluations.find((e) => e.algorithm === initialAlgorithm) ?? evaluations[0];
  emit({
    type: 'evaluation',
    stage: 'algorithm',
    stageStatus: 'running',
    percent: 14,
    message: `Adaptive selection chose ${initialEval.shortName} (score ${initialEval.score}/100).`,
    selectedAlgorithm: initialAlgorithm,
    algorithm: initialAlgorithm,
    customersAssigned: 0,
    customersTotal: analysis.customerCount,
    customersUnassigned: 0,
    vehiclesAllocated: 0,
    vehiclesTotal: analysis.activeVehicleCount,
    routesGenerated: 0,
    analysis,
    evaluations,
  });

  const switchEvents: AlgorithmSwitchEvent[] = [];
  const attempts: AdaptiveAttemptSummary[] = [];
  let bestRun: OptimizationRun | null = null;
  let initialBestAlgorithm: AlgorithmId | null = null;
  let lastError: string | null = null;
  const maxAttempts = Math.min(compatibleQueue.length, 4);

  for (let i = 0; i < maxAttempts; i++) {
    if (options.signal?.aborted) {
      if (bestRun) break;
      throw new Error('Optimization cancelled by user.');
    }

    const elapsed = Date.now() - overallStart;
    const remainingMs = totalBudgetMs - elapsed;
    if (i > 0 && remainingMs < 700 && bestRun) {
      break;
    }

    const alg = compatibleQueue[i];
    const algMeta = ALL_ALGORITHMS.find((a) => a.id === alg);
    const algBudgetSec = algMeta?.supportsTimeBudget
      ? Math.max(1, Math.min(input.seconds || 3, Math.floor(remainingMs / 1000) || 1))
      : 1;

    const basePct = 14 + Math.round((i / maxAttempts) * 72);
    const spanPct = Math.round(72 / maxAttempts);

    try {
      const rawRun = await execRunner(
        {
          ...input,
          algorithm: alg,
          seconds: algBudgetSec,
          label: input.label?.trim() || `Adaptive · ${algMeta?.shortName ?? alg}`,
        },
        {
          signal: options.signal,
          emitFinalResult: false,
          onProgress: (subEvt) => {
            if (subEvt.type === 'result' || subEvt.type === 'error') return;
            emit({
              ...subEvt,
              algorithm: alg,
              selectedAlgorithm: alg,
              percent: Math.min(94, basePct + Math.round((subEvt.percent / 100) * spanPct)),
            });
          },
        },
      );

      const costedRun = applyCostEngineToRun(
        { ...rawRun, datasetAnalysis: analysis },
        input.vehicles,
        input.fuelPrices,
        input.costPerUnit,
        input.fixedVehicleCost,
      );

      const capViol = costedRun.capacityViolations ?? countCapacityViolations(costedRun.errors);
      attempts.push({
        algorithm: alg,
        runtimeMs: costedRun.runtimeMs,
        totalDistance: costedRun.totalDistance,
        totalEstimatedCost: costedRun.costSummary?.totalEstimatedCost ?? costedRun.totalCost,
        routeCount: costedRun.routeCount,
        feasible: costedRun.feasible,
        unassignedCount: costedRun.unassignedCustomers.length,
        capacityViolations: capViol,
      });

      if (isBetterRun(costedRun, bestRun)) {
        if (!bestRun) initialBestAlgorithm = alg;
        bestRun = costedRun;
      }

      // Decide whether to stop or switch
      let switchReason: string | null = null;
      if (!costedRun.feasible) {
        if (capViol > 0) {
          switchReason = `${algMeta?.shortName ?? alg} produced ${capViol} capacity violation(s).`;
        } else if (hasUnexpectedUnassigned(costedRun, analysis)) {
          switchReason = `${algMeta?.shortName ?? alg} left ${costedRun.unassignedCustomers.length} customer(s) unassigned despite available capacity.`;
        } else if (i === 0 && i + 1 < maxAttempts) {
          switchReason = `${algMeta?.shortName ?? alg} returned an infeasible result; trying fallback algorithm.`;
        }
      } else if (i === 0 && i + 1 < maxAttempts && (Date.now() - overallStart) < totalBudgetMs * 0.55) {
        // One high-value cross-check when budget allows on small/tight/multi-depot sets
        const secondEval = evaluations.find((e) => e.algorithm === compatibleQueue[i + 1]);
        if (secondEval && secondEval.score >= initialEval.score - 15 && analysis.complexityScore >= 20) {
          switchReason = `Cross-checking ${secondEval.shortName} (score ${secondEval.score}/100) within budget to verify best feasible route.`;
        }
      }

      if (switchReason && i + 1 < maxAttempts) {
        const nextAlg = compatibleQueue[i + 1];
        const sw: AlgorithmSwitchEvent = {
          step: switchEvents.length + 1,
          fromAlgorithm: alg,
          toAlgorithm: nextAlg,
          reason: switchReason,
          elapsedMs: Date.now() - overallStart,
          feasible: costedRun.feasible,
          bestDistanceSoFar: bestRun ? bestRun.totalDistance : null,
          unassignedCount: costedRun.unassignedCustomers.length,
        };
        switchEvents.push(sw);
        emit({
          type: 'switch',
          stage: 'algorithm',
          stageStatus: 'running',
          percent: Math.min(92, basePct + spanPct),
          message: `Switching ${algMeta?.shortName ?? alg} → ${ALL_ALGORITHMS.find((a) => a.id === nextAlg)?.shortName ?? nextAlg}: ${switchReason}`,
          algorithm: nextAlg,
          selectedAlgorithm: nextAlg,
          customersAssigned: costedRun.routes.reduce((a, r) => a + r.customers.length, 0),
          customersTotal: analysis.customerCount,
          customersUnassigned: costedRun.unassignedCustomers.length,
          vehiclesAllocated: costedRun.routeCount,
          vehiclesTotal: analysis.activeVehicleCount,
          routesGenerated: costedRun.routeCount,
          bestDistance: bestRun?.totalDistance ?? null,
          validationStatus: costedRun.feasible ? 'feasible' : 'infeasible',
          switchEvent: sw,
        });
      } else {
        break;
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : `${alg} execution failed.`;
      lastError = msg;
      attempts.push({
        algorithm: alg,
        runtimeMs: 0,
        totalDistance: 0,
        totalEstimatedCost: 0,
        routeCount: 0,
        feasible: false,
        unassignedCount: analysis.customerCount,
        capacityViolations: 0,
        error: msg,
      });

      if (options.signal?.aborted && !bestRun) {
        throw err;
      }

      if (i + 1 < maxAttempts) {
        const nextAlg = compatibleQueue[i + 1];
        const sw: AlgorithmSwitchEvent = {
          step: switchEvents.length + 1,
          fromAlgorithm: alg,
          toAlgorithm: nextAlg,
          reason: `${algMeta?.shortName ?? alg} failed (${msg}).`,
          elapsedMs: Date.now() - overallStart,
          feasible: bestRun?.feasible ?? false,
          bestDistanceSoFar: bestRun?.totalDistance ?? null,
          unassignedCount: bestRun?.unassignedCustomers.length ?? analysis.customerCount,
        };
        switchEvents.push(sw);
        emit({
          type: 'switch',
          stage: 'algorithm',
          stageStatus: 'warning',
          percent: Math.min(92, basePct + spanPct),
          message: `Switching ${algMeta?.shortName ?? alg} → ${ALL_ALGORITHMS.find((a) => a.id === nextAlg)?.shortName ?? nextAlg} after error: ${msg}`,
          algorithm: nextAlg,
          selectedAlgorithm: nextAlg,
          customersAssigned: bestRun ? bestRun.routes.reduce((a, r) => a + r.customers.length, 0) : 0,
          customersTotal: analysis.customerCount,
          customersUnassigned: bestRun?.unassignedCustomers.length ?? analysis.customerCount,
          vehiclesAllocated: bestRun?.routeCount ?? 0,
          vehiclesTotal: analysis.activeVehicleCount,
          routesGenerated: bestRun?.routeCount ?? 0,
          bestDistance: bestRun?.totalDistance ?? null,
          validationStatus: bestRun?.feasible ? 'feasible' : 'error',
          switchEvent: sw,
        });
      }
    }
  }

  if (!bestRun) {
    throw new Error(lastError || 'All attempted optimization algorithms failed to produce a valid solution.');
  }

  const adaptiveReport: AdaptiveExecutionReport = {
    enabled: true,
    analysis,
    evaluations,
    initialAlgorithm,
    finalAlgorithm: bestRun.algorithm,
    reasonSelected: initialEval.reasons.join(' · ') || `Highest suitability score (${initialEval.score}/100)`,
    switchEvents,
    attempts,
    bestKeptAcrossSwitch: initialBestAlgorithm !== null && bestRun.algorithm === initialBestAlgorithm && attempts.length > 1,
  };

  const finalRun: OptimizationRun = {
    ...bestRun,
    datasetAnalysis: analysis,
    adaptiveReport,
    log: [
      `Adaptive selection: evaluated ${evaluations.length} algorithms (${compatibleQueue.length} available); initial pick ${initialAlgorithm} (score ${initialEval.score}/100).`,
      ...(switchEvents.length > 0
        ? switchEvents.map((s) => `Switch #${s.step}: ${s.fromAlgorithm} → ${s.toAlgorithm} (${s.reason})`)
        : ['No algorithm switch required.']),
      `Winner: ${bestRun.algorithm} (${bestRun.feasible ? 'FEASIBLE' : 'INFEASIBLE'}, ${bestRun.totalDistance.toFixed(2)} ${bestRun.distanceUnit})`,
      ...bestRun.log,
    ],
  };

  if (options.emitFinalResult !== false) {
    emit({
      type: 'result',
      stage: 'final-results',
      stageStatus: finalRun.feasible ? 'done' : 'warning',
      percent: 100,
      message: finalRun.feasible
        ? `Adaptive run finished (${finalRun.algorithm.toUpperCase()}): ${finalRun.totalDistance.toFixed(2)} ${finalRun.distanceUnit} across ${finalRun.routeCount} routes.`
        : `Adaptive run finished with issues (${finalRun.unassignedCustomers.length} unassigned, ${finalRun.errors.length} constraint issue(s)).`,
      algorithm: finalRun.algorithm,
      selectedAlgorithm: finalRun.algorithm,
      customersAssigned: finalRun.routes.reduce((a, r) => a + r.customers.length, 0),
      customersTotal: analysis.customerCount,
      customersUnassigned: finalRun.unassignedCustomers.length,
      vehiclesAllocated: finalRun.routeCount,
      vehiclesTotal: analysis.activeVehicleCount,
      routesGenerated: finalRun.routeCount,
      bestDistance: finalRun.totalDistance,
      validationStatus: finalRun.feasible ? 'feasible' : 'infeasible',
      analysis,
      evaluations,
      result: finalRun,
    });
  }

  return finalRun;
}
