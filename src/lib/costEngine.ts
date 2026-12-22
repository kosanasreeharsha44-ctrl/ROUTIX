import type {
  CostSummary,
  DistanceUnit,
  FuelPriceConfig,
  FuelType,
  OptimizationRun,
  OptimizedRoute,
  RouteCostBreakdown,
  Vehicle,
} from '../types/routix.ts';

export const FUEL_TYPES: Array<{ id: FuelType; label: string; unit: 'L' | 'kg' | 'kWh'; mileageLabel: string }> = [
  { id: 'diesel', label: 'Diesel', unit: 'L', mileageLabel: 'km/L' },
  { id: 'petrol', label: 'Petrol', unit: 'L', mileageLabel: 'km/L' },
  { id: 'cng', label: 'CNG', unit: 'kg', mileageLabel: 'km/kg' },
  { id: 'ev', label: 'Electric (EV)', unit: 'kWh', mileageLabel: 'km/kWh' },
];

export function getFuelMeta(fuelType?: FuelType | null) {
  return FUEL_TYPES.find((f) => f.id === fuelType) ?? null;
}

const INR_FMT = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});

const INR_COMPACT_FMT = new Intl.NumberFormat('en-IN', {
  style: 'currency',
  currency: 'INR',
  minimumFractionDigits: 0,
  maximumFractionDigits: 0,
});

export function formatINR(value: number | null | undefined, options?: { compact?: boolean }): string {
  if (value == null || !Number.isFinite(value)) return '—';
  return options?.compact ? INR_COMPACT_FMT.format(value) : INR_FMT.format(value);
}

export function createEmptyFuelPriceConfig(): FuelPriceConfig {
  return {
    prices: {
      diesel: null,
      petrol: null,
      cng: null,
      ev: null,
    },
    source: 'unconfigured',
    sourceName: 'Not configured',
    lastUpdated: null,
    note: 'Enter verified ₹/unit fuel rates or configure a live fuel price API endpoint.',
  };
}

export function toDistanceKm(distance: number, unit: DistanceUnit): number {
  if (!Number.isFinite(distance) || distance < 0) return 0;
  if (unit === 'mi') return distance * 1.609344;
  return distance;
}

export function countCapacityViolations(errors: string[] | undefined): number {
  if (!errors || errors.length === 0) return 0;
  return errors.filter((e) => /exceeds capacity|capacity violation|over capacity/i.test(e)).length;
}

export function calculateRouteCostBreakdown(
  route: OptimizedRoute,
  vehicle: Vehicle | undefined,
  fuelConfig: FuelPriceConfig | undefined,
  distanceUnit: DistanceUnit,
  fallbackCostPerUnit = 0,
  fallbackFixedCost = 0,
): RouteCostBreakdown {
  const effectiveDistance =
    route.geometrySource === 'osrm' && typeof route.roadDistance === 'number' && Number.isFinite(route.roadDistance)
      ? route.roadDistance
      : route.distance;
  const distanceKm = toDistanceKm(effectiveDistance, distanceUnit);

  const missingInputs: string[] = [];
  const fuelType = vehicle?.fuelType ?? null;
  const fuelMeta = getFuelMeta(fuelType);
  const mileage =
    vehicle?.mileageKmPerUnit != null && Number.isFinite(vehicle.mileageKmPerUnit) && vehicle.mileageKmPerUnit > 0
      ? vehicle.mileageKmPerUnit
      : null;

  const rawPrice = fuelType && fuelConfig?.prices ? fuelConfig.prices[fuelType] : null;
  const fuelPrice =
    rawPrice != null && Number.isFinite(rawPrice) && rawPrice > 0 ? rawPrice : null;

  let fuelConsumed: number | null = null;
  let fuelCost = 0;

  if (fuelType && mileage && fuelPrice) {
    fuelConsumed = Number((distanceKm / mileage).toFixed(3));
    fuelCost = fuelConsumed * fuelPrice;
  } else {
    if (!fuelType) {
      missingInputs.push('Fuel type');
    } else {
      if (!mileage) missingInputs.push('Mileage');
      if (!fuelPrice) missingInputs.push(`${fuelMeta?.label ?? fuelType} price (₹)`);
    }
  }

  const driverPerRoute =
    vehicle?.driverCostPerRoute != null && Number.isFinite(vehicle.driverCostPerRoute) && vehicle.driverCostPerRoute >= 0
      ? vehicle.driverCostPerRoute
      : 0;
  const driverPerKm =
    vehicle?.driverCostPerKm != null && Number.isFinite(vehicle.driverCostPerKm) && vehicle.driverCostPerKm >= 0
      ? vehicle.driverCostPerKm
      : 0;
  const maintenancePerKm =
    vehicle?.maintenanceCostPerKm != null && Number.isFinite(vehicle.maintenanceCostPerKm) && vehicle.maintenanceCostPerKm >= 0
      ? vehicle.maintenanceCostPerKm
      : 0;
  const otherExpense =
    vehicle?.otherExpensePerRoute != null && Number.isFinite(vehicle.otherExpensePerRoute) && vehicle.otherExpensePerRoute >= 0
      ? vehicle.otherExpensePerRoute
      : 0;

  const driverCost = driverPerRoute + distanceKm * driverPerKm;
  const maintenanceCost = distanceKm * maintenancePerKm;

  const fixedCost =
    vehicle?.fixedCost != null && Number.isFinite(vehicle.fixedCost) && vehicle.fixedCost >= 0
      ? vehicle.fixedCost
      : Math.max(0, fallbackFixedCost);

  // If the user configured a flat variable per-distance rate without vehicle fuel/mileage inputs, honor it honestly.
  const hasExplicitFlatRate =
    fuelConsumed == null &&
    ((vehicle?.costPerUnit != null && vehicle.costPerUnit > 0) || fallbackCostPerUnit > 0);
  const flatRate = hasExplicitFlatRate
    ? vehicle?.costPerUnit && vehicle.costPerUnit > 0
      ? vehicle.costPerUnit
      : fallbackCostPerUnit
    : 0;
  const effectiveOtherExpense = otherExpense + (hasExplicitFlatRate ? effectiveDistance * flatRate : 0);

  const totalEstimatedCost = fuelCost + driverCost + maintenanceCost + effectiveOtherExpense + fixedCost;
  const hasAnyCostInput =
    (fuelConsumed != null && fuelPrice != null) ||
    driverCost > 0 ||
    maintenanceCost > 0 ||
    effectiveOtherExpense > 0 ||
    fixedCost > 0;

  return {
    distanceKm: Number(distanceKm.toFixed(3)),
    fuelType,
    mileageKmPerUnit: mileage,
    fuelUnit: fuelMeta?.unit ?? null,
    fuelConsumed,
    fuelPricePerUnit: fuelPrice,
    fuelCost: Number(fuelCost.toFixed(2)),
    driverCost: Number(driverCost.toFixed(2)),
    maintenanceCost: Number(maintenanceCost.toFixed(2)),
    otherExpense: Number(effectiveOtherExpense.toFixed(2)),
    fixedCost: Number(fixedCost.toFixed(2)),
    totalEstimatedCost: Number(totalEstimatedCost.toFixed(2)),
    costPerKm: distanceKm > 0 && hasAnyCostInput ? Number((totalEstimatedCost / distanceKm).toFixed(2)) : null,
    isConfigured: hasAnyCostInput,
    missingInputs,
  };
}

