import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import * as maplibregl from 'maplibre-gl';
import maplibreWorkerUrl from 'maplibre-gl/dist/maplibre-gl-worker.mjs?url';
import {
  AlertTriangle,
  Crosshair,
  Layers,
  Loader2,
  Moon,
  RefreshCw,
  Sun,
  X,
} from 'lucide-react';
import { fetchOsrmRoute } from '../lib/geocode.ts';
import {
  DEFAULT_MAP_CONFIG,
  FALLBACK_STYLE_URL,
  createOfflineGridFallbackStyle,
  extractNodeLatLng,
  extractVehicleGps,
  formatCoordPair,
  getRouteColor,
  partitionValidGeoNodes,
  sanitizeGeometry,
} from '../lib/mapConfig.ts';
import type {
  Customer,
  Depot,
  DistanceUnit,
  MapProviderConfig,
  OptimizedRoute,
  Vehicle,
} from '../types/routix.ts';
import { AddressSearchInput } from './AddressSearchInput.tsx';

// Ensure MapLibre GL JS locates its module worker under both Vite dev (.vite/deps) and production builds.
maplibregl.setWorkerUrl(maplibreWorkerUrl);

interface GeoMapProps {
  depots: Depot[];
  customers: Customer[];
  vehicles?: Vehicle[];
  routes: OptimizedRoute[];
  selectedRouteIndex: number | null;
  onSelectRoute: (idx: number | null) => void;
  unassignedCodes?: string[];
  distanceUnit?: DistanceUnit;
  mapConfig?: MapProviderConfig;
  heightClass?: string;
  onRouteGeometryUpdated?: (
    routeIndex: number,
    patch: {
      geometry: [number, number][];
      geometrySource: 'osrm';
      roadDistance: number;
      roadDurationMin: number;
      geometryError?: undefined;
    },
  ) => void;
}

type SelectedInfo =
  | { kind: 'depot'; depot: Depot; lat: number; lng: number }
  | { kind: 'customer'; customer: Customer; lat: number; lng: number; assignedRoute?: OptimizedRoute; unassigned: boolean }
  | { kind: 'vehicle'; vehicle: Vehicle; lat: number; lng: number }
  | { kind: 'route'; route: OptimizedRoute; color: string }
  | null;

const SOURCE_ROUTES_SOLID = 'routix-routes-osrm';
const SOURCE_ROUTES_APPROX = 'routix-routes-approx';
const SOURCE_ASSIGNMENTS = 'routix-assignments';

function createPopupElement(title: string, rows: Array<[string, string]>): HTMLElement {
  const wrap = document.createElement('div');
  wrap.className = 'text-xs leading-relaxed font-sans min-w-[180px]';

  const heading = document.createElement('div');
  heading.className = 'font-semibold text-white pb-1 mb-1 border-b border-neutral-800';
  heading.textContent = title;
  wrap.appendChild(heading);

  for (const [label, value] of rows) {
    const line = document.createElement('div');
    line.className = 'flex justify-between gap-3 text-[11px]';

    const k = document.createElement('span');
    k.className = 'text-neutral-400';
    k.textContent = label;

    const v = document.createElement('span');
    v.className = 'font-mono text-neutral-100 text-right';
    v.textContent = value;

    line.appendChild(k);
    line.appendChild(v);
    wrap.appendChild(line);
  }
  return wrap;
}

function buildStraightLineCoords(
  rt: OptimizedRoute,
  depMap: Map<string, Depot>,
  custMap: Map<string, Customer>,
): [number, number][] {
  const coords: [number, number][] = [];
  const dep = depMap.get(rt.depotCode);
  const depPos = dep ? extractNodeLatLng(dep) : null;
  if (depPos) coords.push([depPos.lng, depPos.lat]);
  for (const code of rt.customers) {
    const cust = custMap.get(code);
    const pos = cust ? extractNodeLatLng(cust) : null;
    if (pos) coords.push([pos.lng, pos.lat]);
  }
  if (depPos) coords.push([depPos.lng, depPos.lat]);
  return coords;
}

interface GeoJSONLineFeature {
  type: 'Feature';
  properties: Record<string, unknown>;
  geometry: {
    type: 'LineString';
    coordinates: [number, number][];
  };
}

interface GeoJSONLineFeatureCollection {
  type: 'FeatureCollection';
  features: GeoJSONLineFeature[];
}

function emptyFeatureCollection(): GeoJSONLineFeatureCollection {
  return { type: 'FeatureCollection', features: [] };
}

