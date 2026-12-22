import { ApiError, fetchJsonWithRetry } from './api.ts';

export interface GeocodeResult {
  displayName: string;
  lat: number;
  lng: number;
  type: string;
  category: string;
  importance: number;
  address?: Record<string, string>;
}

export interface GeocodeSearchResponse {
  results: GeocodeResult[];
  cached: boolean;
  source: 'nominatim';
  query: string;
}

export interface ReverseGeocodeResponse {
  displayName: string;
  lat: number;
  lng: number;
  cached: boolean;
  source: 'nominatim';
  address?: Record<string, string>;
}

export async function searchAddress(
  query: string,
  options: { limit?: number; signal?: AbortSignal } = {},
): Promise<GeocodeSearchResponse> {
  const trimmed = query.trim();
  if (trimmed.length < 2) {
    throw new ApiError('Enter at least 2 characters to search an address.', 400);
  }
  const limit = Math.max(1, Math.min(8, options.limit ?? 5));
  const url = `/api/geocode/search?q=${encodeURIComponent(trimmed)}&limit=${limit}`;
  return fetchJsonWithRetry<GeocodeSearchResponse>(url, {
    timeoutMs: 12000,
    retries: 0, // Never hammer public Nominatim with automatic retries
    signal: options.signal,
  });
}

export async function reverseGeocode(
  lat: number,
  lng: number,
  options: { signal?: AbortSignal } = {},
): Promise<ReverseGeocodeResponse> {
  if (!Number.isFinite(lat) || lat < -90 || lat > 90 || !Number.isFinite(lng) || lng < -180 || lng > 180) {
    throw new ApiError('Invalid latitude or longitude coordinates.', 400);
  }
  const url = `/api/geocode/reverse?lat=${encodeURIComponent(String(lat))}&lng=${encodeURIComponent(String(lng))}`;
  return fetchJsonWithRetry<ReverseGeocodeResponse>(url, {
    timeoutMs: 12000,
    retries: 0,
    signal: options.signal,
  });
}

export interface OsrmRouteResponse {
  source: 'osrm';
  geometry: [number, number][]; // [lat, lng]
  distanceMeters: number;
  distanceKm: number;
  distanceMi: number;
  durationMin: number;
  legs: Array<{ distanceMeters: number; durationMin: number }>;
}

export async function fetchOsrmRoute(
  points: Array<{ lat: number; lng: number }>,
  options: { signal?: AbortSignal } = {},
): Promise<OsrmRouteResponse> {
  return fetchJsonWithRetry<OsrmRouteResponse>('/api/osrm/route', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ points }),
    timeoutMs: 10000,
    retries: 1,
    signal: options.signal,
  });
}
