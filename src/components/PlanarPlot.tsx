import { useMemo, useState } from 'react';
import { Maximize2, ZoomIn, ZoomOut } from 'lucide-react';
import type { Customer, Depot, OptimizedRoute } from '../types/routix.ts';

interface PlanarPlotProps {
  depots: Depot[];
  customers: Customer[];
  routes: OptimizedRoute[];
  selectedRouteIndex: number | null;
  onSelectRoute: (idx: number | null) => void;
  heightClass?: string;
}

// High-contrast monochrome stroke progression (white -> silver -> neutral greys) + dash variations
const ROUTE_STYLES = [
  { stroke: '#FFFFFF', dash: undefined },
  { stroke: '#D4D4D4', dash: undefined },
  { stroke: '#A3A3A3', dash: '6 3' },
  { stroke: '#E5E5E5', dash: '2 2' },
  { stroke: '#8A8A8A', dash: undefined },
  { stroke: '#BDBDBD', dash: '10 4' },
  { stroke: '#F5F5F5', dash: '4 4' },
  { stroke: '#737373', dash: '8 3 2 3' },
];

export function PlanarPlot({
  depots,
  customers,
  routes,
  selectedRouteIndex,
  onSelectRoute,
  heightClass = 'h-[480px]',
}: PlanarPlotProps) {
  const [zoom, setZoom] = useState(1);
  const [hoverInfo, setHoverInfo] = useState<{
    title: string;
    detail: string;
    sub?: string;
  } | null>(null);

  const bounds = useMemo(() => {
    const all = [...depots, ...customers];
    if (all.length === 0) return { minX: 0, maxX: 100, minY: 0, maxY: 100, w: 100, h: 100, unit: 1 };
    const xs = all.map((n) => n.x);
    const ys = all.map((n) => n.y);
    const minX = Math.min(...xs);
    const maxX = Math.max(...xs);
    const minY = Math.min(...ys);
    const maxY = Math.max(...ys);
    const w = Math.max(10, maxX - minX);
    const h = Math.max(10, maxY - minY);
    return { minX, maxX, minY, maxY, w, h, unit: Math.max(w, h) / 100 };
  }, [depots, customers]);

  const depotMap = useMemo(() => new Map(depots.map((d) => [d.code, d])), [depots]);
  const customerMap = useMemo(() => new Map(customers.map((c) => [c.code, c])), [customers]);

  // Invert Y visually so higher Y sits higher on the Cartesian grid
  const mapY = (y: number) => bounds.maxY - (y - bounds.minY);
  const pad = Math.max(bounds.w, bounds.h) * 0.1;
  const cx = bounds.minX + bounds.w / 2;
  const cy = bounds.minY + bounds.h / 2;
  const viewW = (bounds.w + pad * 2) / zoom;
  const viewH = (bounds.h + pad * 2) / zoom;
  const viewBox = `${cx - viewW / 2} ${cy - viewH / 2} ${viewW} ${viewH}`;

  const u = bounds.unit / Math.sqrt(zoom);

  const gridLines = useMemo(() => {
    const lines: { x1: number; y1: number; x2: number; y2: number }[] = [];
    const steps = 6;
    for (let i = 0; i <= steps; i++) {
      const gx = bounds.minX + (bounds.w * i) / steps;
      const gy = bounds.minY + (bounds.h * i) / steps;
      lines.push({ x1: gx, y1: bounds.minY - pad, x2: gx, y2: bounds.maxY + pad });
      lines.push({ x1: bounds.minX - pad, y1: gy, x2: bounds.maxX + pad, y2: gy });
    }
    return lines;
  }, [bounds, pad]);

  const selectedRoute =
    selectedRouteIndex !== null ? routes.find((r) => r.routeIndex === selectedRouteIndex) : undefined;

  return (
    <div className={`relative w-full overflow-hidden rounded-lg border border-zinc-800/80 bg-zinc-950 ${heightClass}`}>
      <svg
        viewBox={viewBox}
        preserveAspectRatio="xMidYMid meet"
        className="h-full w-full select-none"
        onClick={(e) => {
          if (e.target === e.currentTarget) onSelectRoute(null);
        }}
      >
        {/* Subtle Cartesian Grid */}
        <g stroke="#1b1b1b" strokeWidth={0.22 * u}>
          {gridLines.map((l, idx) => (
            <line key={idx} x1={l.x1} y1={l.y1} x2={l.x2} y2={l.y2} />
          ))}
        </g>

        {/* Routes */}
        <g>
          {routes.map((rt, idx) => {
            const dep = depotMap.get(rt.depotCode);
            if (!dep) return null;
            const pts = [
              dep,
              ...rt.customers.map((code) => customerMap.get(code)).filter(Boolean),
              dep,
            ] as Array<{ x: number; y: number }>;
            const pointsAttr = pts.map((p) => `${p.x},${mapY(p.y)}`).join(' ');
            const isSelected = selectedRouteIndex === rt.routeIndex;
            const dimmed = selectedRouteIndex !== null && !isSelected;
            const style = ROUTE_STYLES[idx % ROUTE_STYLES.length];

            return (
              <polyline
                key={rt.routeIndex}
                points={pointsAttr}
                fill="none"
                stroke={isSelected ? '#FFFFFF' : style.stroke}
                strokeWidth={isSelected ? 1.15 * u : 0.45 * u}
                strokeDasharray={isSelected ? undefined : style.dash}
                strokeLinejoin="round"
                strokeLinecap="round"
                opacity={dimmed ? 0.14 : isSelected ? 1 : 0.85}
                className="cursor-pointer transition-opacity duration-150"
                onClick={(e) => {
                  e.stopPropagation();
                  onSelectRoute(isSelected ? null : rt.routeIndex);
                }}
                onMouseEnter={() =>
                  setHoverInfo({
                    title: `Route ${rt.routeIndex} · ${rt.vehicleCode}`,
                    detail: `Depot ${rt.depotCode} · ${rt.customers.length} stops · Load ${rt.load}/${rt.vehicleCapacity}`,
                    sub: `Distance ${rt.distance.toFixed(2)} · Utilization ${rt.utilizationPct.toFixed(0)}%`,
                  })
                }
                onMouseLeave={() => setHoverInfo(null)}
              />
            );
          })}
        </g>

        {/* Customers */}
        <g>
          {customers.map((c) => {
            const inSelected = selectedRoute ? selectedRoute.customers.includes(c.code) : true;
            const r = Math.max(0.9, Math.min(2.1, 0.85 + Math.sqrt(Math.max(1, c.demand)) * 0.22)) * u;
            const py = mapY(c.y);
            return (
              <g
                key={c.id}
                opacity={selectedRoute && !inSelected ? 0.2 : 1}
                className="cursor-pointer"
                onMouseEnter={() =>
                  setHoverInfo({
                    title: `${c.code} · ${c.name}`,
                    detail: `Demand: ${c.demand} · Coords: (${c.x}, ${c.y})`,
                    sub:
                      c.eligibleDepots.length > 0
                        ? `Eligible depots: ${c.eligibleDepots.join(', ')}`
                        : 'Eligible depots: Any active depot',
                  })
                }
                onMouseLeave={() => setHoverInfo(null)}
              >
                <circle
                  cx={c.x}
                  cy={py}
                  r={r}
                  fill={inSelected && selectedRoute ? '#FFFFFF' : '#E5E5E5'}
                  stroke="#070707"
                  strokeWidth={0.35 * u}
                />
                {(zoom >= 1.4 || (selectedRoute && inSelected)) && (
                  <text
                    x={c.x + r + 0.6 * u}
                    y={py + 0.6 * u}
                    fill="#D4D4D4"
                    fontSize={2.1 * u}
                    fontFamily="JetBrains Mono, monospace"
                  >
                    {c.code}
                  </text>
                )}
              </g>
            );
          })}
        </g>

        {/* Stop sequence numbers when a single route is isolated */}
        {selectedRoute &&
          selectedRoute.stops.map((s, idx) => (
            <text
              key={s.code}
              x={s.x}
              y={mapY(s.y) - 2.4 * u}
              textAnchor="middle"
              fill="#FFFFFF"
              fontSize={2.2 * u}
              fontWeight={600}
              fontFamily="JetBrains Mono, monospace"
            >
              {idx + 1}
            </text>
          ))}

        {/* Depots (distinct crisp squares) */}
        <g>
          {depots.map((d) => {
            const size = 4.2 * u;
            const py = mapY(d.y);
            return (
              <g
                key={d.id}
                opacity={d.active ? 1 : 0.35}
                className="cursor-pointer"
                onMouseEnter={() =>
                  setHoverInfo({
                    title: `Depot ${d.code} · ${d.name}`,
                    detail: `${d.vehicles} vehicles · Capacity ${d.capacity}/vehicle`,
                    sub: `Coords: (${d.x}, ${d.y})${d.active ? '' : ' · Inactive'}`,
                  })
                }
                onMouseLeave={() => setHoverInfo(null)}
              >
                <rect
                  x={d.x - size / 2}
                  y={py - size / 2}
                  width={size}
                  height={size}
                  fill="#070707"
                  stroke="#FFFFFF"
                  strokeWidth={0.85 * u}
                />
                <rect
                  x={d.x - size / 5}
                  y={py - size / 5}
                  width={(size / 5) * 2}
                  height={(size / 5) * 2}
                  fill="#FFFFFF"
                />
                <text
                  x={d.x}
                  y={py - size * 0.78}
                  textAnchor="middle"
                  fill="#FFFFFF"
                  fontSize={2.6 * u}
                  fontWeight={600}
                  fontFamily="JetBrains Mono, monospace"
                >
                  {d.code}
                </text>
              </g>
            );
          })}
        </g>
      </svg>

      {/* Subtle zoom controls */}
      <div className="absolute right-3 top-3 flex flex-col overflow-hidden rounded-lg border border-zinc-800 bg-[#101013]">
        <button
          onClick={() => setZoom((z) => Math.min(4, Number((z * 1.25).toFixed(2))))}
          aria-label="Zoom in"
          className="flex h-8 w-8 items-center justify-center border-b border-zinc-800 text-zinc-300 transition hover:bg-zinc-800 hover:text-zinc-100"
        >
          <ZoomIn className="h-3.5 w-3.5" />
        </button>
        <button
          onClick={() => setZoom((z) => Math.max(0.6, Number((z / 1.25).toFixed(2))))}
          aria-label="Zoom out"
          className="flex h-8 w-8 items-center justify-center border-b border-zinc-800 text-zinc-300 transition hover:bg-zinc-800 hover:text-zinc-100"
        >
          <ZoomOut className="h-3.5 w-3.5" />
        </button>
        <button
          onClick={() => {
            setZoom(1);
            onSelectRoute(null);
          }}
          aria-label="Reset view"
          className="flex h-8 w-8 items-center justify-center text-zinc-300 transition hover:bg-zinc-800 hover:text-zinc-100"
        >
          <Maximize2 className="h-3.5 w-3.5" />
        </button>
      </div>

      {/* Hover readout */}
      {hoverInfo && (
        <div className="pointer-events-none absolute left-3 top-3 max-w-xs rounded-xl border border-zinc-800 bg-[#101013]/95 px-3 py-2 text-xs shadow-xl backdrop-blur">
          <div className="font-medium text-zinc-100">{hoverInfo.title}</div>
          <div className="mt-0.5 font-mono text-[11px] text-zinc-300">{hoverInfo.detail}</div>
          {hoverInfo.sub && <div className="mt-0.5 text-[11px] text-zinc-500">{hoverInfo.sub}</div>}
        </div>
      )}

      {/* Legend */}
      <div className="pointer-events-none absolute bottom-3 left-3 flex items-center gap-4 rounded-lg border border-zinc-800/80 bg-[#101013]/92 px-3 py-1.5 text-[11px] text-zinc-400 backdrop-blur">
        <span className="flex items-center gap-1.5">
          <span className="inline-block h-2.5 w-2.5 rounded-[2px] border border-zinc-100 bg-zinc-950" />
          Depot
        </span>
        <span className="flex items-center gap-1.5">
          <span className="inline-block h-2 w-2 rounded-full bg-zinc-200" />
          Stop
        </span>
        <span className="text-zinc-500">Planar grid</span>
      </div>
    </div>
  );
}