export function GeoMap({
  depots,
  customers,
  vehicles = [],
  routes,
  selectedRouteIndex,
  onSelectRoute,
  unassignedCodes = [],
  distanceUnit = 'km',
  mapConfig = DEFAULT_MAP_CONFIG,
  heightClass = 'h-[480px]',
  onRouteGeometryUpdated,
}: GeoMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<maplibregl.Map | null>(null);
  const markersRef = useRef<maplibregl.Marker[]>([]);
  const popupRef = useRef<maplibregl.Popup | null>(null);
  const searchMarkerRef = useRef<maplibregl.Marker | null>(null);
  const onSelectRouteRef = useRef(onSelectRoute);
  const lastFitSignatureRef = useRef<string>('');
  const styleLoadedRef = useRef(false);
  const appliedStyleUrlRef = useRef<string>('');

  const [basemapTheme, setBasemapTheme] = useState<'dark' | 'light'>('dark');
  const [styleLoaded, setStyleLoaded] = useState(false);
  const [mapError, setMapError] = useState('');
  const [usingFallbackGrid, setUsingFallbackGrid] = useState(false);
  const [showAssignments, setShowAssignments] = useState(false);
  const [selectedInfo, setSelectedInfo] = useState<SelectedInfo>(null);
  const [retryingRouteIdx, setRetryingRouteIdx] = useState<number | null>(null);
  const [routeRetryError, setRouteRetryError] = useState('');
  const [styleAttempt, setStyleAttempt] = useState(0);

  onSelectRouteRef.current = onSelectRoute;

  const styleUrl = basemapTheme === 'dark' ? mapConfig.styleUrl : mapConfig.lightStyleUrl;

  const { validDepots, invalidDepots, validCustomers, invalidCustomers } = useMemo(
    () => partitionValidGeoNodes(depots, customers),
    [depots, customers],
  );

  const gpsVehicles = useMemo(
    () =>
      vehicles
        .map((v) => ({ vehicle: v, coords: extractVehicleGps(v) }))
        .filter((x): x is { vehicle: Vehicle; coords: { lat: number; lng: number } } => x.coords !== null),
    [vehicles],
  );

  const unassignedSet = useMemo(() => new Set(unassignedCodes), [unassignedCodes]);

  const routeByCustomer = useMemo(() => {
    const map = new Map<string, OptimizedRoute>();
    for (const rt of routes) {
      for (const code of rt.customers) map.set(code, rt);
    }
    return map;
  }, [routes]);

  const fitMapToData = useCallback(() => {
    const map = mapRef.current;
    if (!map) return;

    const bounds = new maplibregl.LngLatBounds();
    let count = 0;

    for (const item of validDepots) {
      bounds.extend([item.coords.lng, item.coords.lat]);
      count++;
    }
    for (const item of validCustomers) {
      bounds.extend([item.coords.lng, item.coords.lat]);
      count++;
    }
    for (const item of gpsVehicles) {
      bounds.extend([item.coords.lng, item.coords.lat]);
      count++;
    }

    if (count === 0) return;
    if (count === 1) {
      const c = bounds.getCenter();
      map.easeTo({ center: [c.lng, c.lat], zoom: 12, duration: 500 });
    } else {
      map.fitBounds(bounds, { padding: { top: 56, bottom: 72, left: 48, right: 48 }, maxZoom: 14, duration: 500 });
    }
  }, [validDepots, validCustomers, gpsVehicles]);

  // Attach/refresh GeoJSON route sources & layers safely whenever style reloads
  const ensureRouteLayers = useCallback((map: maplibregl.Map) => {
    if (!map.getSource(SOURCE_ASSIGNMENTS)) {
      map.addSource(SOURCE_ASSIGNMENTS, { type: 'geojson', data: emptyFeatureCollection() });
      map.addLayer({
        id: 'routix-assignments-line',
        type: 'line',
        source: SOURCE_ASSIGNMENTS,
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': '#9ca3af',
          'line-width': 1.2,
          'line-dasharray': [2, 3],
          'line-opacity': 0.55,
        },
      });
    }

    if (!map.getSource(SOURCE_ROUTES_APPROX)) {
      map.addSource(SOURCE_ROUTES_APPROX, { type: 'geojson', data: emptyFeatureCollection() });
      map.addLayer({
        id: 'routix-routes-approx-line',
        type: 'line',
        source: SOURCE_ROUTES_APPROX,
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': ['get', 'color'],
          'line-width': ['case', ['boolean', ['get', 'selected'], false], 3.8, 2.2],
          'line-dasharray': [4, 3],
          'line-opacity': ['get', 'opacity'],
        },
      });
    }

    if (!map.getSource(SOURCE_ROUTES_SOLID)) {
      map.addSource(SOURCE_ROUTES_SOLID, { type: 'geojson', data: emptyFeatureCollection() });
      map.addLayer({
        id: 'routix-routes-osrm-casing',
        type: 'line',
        source: SOURCE_ROUTES_SOLID,
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': '#050505',
          'line-width': ['case', ['boolean', ['get', 'selected'], false], 7.5, 4.8],
          'line-opacity': ['get', 'casingOpacity'],
        },
      });
      map.addLayer({
        id: 'routix-routes-osrm-line',
        type: 'line',
        source: SOURCE_ROUTES_SOLID,
        layout: { 'line-cap': 'round', 'line-join': 'round' },
        paint: {
          'line-color': ['get', 'color'],
          'line-width': ['case', ['boolean', ['get', 'selected'], false], 4.6, 2.8],
          'line-opacity': ['get', 'opacity'],
        },
      });
    }
  }, []);

  // Initialize MapLibre GL map once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    setMapError('');
    setUsingFallbackGrid(false);
    setStyleLoaded(false);

    let triedFallbackStyle = false;
    let map: maplibregl.Map;

    try {
      appliedStyleUrlRef.current = styleUrl;
      styleLoadedRef.current = false;
      map = new maplibregl.Map({
        container: containerRef.current,
        style: styleUrl,
        center: [0, 20],
        zoom: 1.6,
        attributionControl: { compact: false },
      });
    } catch (err) {
      setMapError(
        err instanceof Error
          ? `WebGL map initialization failed: ${err.message}`
          : 'WebGL is unavailable in this browser.',
      );
      return;
    }

    map.addControl(new maplibregl.NavigationControl({ showCompass: true }), 'top-right');
    map.addControl(new maplibregl.ScaleControl({ maxWidth: 110, unit: distanceUnit === 'mi' ? 'imperial' : 'metric' }), 'bottom-right');

    const handleStyleLoad = () => {
      try {
        ensureRouteLayers(map);
        styleLoadedRef.current = true;
        setStyleLoaded(true);
      } catch (err) {
        setMapError(err instanceof Error ? err.message : 'Failed to prepare map layers.');
      }
    };

    const handleRouteClick = (e: maplibregl.MapLayerMouseEvent) => {
      const feature = e.features?.[0];
      const idx = Number(feature?.properties?.routeIndex);
      if (Number.isFinite(idx)) {
        onSelectRouteRef.current(idx);
      }
    };

    map.on('style.load', handleStyleLoad);
    map.on('click', 'routix-routes-osrm-line', handleRouteClick);
    map.on('click', 'routix-routes-approx-line', handleRouteClick);
    map.on('mouseenter', 'routix-routes-osrm-line', () => {
      map.getCanvas().style.cursor = 'pointer';
    });
    map.on('mouseleave', 'routix-routes-osrm-line', () => {
      map.getCanvas().style.cursor = '';
    });
    map.on('mouseenter', 'routix-routes-approx-line', () => {
      map.getCanvas().style.cursor = 'pointer';
    });
    map.on('mouseleave', 'routix-routes-approx-line', () => {
      map.getCanvas().style.cursor = '';
    });

    map.on('error', (evt: unknown) => {
      const msg = (evt as { error?: { message?: string } })?.error?.message || '';
      if (!styleLoadedRef.current && !triedFallbackStyle && (msg.includes('style') || msg.includes('Failed to fetch') || msg.includes('HTTP'))) {
        triedFallbackStyle = true;
        setMapError('Primary OpenFreeMap style failed to load. Switching to backup OpenFreeMap Fiord style…');
        map.setStyle(FALLBACK_STYLE_URL);
      } else if (!styleLoadedRef.current && triedFallbackStyle && (msg.includes('style') || msg.includes('Failed to fetch') || msg.includes('HTTP'))) {
        setUsingFallbackGrid(true);
        setMapError('Vector map tiles are unreachable. Showing offline coordinate grid without fabricated streets.');
        map.setStyle(createOfflineGridFallbackStyle());
      }
    });

    mapRef.current = map;

    return () => {
      markersRef.current.forEach((m) => m.remove());
      markersRef.current = [];
      popupRef.current?.remove();
      popupRef.current = null;
      searchMarkerRef.current?.remove();
      searchMarkerRef.current = null;
      map.remove();
      mapRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [styleAttempt]);

  // Switch between OpenFreeMap dark and light monochrome styles smoothly
  useEffect(() => {
    const map = mapRef.current;
    if (!map || appliedStyleUrlRef.current === styleUrl) return;
    appliedStyleUrlRef.current = styleUrl;
    styleLoadedRef.current = false;
    setStyleLoaded(false);
    setUsingFallbackGrid(false);
    setMapError('');
    map.setStyle(styleUrl);
  }, [styleUrl]);

  // Sync GeoJSON routes & customer-to-depot assignment lines
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !styleLoaded) return;
    ensureRouteLayers(map);

    const depMap = new Map(depots.map((d) => [d.code, d]));
    const custMap = new Map(customers.map((c) => [c.code, c]));

    const osrmFeatures: GeoJSONLineFeature[] = [];
    const approxFeatures: GeoJSONLineFeature[] = [];

    routes.forEach((rt, idx) => {
      const color = getRouteColor(idx);
      const isSelected = selectedRouteIndex === rt.routeIndex;
      const dimmed = selectedRouteIndex !== null && !isSelected;
      const opacity = dimmed ? 0.16 : isSelected ? 1 : 0.88;
      const casingOpacity = dimmed ? 0.12 : isSelected ? 0.92 : 0.65;

      const cleanOsrm = rt.geometrySource === 'osrm' ? sanitizeGeometry(rt.geometry) : null;
      if (cleanOsrm) {
        osrmFeatures.push({
          type: 'Feature',
          properties: { routeIndex: rt.routeIndex, color, selected: isSelected, opacity, casingOpacity },
          geometry: {
            type: 'LineString',
            coordinates: cleanOsrm.map(([lat, lng]) => [lng, lat]),
          },
        });
      } else {
        const straightCoords = buildStraightLineCoords(rt, depMap, custMap);
        if (straightCoords.length >= 2) {
          approxFeatures.push({
            type: 'Feature',
            properties: { routeIndex: rt.routeIndex, color, selected: isSelected, opacity },
            geometry: {
              type: 'LineString',
              coordinates: straightCoords,
            },
          });
        }
      }
    });

    const assignFeatures: GeoJSONLineFeature[] = [];
    if (showAssignments || routes.length === 0) {
      for (const { customer, coords } of validCustomers) {
        const assignedRt = routeByCustomer.get(customer.code);
        let targetDep: Depot | undefined;
        if (assignedRt) {
          targetDep = depMap.get(assignedRt.depotCode);
        } else if (showAssignments && validDepots.length > 0) {
          const candidates =
            customer.eligibleDepots.length > 0
              ? validDepots.filter((d) => d.depot.active && customer.eligibleDepots.includes(d.depot.code))
              : validDepots.filter((d) => d.depot.active);
          let bestDist = Infinity;
          for (const cand of candidates) {
            const dLat = cand.coords.lat - coords.lat;
            const dLng = cand.coords.lng - coords.lng;
            const d2 = dLat * dLat + dLng * dLng;
            if (d2 < bestDist) {
              bestDist = d2;
              targetDep = cand.depot;
            }
          }
        }
        if (targetDep && showAssignments) {
          const depPos = extractNodeLatLng(targetDep);
          if (depPos) {
            assignFeatures.push({
              type: 'Feature',
              properties: { customerCode: customer.code, depotCode: targetDep.code },
              geometry: {
                type: 'LineString',
                coordinates: [
                  [depPos.lng, depPos.lat],
                  [coords.lng, coords.lat],
                ],
              },
            });
          }
        }
      }
    }

    (map.getSource(SOURCE_ROUTES_SOLID) as maplibregl.GeoJSONSource | undefined)?.setData({
      type: 'FeatureCollection',
      features: osrmFeatures,
    });
    (map.getSource(SOURCE_ROUTES_APPROX) as maplibregl.GeoJSONSource | undefined)?.setData({
      type: 'FeatureCollection',
      features: approxFeatures,
    });
    (map.getSource(SOURCE_ASSIGNMENTS) as maplibregl.GeoJSONSource | undefined)?.setData({
      type: 'FeatureCollection',
      features: assignFeatures,
    });
  }, [
    styleLoaded,
    ensureRouteLayers,
    depots,
    customers,
    routes,
    selectedRouteIndex,
    showAssignments,
    validCustomers,
    validDepots,
    routeByCustomer,
  ]);

  // Sync HTML markers (depots, customers, real GPS vehicles) with safe DOM popups
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    markersRef.current.forEach((m) => m.remove());
    markersRef.current = [];

    const selectedRoute =
      selectedRouteIndex !== null ? routes.find((r) => r.routeIndex === selectedRouteIndex) : undefined;

    // Customer markers
    for (const { customer, coords } of validCustomers) {
      const assignedRt = routeByCustomer.get(customer.code);
      const isUnassigned = unassignedSet.has(customer.code);
      const inSelected = selectedRoute ? selectedRoute.customers.includes(customer.code) : true;
      const routeIdx = assignedRt ? routes.findIndex((r) => r.routeIndex === assignedRt.routeIndex) : -1;
      const dotColor = isUnassigned
        ? '#F59E0B'
        : routeIdx >= 0
          ? getRouteColor(routeIdx)
          : '#E5E5E5';

      const size = Math.max(10, Math.min(18, Math.round(9 + Math.sqrt(Math.max(1, customer.demand)) * 1.15)));
      const el = document.createElement('button');
      el.type = 'button';
      el.setAttribute('aria-label', `Customer ${customer.code}`);
      el.style.width = `${size}px`;
      el.style.height = `${size}px`;
      el.style.borderRadius = '9999px';
      el.style.background = dotColor;
      el.style.border = isUnassigned ? '2px solid #78350F' : '2px solid #050505';
      el.style.opacity = selectedRoute && !inSelected ? '0.25' : '1';
      el.style.cursor = 'pointer';
      el.style.boxShadow = '0 0 0 1px rgba(255,255,255,0.22)';

      const popupEl = createPopupElement(`${customer.code} · ${customer.name}`, [
        ['Demand', String(customer.demand)],
        ['Priority', customer.priority],
        ['Coordinates', formatCoordPair(coords.lat, coords.lng)],
        ['Assigned Route', assignedRt ? `#${assignedRt.routeIndex} (${assignedRt.vehicleCode})` : isUnassigned ? 'Unassigned' : 'Not routed'],
        ['Eligible Depots', customer.eligibleDepots.length > 0 ? customer.eligibleDepots.join(', ') : 'Any active'],
      ]);

      el.addEventListener('click', (ev) => {
        ev.stopPropagation();
        popupRef.current?.remove();
        popupRef.current = new maplibregl.Popup({ offset: 12 })
          .setLngLat([coords.lng, coords.lat])
          .setDOMContent(popupEl)
          .addTo(map);
        setSelectedInfo({
          kind: 'customer',
          customer,
          lat: coords.lat,
          lng: coords.lng,
          assignedRoute: assignedRt,
          unassigned: isUnassigned,
        });
      });

      const marker = new maplibregl.Marker({ element: el, anchor: 'center' })
        .setLngLat([coords.lng, coords.lat])
        .addTo(map);
      markersRef.current.push(marker);
    }

    // Depot markers (crisp architectural square badge)
    for (const { depot, coords } of validDepots) {
      const el = document.createElement('button');
      el.type = 'button';
      el.setAttribute('aria-label', `Depot ${depot.code}`);
      el.style.display = 'flex';
      el.style.alignItems = 'center';
      el.style.justifyContent = 'center';
      el.style.width = '22px';
      el.style.height = '22px';
      el.style.background = '#050505';
      el.style.border = '2.5px solid #FFFFFF';
      el.style.opacity = depot.active ? '1' : '0.45';
      el.style.cursor = 'pointer';
      el.style.boxShadow = '0 4px 12px rgba(0,0,0,0.75)';

      const inner = document.createElement('div');
      inner.style.width = '6px';
      inner.style.height = '6px';
      inner.style.background = '#FFFFFF';
      el.appendChild(inner);

      const popupEl = createPopupElement(`Depot ${depot.code} · ${depot.name}`, [
        ['Status', depot.active ? 'Active' : 'Inactive'],
        ['Fleet', `${depot.vehicles} vehicle(s)`],
        ['Cap / Vehicle', String(depot.capacity)],
        ['Coordinates', formatCoordPair(coords.lat, coords.lng)],
        ...(depot.address ? ([['Address', depot.address]] as Array<[string, string]>) : []),
      ]);

      el.addEventListener('click', (ev) => {
        ev.stopPropagation();
        popupRef.current?.remove();
        popupRef.current = new maplibregl.Popup({ offset: 14 })
          .setLngLat([coords.lng, coords.lat])
          .setDOMContent(popupEl)
          .addTo(map);
        setSelectedInfo({ kind: 'depot', depot, lat: coords.lat, lng: coords.lng });
      });

      const marker = new maplibregl.Marker({ element: el, anchor: 'center' })
        .setLngLat([coords.lng, coords.lat])
        .addTo(map);
      markersRef.current.push(marker);
    }

    // Vehicle markers — rendered ONLY when real GPS coordinates exist on the vehicle record
    for (const { vehicle, coords } of gpsVehicles) {
      const el = document.createElement('button');
      el.type = 'button';
      el.setAttribute('aria-label', `Vehicle ${vehicle.code} GPS`);
      el.style.padding = '2px 6px';
      el.style.background = '#FFFFFF';
      el.style.color = '#050505';
      el.style.border = '1px solid #050505';
      el.style.fontFamily = 'var(--font-mono)';
      el.style.fontSize = '10px';
      el.style.fontWeight = '700';
      el.style.cursor = 'pointer';
      el.textContent = vehicle.code;

      const popupEl = createPopupElement(`Vehicle ${vehicle.code} (GPS)`, [
        ['Name', vehicle.name],
        ['Depot', vehicle.depotCode],
        ['Coordinates', formatCoordPair(coords.lat, coords.lng)],
        ['GPS Updated', vehicle.gpsUpdatedAt ? new Date(vehicle.gpsUpdatedAt).toLocaleString() : 'Provided'],
      ]);

      el.addEventListener('click', (ev) => {
        ev.stopPropagation();
        popupRef.current?.remove();
        popupRef.current = new maplibregl.Popup({ offset: 14 })
          .setLngLat([coords.lng, coords.lat])
          .setDOMContent(popupEl)
          .addTo(map);
        setSelectedInfo({ kind: 'vehicle', vehicle, lat: coords.lat, lng: coords.lng });
      });

      const marker = new maplibregl.Marker({ element: el, anchor: 'center' })
        .setLngLat([coords.lng, coords.lat])
        .addTo(map);
      markersRef.current.push(marker);
    }
  }, [validDepots, validCustomers, gpsVehicles, routes, selectedRouteIndex, routeByCustomer, unassignedSet]);

  // Sync info panel when user clicks a route on table or map
  useEffect(() => {
    setRouteRetryError('');
    if (selectedRouteIndex === null) {
      setSelectedInfo((prev) => (prev?.kind === 'route' ? null : prev));
      return;
    }
    const idx = routes.findIndex((r) => r.routeIndex === selectedRouteIndex);
    if (idx >= 0) {
      setSelectedInfo({ kind: 'route', route: routes[idx], color: getRouteColor(idx) });
    }
  }, [selectedRouteIndex, routes]);

  // Auto-fit bounds when actual dataset/routes change
  useEffect(() => {
    if (!mapRef.current) return;
    const sig = [
      validDepots.map((d) => `${d.depot.code}:${d.coords.lat.toFixed(4)},${d.coords.lng.toFixed(4)}`).join('|'),
      validCustomers.map((c) => `${c.customer.code}:${c.coords.lat.toFixed(4)},${c.coords.lng.toFixed(4)}`).join('|'),
      routes.length,
    ].join('::');

    if (sig !== lastFitSignatureRef.current && (validDepots.length > 0 || validCustomers.length > 0)) {
      lastFitSignatureRef.current = sig;
      fitMapToData();
    }
  }, [validDepots, validCustomers, routes.length, fitMapToData]);

  const handleRetryOsrmForRoute = async (rt: OptimizedRoute) => {
    const dep = depots.find((d) => d.code === rt.depotCode);
    const depCoords = dep ? extractNodeLatLng(dep) : null;
    if (!depCoords) {
      setRouteRetryError(`Depot ${rt.depotCode} has invalid coordinates.`);
      return;
    }
    const points: Array<{ lat: number; lng: number }> = [depCoords];
    for (const code of rt.customers) {
      const c = customers.find((x) => x.code === code);
      const pos = c ? extractNodeLatLng(c) : null;
      if (pos) points.push(pos);
    }
    points.push(depCoords);

    setRetryingRouteIdx(rt.routeIndex);
    setRouteRetryError('');
    try {
      const data = await fetchOsrmRoute(points);
      onRouteGeometryUpdated?.(rt.routeIndex, {
        geometry: data.geometry,
        geometrySource: 'osrm',
        roadDistance: distanceUnit === 'mi' ? data.distanceMi : data.distanceKm,
        roadDurationMin: data.durationMin,
      });
    } catch (err) {
      setRouteRetryError(err instanceof Error ? err.message : 'OSRM road routing failed.');
    } finally {
      setRetryingRouteIdx(null);
    }
  };

  const handleGeocodeJump = (lat: number, lng: number, displayName: string) => {
    const map = mapRef.current;
    if (!map) return;
    searchMarkerRef.current?.remove();

    const el = document.createElement('div');
    el.style.width = '14px';
    el.style.height = '14px';
    el.style.borderRadius = '9999px';
    el.style.border = '2.5px solid #FFFFFF';
    el.style.background = 'rgba(255,255,255,0.2)';
    el.style.boxShadow = '0 0 0 4px rgba(0,0,0,0.6)';

    const popupEl = createPopupElement('Searched Location', [
      ['Place', displayName.slice(0, 80)],
      ['Coordinates', formatCoordPair(lat, lng)],
    ]);

    searchMarkerRef.current = new maplibregl.Marker({ element: el })
      .setLngLat([lng, lat])
      .setPopup(new maplibregl.Popup({ offset: 12 }).setDOMContent(popupEl))
      .addTo(map);
    searchMarkerRef.current.togglePopup();
    map.flyTo({ center: [lng, lat], zoom: 13, duration: 750 });
  };

  const osrmRouteCount = routes.filter((r) => r.geometrySource === 'osrm').length;
  const approxRouteCount = routes.length - osrmRouteCount;
  const invalidTotal = invalidDepots.length + invalidCustomers.length;

  return (
    <div className="space-y-2">
      {/* Top control bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <AddressSearchInput
          compact
          placeholder="Find location on OpenStreetMap…"
          className="w-full sm:w-72"
          onSelect={(res) => handleGeocodeJump(res.lat, res.lng, res.displayName)}
        />
        <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
          <button
            type="button"
            onClick={() => setShowAssignments((v) => !v)}
            className={`flex items-center gap-1 border px-2.5 py-1.5 transition ${
              showAssignments
                ? 'border-white bg-white text-black'
                : 'border-neutral-800 bg-[#0d0d0d] text-neutral-300 hover:border-neutral-600'
            }`}
          >
            <Layers className="h-3 w-3" />
            Depot Links
          </button>
          <button
            type="button"
            onClick={() => setBasemapTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
            title="Toggle OpenFreeMap style"
            className="flex items-center gap-1 border border-neutral-800 bg-[#0d0d0d] px-2.5 py-1.5 text-neutral-300 transition hover:border-neutral-600 hover:text-white"
          >
            {basemapTheme === 'dark' ? <Moon className="h-3 w-3" /> : <Sun className="h-3 w-3" />}
            {basemapTheme === 'dark' ? 'Dark' : 'Light'}
          </button>
          <button
            type="button"
            onClick={fitMapToData}
            disabled={validDepots.length === 0 && validCustomers.length === 0}
            className="flex items-center gap-1 border border-neutral-800 bg-[#0d0d0d] px-2.5 py-1.5 text-neutral-300 transition hover:border-neutral-600 hover:text-white disabled:opacity-40"
          >
            <Crosshair className="h-3 w-3" />
            Fit Data
          </button>
        </div>
      </div>

      {/* Invalid coordinates alert */}
      {invalidTotal > 0 && (
        <div className="flex items-start gap-2 border border-amber-800/80 bg-amber-950/20 px-3 py-2 text-[11px] text-amber-200">
          <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          <div>
            <strong>{invalidTotal} record(s) skipped due to invalid coordinates</strong> (valid range: lat -90..90, lng -180..180):{' '}
            {[...invalidDepots.map((d) => `Depot ${d.code}`), ...invalidCustomers.map((c) => `Customer ${c.code}`)]
              .slice(0, 6)
              .join(', ')}
            {invalidTotal > 6 ? ` (+${invalidTotal - 6} more)` : ''}.
          </div>
        </div>
      )}

      {/* Map loading / tile failure banner */}
      {mapError && (
        <div className="flex items-center justify-between gap-3 border border-red-900/70 bg-red-950/30 px-3 py-2 text-[11px] text-red-200">
          <span className="flex items-center gap-2">
            <AlertTriangle className="h-3.5 w-3.5 shrink-0" />
            {mapError}
          </span>
          <button
            type="button"
            onClick={() => setStyleAttempt((a) => a + 1)}
            className="flex shrink-0 items-center gap-1 border border-red-700 px-2.5 py-1 text-[10px] text-white hover:bg-red-900/40"
          >
            <RefreshCw className="h-3 w-3" />
            Retry Map
          </button>
        </div>
      )}

      {/* Interactive Map Container */}
      <div className={`relative w-full overflow-hidden border border-neutral-800 bg-[#0a0a0a] ${heightClass}`}>
        <div ref={containerRef} className="h-full w-full" />

        {/* Empty state overlay (only when zero valid coordinates exist) */}
        {validDepots.length === 0 && validCustomers.length === 0 && (
          <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-black/35">
            <div className="border border-neutral-700 bg-[#0c0c0c]/95 px-5 py-3 text-center text-xs text-neutral-300">
              <div className="font-semibold text-white">OpenFreeMap · Ready for real coordinates</div>
              <div className="mt-1 text-[11px] text-neutral-400">
                Add geocoded depots/customers or import a lat/lng CSV, Excel, or JSON file.
              </div>
            </div>
          </div>
        )}

        {/* Selected entity / route detail drawer */}
        {selectedInfo && (
          <div className="absolute left-3 top-3 z-20 w-72 max-w-[calc(100%-24px)] border border-neutral-700 bg-[#0d0d0d]/95 p-3 text-xs shadow-2xl backdrop-blur">
            <div className="flex items-start justify-between gap-2 border-b border-neutral-800 pb-2">
              <div className="min-w-0 font-semibold text-white">
                {selectedInfo.kind === 'depot' && `Depot ${selectedInfo.depot.code}`}
                {selectedInfo.kind === 'customer' && `Customer ${selectedInfo.customer.code}`}
                {selectedInfo.kind === 'vehicle' && `Vehicle ${selectedInfo.vehicle.code}`}
                {selectedInfo.kind === 'route' && (
                  <span className="flex items-center gap-2">
                    <span
                      className="inline-block h-2.5 w-2.5 shrink-0"
                      style={{ background: selectedInfo.color }}
                    />
                    Route #{selectedInfo.route.routeIndex} · {selectedInfo.route.vehicleCode}
                  </span>
                )}
              </div>
              <button
                type="button"
                onClick={() => {
                  setSelectedInfo(null);
                  if (selectedInfo.kind === 'route') onSelectRoute(null);
                }}
                aria-label="Close detail panel"
                className="text-neutral-400 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>

            {selectedInfo.kind === 'depot' && (
              <div className="mt-2 space-y-1 text-[11px] text-neutral-300">
                <div className="text-neutral-100">{selectedInfo.depot.name}</div>
                {selectedInfo.depot.address && (
                  <div className="text-neutral-400">{selectedInfo.depot.address}</div>
                )}
                <div className="font-mono text-neutral-400">{formatCoordPair(selectedInfo.lat, selectedInfo.lng)}</div>
                <div className="pt-1 font-mono text-neutral-200">
                  Fleet: {selectedInfo.depot.vehicles} · Cap: {selectedInfo.depot.capacity}/veh
                </div>
              </div>
            )}

            {selectedInfo.kind === 'customer' && (
              <div className="mt-2 space-y-1 text-[11px] text-neutral-300">
                <div className="text-neutral-100">{selectedInfo.customer.name}</div>
                {selectedInfo.customer.address && (
                  <div className="text-neutral-400">{selectedInfo.customer.address}</div>
                )}
                <div className="font-mono text-neutral-400">{formatCoordPair(selectedInfo.lat, selectedInfo.lng)}</div>
                <div className="pt-1 font-mono text-neutral-200">
                  Demand: {selectedInfo.customer.demand} · {selectedInfo.customer.priority}
                </div>
                <div className={selectedInfo.unassigned ? 'text-amber-300' : 'text-neutral-400'}>
                  {selectedInfo.assignedRoute
                    ? `Route #${selectedInfo.assignedRoute.routeIndex} (${selectedInfo.assignedRoute.depotCode})`
                    : selectedInfo.unassigned
                      ? 'Unassigned in latest run'
                      : 'Not yet assigned'}
                </div>
              </div>
            )}

            {selectedInfo.kind === 'vehicle' && (
              <div className="mt-2 space-y-1 text-[11px] text-neutral-300">
                <div className="text-neutral-100">{selectedInfo.vehicle.name}</div>
                <div className="font-mono text-neutral-400">{formatCoordPair(selectedInfo.lat, selectedInfo.lng)}</div>
                <div>Depot: <span className="font-mono text-white">{selectedInfo.vehicle.depotCode}</span></div>
                <div className="text-[10px] text-neutral-500">
                  Real GPS record{selectedInfo.vehicle.gpsUpdatedAt ? ` · ${new Date(selectedInfo.vehicle.gpsUpdatedAt).toLocaleString()}` : ''}
                </div>
              </div>
            )}

            {selectedInfo.kind === 'route' && (
              <div className="mt-2 space-y-1.5 text-[11px]">
                <div className="flex justify-between">
                  <span className="text-neutral-400">Depot</span>
                  <span className="font-mono text-white">{selectedInfo.route.depotCode}</span>
                </div>
                <div className="flex justify-between">
                  <span className="text-neutral-400">Load / Capacity</span>
                  <span className="font-mono text-white">
                    {selectedInfo.route.load} / {selectedInfo.route.vehicleCapacity} ({selectedInfo.route.utilizationPct.toFixed(0)}%)
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-neutral-400">
                    {selectedInfo.route.geometrySource === 'osrm' ? 'OSRM Road Dist.' : 'Opt. Distance'}
                  </span>
                  <span className="font-mono text-white">
                    {(selectedInfo.route.roadDistance ?? selectedInfo.route.distance).toFixed(2)} {distanceUnit}
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-neutral-400">Est. Travel Time</span>
                  <span className="font-mono text-white">
                    {(selectedInfo.route.roadDurationMin ?? selectedInfo.route.durationMin).toFixed(0)} min
                  </span>
                </div>
                <div className="flex justify-between">
                  <span className="text-neutral-400">Path Geometry</span>
                  <span className={selectedInfo.route.geometrySource === 'osrm' ? 'text-emerald-300' : 'text-amber-300'}>
                    {selectedInfo.route.geometrySource === 'osrm' ? 'OSRM road path' : 'Straight-line approx.'}
                  </span>
                </div>
                {selectedInfo.route.geometryError && (
                  <div className="border border-amber-900/60 bg-amber-950/20 px-2 py-1 text-[10px] text-amber-200">
                    {selectedInfo.route.geometryError}
                  </div>
                )}
                {routeRetryError && (
                  <div className="border border-red-900/60 bg-red-950/30 px-2 py-1 text-[10px] text-red-200">
                    {routeRetryError}
                  </div>
                )}
                {selectedInfo.route.geometrySource !== 'osrm' && onRouteGeometryUpdated && (
                  <button
                    type="button"
                    disabled={retryingRouteIdx === selectedInfo.route.routeIndex}
                    onClick={() => void handleRetryOsrmForRoute(selectedInfo.route)}
                    className="mt-1 flex w-full items-center justify-center gap-1.5 border border-neutral-600 bg-neutral-900 py-1.5 text-[11px] font-medium text-white hover:bg-neutral-800 disabled:opacity-50"
                  >
                    {retryingRouteIdx === selectedInfo.route.routeIndex ? (
                      <>
                        <Loader2 className="h-3 w-3 animate-spin" />
                        Fetching OSRM road route…
                      </>
                    ) : (
                      <>
                        <RefreshCw className="h-3 w-3" />
                        Fetch OSRM Road Route
                      </>
                    )}
                  </button>
                )}
                <div className="border-t border-neutral-800 pt-1.5 font-mono text-[10px] text-neutral-400">
                  {selectedInfo.route.depotCode} → {selectedInfo.route.customers.join(' → ')} → {selectedInfo.route.depotCode}
                </div>
              </div>
            )}
          </div>
        )}

        {/* Bottom Legend */}
        <div className="pointer-events-none absolute bottom-3 left-3 z-10 flex max-w-[calc(100%-150px)] flex-wrap items-center gap-x-3 gap-y-1 border border-neutral-800 bg-[#0d0d0d]/92 px-3 py-1.5 text-[10px] text-neutral-400">
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 border border-white bg-black" />
            Depot
          </span>
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-2 w-2 rounded-full bg-neutral-200" />
            Customer
          </span>
          {unassignedCodes.length > 0 && (
            <span className="flex items-center gap-1.5 text-amber-300">
              <span className="inline-block h-2 w-2 rounded-full bg-amber-400" />
              Unassigned
            </span>
          )}
          <span className="text-neutral-500">
            {gpsVehicles.length > 0 ? `${gpsVehicles.length} live GPS vehicle(s)` : 'No live GPS telemetry'}
          </span>
          <span className="text-neutral-300">
            {usingFallbackGrid
              ? 'Offline grid'
              : routes.length === 0
                ? 'OpenFreeMap · OpenStreetMap'
                : approxRouteCount === 0
                  ? `OSRM road geometry (${osrmRouteCount})`
                  : osrmRouteCount > 0
                    ? `${osrmRouteCount} OSRM · ${approxRouteCount} approx. dashed`
                    : `${approxRouteCount} approx. straight-line (dashed)`}
          </span>
        </div>
      </div>

      {/* Distinct vehicle route color legend strip */}
      {routes.length > 0 && (
        <div className="flex flex-wrap items-center gap-1.5">
          {routes.map((rt, idx) => {
            const color = getRouteColor(idx);
            const active = selectedRouteIndex === rt.routeIndex;
            const isApprox = rt.geometrySource !== 'osrm';
            return (
              <button
                key={rt.routeIndex}
                type="button"
                onClick={() => onSelectRoute(active ? null : rt.routeIndex)}
                className={`flex items-center gap-1.5 border px-2 py-1 font-mono text-[10px] transition ${
                  active
                    ? 'border-white bg-neutral-800 text-white'
                    : 'border-neutral-800 bg-[#0d0d0d] text-neutral-300 hover:border-neutral-600'
                }`}
              >
                <span
                  className="inline-block h-1.5 w-4"
                  style={{
                    background: isApprox ? 'transparent' : color,
                    borderTop: isApprox ? `2px dashed ${color}` : undefined,
                  }}
                />
                <span>{rt.vehicleCode}</span>
                <span className="text-neutral-500">
                  {(rt.roadDistance ?? rt.distance).toFixed(1)}{distanceUnit}
                </span>
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}
