import type {
  CoordinateMode,
  Customer,
  Depot,
  DistanceUnit,
  MapProviderConfig,
  OptimizedRoute,
  Vehicle,
} from '../types/routix.ts';
import { GeoMap } from './GeoMap.tsx';
import { PlanarPlot } from './PlanarPlot.tsx';

interface RouteCanvasProps {
  mode: CoordinateMode;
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

export function RouteCanvas({
  mode,
  depots,
  customers,
  vehicles = [],
  routes,
  selectedRouteIndex,
  onSelectRoute,
  unassignedCodes = [],
  distanceUnit = 'km',
  mapConfig,
  heightClass = 'h-[480px]',
  onRouteGeometryUpdated,
}: RouteCanvasProps) {
  if (mode === 'geo') {
    return (
      <GeoMap
        depots={depots}
        customers={customers}
        vehicles={vehicles}
        routes={routes}
        selectedRouteIndex={selectedRouteIndex}
        onSelectRoute={onSelectRoute}
        unassignedCodes={unassignedCodes}
        distanceUnit={distanceUnit}
        mapConfig={mapConfig}
        heightClass={heightClass}
        onRouteGeometryUpdated={onRouteGeometryUpdated}
      />
    );
  }
  return (
    <PlanarPlot
      depots={depots}
      customers={customers}
      routes={routes}
      selectedRouteIndex={selectedRouteIndex}
      onSelectRoute={onSelectRoute}
      heightClass={heightClass}
    />
  );
}
