import type {
  AlgorithmComparisonEntry,
  Customer,
  Depot,
  FuelPriceConfig,
  OptimizationRun,
  Vehicle,
  Workspace,
} from '../types/routix.ts';
import { createEmptyFuelPriceConfig } from './costEngine.ts';
import { createEmptyWorkspace } from './demoData.ts';

const STORAGE_KEY = 'routix_state_v3';
const LEGACY_STORAGE_KEY = 'routix_state_v2';

export interface LocalWorkspaceData {
  workspace: Workspace;
  depots: Depot[];
  vehicles: Vehicle[];
  customers: Customer[];
  runs: OptimizationRun[];
  comparison?: AlgorithmComparisonEntry[];
  comparisonDatasetUpdatedAt?: string | null;
}

export interface PersistedState {
  activeWorkspaceId: string;
  workspaces: Record<string, LocalWorkspaceData>;
  fuelConfig: FuelPriceConfig;
}

export function getDefaultState(): PersistedState {
  const emptyWs = createEmptyWorkspace('Primary Workspace', 'geo');
  return {
    activeWorkspaceId: emptyWs.id,
    workspaces: {
      [emptyWs.id]: {
        workspace: emptyWs,
        depots: [],
        vehicles: [],
        customers: [],
        runs: [],
      },
    },
    fuelConfig: createEmptyFuelPriceConfig(),
  };
}

export function loadLocalState(): PersistedState {
  try {
    const raw = localStorage.getItem(STORAGE_KEY) ?? localStorage.getItem(LEGACY_STORAGE_KEY);
    if (!raw) return getDefaultState();
    const parsed = JSON.parse(raw) as Partial<PersistedState>;
    if (!parsed || typeof parsed !== 'object' || !parsed.workspaces || Object.keys(parsed.workspaces).length === 0) {
      return getDefaultState();
    }
    const activeId =
      parsed.activeWorkspaceId && parsed.workspaces[parsed.activeWorkspaceId]
        ? parsed.activeWorkspaceId
        : Object.keys(parsed.workspaces)[0];

    const fuelConfig: FuelPriceConfig =
      parsed.fuelConfig && typeof parsed.fuelConfig === 'object' && parsed.fuelConfig.prices
        ? {
            prices: {
              diesel: typeof parsed.fuelConfig.prices.diesel === 'number' ? parsed.fuelConfig.prices.diesel : null,
              petrol: typeof parsed.fuelConfig.prices.petrol === 'number' ? parsed.fuelConfig.prices.petrol : null,
              cng: typeof parsed.fuelConfig.prices.cng === 'number' ? parsed.fuelConfig.prices.cng : null,
              ev: typeof parsed.fuelConfig.prices.ev === 'number' ? parsed.fuelConfig.prices.ev : null,
            },
            source: parsed.fuelConfig.source ?? 'unconfigured',
            sourceName: parsed.fuelConfig.sourceName ?? 'Not configured',
            location: parsed.fuelConfig.location,
            lastUpdated: parsed.fuelConfig.lastUpdated ?? null,
            note: parsed.fuelConfig.note,
          }
        : createEmptyFuelPriceConfig();

    return {
      activeWorkspaceId: activeId,
      workspaces: parsed.workspaces,
      fuelConfig,
    };
  } catch {
    return getDefaultState();
  }
}

export function saveLocalState(state: PersistedState): void {
  try {
    const trimmed: PersistedState = {
      activeWorkspaceId: state.activeWorkspaceId,
      fuelConfig: state.fuelConfig,
      workspaces: Object.fromEntries(
        Object.entries(state.workspaces).map(([id, data]) => [
          id,
          {
            ...data,
            runs: data.runs.slice(0, 40).map((r) => ({
              ...r,
              routes: r.routes.map((rt) => ({
                ...rt,
                geometry: undefined,
              })),
            })),
            comparison: data.comparison?.map((entry) =>
              entry.run
                ? {
                    ...entry,
                    run: {
                      ...entry.run,
                      routes: entry.run.routes.map((rt) => ({
                        ...rt,
                        geometry: undefined,
                      })),
                    },
                  }
                : entry,
            ),
          },
        ]),
      ),
    };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    // Ignore storage quota errors gracefully
  }
}
