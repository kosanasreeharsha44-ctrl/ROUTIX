import type { Workspace } from '../types/routix.ts';

// Clean empty workspace template — zero fake customers, depots, vehicles, or invented cost defaults.
export function createEmptyWorkspace(
  name = 'Primary Workspace',
  coordinateMode: 'planar' | 'geo' = 'geo',
): Workspace {
  const now = new Date().toISOString();
  return {
    id: `ws-${Date.now()}-${Math.floor(Math.random() * 1000)}`,
    name,
    description: '',
    coordinateMode,
    distanceUnit: coordinateMode === 'geo' ? 'km' : 'units',
    costPerUnit: 0,
    fixedVehicleCost: 0,
    avgSpeedKmh: 40,
    sourceLabel: 'User Workspace',
    createdAt: now,
    updatedAt: now,
  };
}