export function applyCostEngineToRun(
  run: OptimizationRun,
  vehicles: Vehicle[] | undefined,
  fuelConfig: FuelPriceConfig | undefined,
  fallbackCostPerUnit = 0,
  fallbackFixedCost = 0,
): OptimizationRun {
  const safeFuel = fuelConfig ?? createEmptyFuelPriceConfig();
  const vehByCode = new Map((vehicles ?? []).map((v) => [v.code, v]));

  let totalFuelCost = 0;
  let totalDriverCost = 0;
  let totalMaintenanceCost = 0;
  let totalOtherExpense = 0;
  let totalFixedCost = 0;
  let totalDistanceKm = 0;
  let configuredRoutes = 0;
  const fuelByUnit: Partial<Record<'L' | 'kg' | 'kWh', number>> = {};
  const unconfiguredVehicles: string[] = [];

  const updatedRoutes = run.routes.map((rt) => {
    const veh = vehByCode.get(rt.vehicleCode);
    const breakdown = calculateRouteCostBreakdown(
      rt,
      veh,
      safeFuel,
      run.distanceUnit,
      fallbackCostPerUnit,
      fallbackFixedCost,
    );

    totalFuelCost += breakdown.fuelCost;
    totalDriverCost += breakdown.driverCost;
    totalMaintenanceCost += breakdown.maintenanceCost;
    totalOtherExpense += breakdown.otherExpense;
    totalFixedCost += breakdown.fixedCost;
    totalDistanceKm += breakdown.distanceKm;

    if (breakdown.fuelConsumed != null && breakdown.fuelUnit) {
      fuelByUnit[breakdown.fuelUnit] = Number(
        ((fuelByUnit[breakdown.fuelUnit] ?? 0) + breakdown.fuelConsumed).toFixed(3),
      );
    }

    if (breakdown.isConfigured) {
      configuredRoutes += 1;
    } else {
      unconfiguredVehicles.push(rt.vehicleCode);
    }

    const variableCost = breakdown.fuelCost + breakdown.driverCost + breakdown.maintenanceCost + breakdown.otherExpense;
    return {
      ...rt,
      costBreakdown: breakdown,
      variableCost: Number(variableCost.toFixed(2)),
      fixedCost: breakdown.fixedCost,
      totalCost: breakdown.totalEstimatedCost,
    };
  });

  const totalEstimatedCost = totalFuelCost + totalDriverCost + totalMaintenanceCost + totalOtherExpense + totalFixedCost;
  const totalVariableCost = totalFuelCost + totalDriverCost + totalMaintenanceCost + totalOtherExpense;
  const capacityViolations = countCapacityViolations(run.errors);

  const costSummary: CostSummary = {
    currency: 'INR',
    totalFuelCost: Number(totalFuelCost.toFixed(2)),
    totalDriverCost: Number(totalDriverCost.toFixed(2)),
    totalMaintenanceCost: Number(totalMaintenanceCost.toFixed(2)),
    totalOtherExpense: Number(totalOtherExpense.toFixed(2)),
    totalFixedCost: Number(totalFixedCost.toFixed(2)),
    totalEstimatedCost: Number(totalEstimatedCost.toFixed(2)),
    costPerKm: totalDistanceKm > 0 && configuredRoutes > 0 ? Number((totalEstimatedCost / totalDistanceKm).toFixed(2)) : null,
    totalFuelConsumedByUnit: fuelByUnit,
    priceSource: safeFuel.source,
    priceSourceName: safeFuel.sourceName,
    priceLocation: safeFuel.location,
    priceLastUpdated: safeFuel.lastUpdated,
    configuredRoutes,
    totalRoutes: updatedRoutes.length,
    unconfiguredVehicles,
    disclaimer: 'Estimated operational cost — not actual expenditure.',
  };

  return {
    ...run,
    routes: updatedRoutes,
    totalVariableCost: Number(totalVariableCost.toFixed(2)),
    totalFixedCost: Number(totalFixedCost.toFixed(2)),
    totalCost: Number(totalEstimatedCost.toFixed(2)),
    costSummary,
    capacityViolations,
  };
}
