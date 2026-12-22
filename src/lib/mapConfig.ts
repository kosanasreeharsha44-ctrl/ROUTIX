import type { Customer, Depot, MapProviderConfig, Vehicle } from '../types/routix.ts';

/**
 * Modular, zero-API-key open-source mapping provider configuration.
 * All URLs can be overridden via environment variables or self-hosted instances.
 */
export const DEFAULT_MAP_CONFIG: MapProviderConfig = {
  provider: 'OpenFreeMap + MapLibre GL + OpenStreetMap',
  styleUrl:
    (import.meta.env?.VITE_MAP_STYLE_URL as string | undefined) ||
    'https://tiles.openfreemap.org/styles/dark',
  lightStyleUrl:
    (import.meta.env?.VITE_MAP_LIGHT_STYLE_URL as string | undefined) ||
    'https://tiles.openfreemap.org/styles/positron',
  osrmEndpoint: 'https://router.project-osrm.org',
  nominatimEndpoint: 'https://nominatim.openstreetmap.org',
  requiresApiKey: false,
};

export const FALLBACK_STYLE_URL = 'https://tiles.openfreemap.org/styles/fiord';

/**
 * Distinct, high-contrast vehicle route palette designed for dark monochrome map tiles.
 * Keeps UI chrome strictly black & white while making overlapping multi-vehicle routes legible.
 */
export const VEHICLE_ROUTE_COLORS = [
  '#FFFFFF', // crisp white
  '#38BDF8', // sky
  '#34D399', // emerald
  '#FBBF24', // amber
  '#A78BFA', // violet
  '#FB7185', // rose
  '#2DD4BF', // teal
  '#F97316', // orange
  '#93C5FD', // light blue
  '#A3E635', // lime
  '#E879F9', // fuchsia
  '#CBD5E1', // silver slate
];

export function getRouteColor(index: number): string {
  return VEHICLE_ROUTE_COLORS[index % VEHICLE_ROUTE_COLORS.length];
}

export interface LatLng {
  lat: number;
  lng: number;
}

export function isValidLatLng(lat: unknown, lng: unknown): boolean {
  return (
    typeof lat === 'number' &&
    typeof lng === 'number' &&
    Number.isFinite(lat) &&
    Number.isFinite(lng) &&
    lat >= -90 &&
    lat <= 90 &&
    lng >= -180 &&
    lng <= 180
  );
}

export function extractNodeLatLng(node: {
  x?: number;
  y?: number;
  lat?: number;
  lng?: number;
}): LatLng | null {
  const lat = typeof node.lat === 'number' ? node.lat : node.y;
  const lng = typeof node.lng === 'number' ? node.lng : node.x;
  if (!isValidLatLng(lat, lng)) return null;
  return { lat: lat as number, lng: lng as number };
}

export function extractVehicleGps(v: Vehicle): LatLng | null {
  if (!isValidLatLng(v.gpsLat, v.gpsLng)) return null;
  return { lat: v.gpsLat as number, lng: v.gpsLng as number };
}

export function partitionValidGeoNodes(depots: Depot[], customers: Customer[]) {
  const validDepots: Array<{ depot: Depot; coords: LatLng }> = [];
  const invalidDepots: Depot[] = [];
  for (const d of depots) {
    const coords = extractNodeLatLng(d);
    if (coords) validDepots.push({ depot: d, coords });
    else invalidDepots.push(d);
  }

  const validCustomers: Array<{ customer: Customer; coords: LatLng }> = [];
  const invalidCustomers: Customer[] = [];
  for (const c of customers) {
    const coords = extractNodeLatLng(c);
    if (coords) validCustomers.push({ customer: c, coords });
    else invalidCustomers.push(c);
  }

  return { validDepots, invalidDepots, validCustomers, invalidCustomers };
}

export function formatCoordPair(lat: number, lng: number): string {
  return `${lat.toFixed(5)}, ${lng.toFixed(5)}`;
}

/**
 * Validates an array of [lat, lng] polyline vertices returned from routing APIs.
 */
export function sanitizeGeometry(points: unknown): [number, number][] | null {
  if (!Array.isArray(points) || points.length < 2) return null;
  const clean: [number, number][] = [];
  for (const pt of points) {
    if (!Array.isArray(pt) || pt.length < 2) continue;
    const lat = Number(pt[0]);
    const lng = Number(pt[1]);
    if (isValidLatLng(lat, lng)) {
      clean.push([lat, lng]);
    }
  }
  return clean.length >= 2 ? clean : null;
}

/**
 * Builds a minimal dark-grid fallback MapLibre style ONLY as an explicit degraded-mode
 * canvas if OpenFreeMap tiles are unreachable (never fakes map streets).
 */
export function createOfflineGridFallbackStyle() {
  return {
    version: 8 as const,
    name: 'ROUTIX Offline Fallback Grid',
    sources: {},
    layers: [
      {
        id: 'background',
        type: 'background' as const,
        paint: {
          'background-color': '#090909',
        },
      },
    ],
  };
}
