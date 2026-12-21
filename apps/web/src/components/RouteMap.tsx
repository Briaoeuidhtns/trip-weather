import { useEffect, useRef } from 'react';
import L from 'leaflet';
import 'leaflet/dist/leaflet.css';
import { Maximize2 } from 'lucide-react';
import {
  colorForMapLayer,
  formatTemp,
  formatTime,
  getMapLayerLegend,
  type MapLayer,
  type RouteWeather,
  type UnitSystem,
} from '@trip-weather/core';

type RouteMapProps = {
  route: RouteWeather;
  selectedIndex: number;
  onSelectIndex: (index: number) => void;
  layer: MapLayer;
  onChangeLayer: (layer: MapLayer) => void;
  units: UnitSystem;
  fullHeight?: boolean;
  showLegend?: boolean;
  onExpand?: () => void;
};

const LAYER_OPTIONS: Array<{ id: MapLayer; label: string }> = [
  { id: 'temp', label: 'Temp' },
  { id: 'precip', label: 'Rain' },
  { id: 'glare', label: 'Glare' },
  { id: 'wind', label: 'Wind' },
];

export function RouteMap({
  route,
  selectedIndex,
  onSelectIndex,
  layer,
  onChangeLayer,
  units,
  fullHeight = false,
  showLegend = false,
  onExpand,
}: RouteMapProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const overlayGroupRef = useRef<L.LayerGroup | null>(null);
  const lastRouteKeyRef = useRef<string>('');
  const legend = getMapLayerLegend(layer, units);

  // Initialize Leaflet map once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      zoomControl: true,
      scrollWheelZoom: fullHeight,
      attributionControl: true,
    });

    L.tileLayer('https://tile.openstreetmap.org/{z}/{x}/{y}.png', {
      attribution: '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap contributors</a>',
      maxZoom: 18,
    }).addTo(map);

    mapRef.current = map;
    overlayGroupRef.current = L.layerGroup().addTo(map);

    return () => {
      map.remove();
      mapRef.current = null;
      overlayGroupRef.current = null;
      lastRouteKeyRef.current = '';
    };
  }, []);

  // Draw color-coded weather route segments & interactive stop pins
  useEffect(() => {
    const map = mapRef.current;
    const group = overlayGroupRef.current;
    if (!map || !group) return;

    group.clearLayers();

    const latLngs = route.geometry.map((c) => [c.lat, c.lon] as [number, number]);
    if (latLngs.length >= 2) {
      L.polyline(latLngs, {
        color: '#0F1E2E',
        weight: 8,
        opacity: 0.16,
        lineCap: 'round',
      }).addTo(group);

      // Partition geometry evenly across weather points so each segment carries its weather color
      const segments = route.points.length;
      for (let i = 0; i < latLngs.length - 1; i += 1) {
        const pointIdx = Math.min(
          segments - 1,
          Math.floor((i / Math.max(1, latLngs.length - 1)) * segments),
        );
        const color = colorForMapLayer(route.points[pointIdx], layer);
        L.polyline([latLngs[i], latLngs[i + 1]], {
          color,
          weight: 5,
          opacity: 0.95,
          lineCap: 'round',
        }).addTo(group);
      }
    }

    // Stop markers
    route.points.forEach((point, idx) => {
      const isSelected = idx === selectedIndex;
      const color = colorForMapLayer(point, layer);
      const marker = L.circleMarker([point.lat, point.lon], {
        radius: isSelected ? 9 : idx === 0 || idx === route.points.length - 1 ? 7 : 5,
        color: '#FFFFFF',
        weight: isSelected ? 3 : 2,
        fillColor: isSelected ? '#0F1E2E' : color,
        fillOpacity: 1,
      });

      marker.bindTooltip(
        `${point.label} · ${formatTime(point.eta)} · ${formatTemp(point.temperature, units)}`,
        { direction: 'top', offset: [0, -8] },
      );
      marker.on('click', () => onSelectIndex(idx));
      marker.addTo(group);
    });

    const routeKey = `${route.fromCoord.lat},${route.fromCoord.lon}-${route.toCoord.lat},${route.toCoord.lon}`;
    if (latLngs.length >= 2 && lastRouteKeyRef.current !== routeKey) {
      lastRouteKeyRef.current = routeKey;
      map.fitBounds(L.latLngBounds(latLngs), { padding: [28, 28] });
    }
  }, [layer, onSelectIndex, route, selectedIndex, units]);

  return (
    <article className={`card map-card${fullHeight ? ' is-full-height' : ''}`}>
      <div className="card-header">
        <div>
          <h3>Route map</h3>
          <p className="card-sub">Colored by {layer} along each stretch</p>
        </div>
        <div className="card-header-actions">
          <div className="pill-toggle" role="tablist" aria-label="Map weather layer">
            {LAYER_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                role="tab"
                aria-selected={layer === opt.id}
                className={`pill-toggle-btn${layer === opt.id ? ' is-active' : ''}`}
                onClick={() => onChangeLayer(opt.id)}
              >
                {opt.label}
              </button>
            ))}
          </div>
          {onExpand ? (
            <button type="button" className="expand-pill-btn" onClick={onExpand}>
              <Maximize2 size={13} />
              <span>Expand</span>
            </button>
          ) : null}
        </div>
      </div>
      <div ref={containerRef} className={`leaflet-host${fullHeight ? ' is-tall' : ''}`} />
      {showLegend ? (
        <div className="map-legend-bar" aria-label={`${legend.title} legend`}>
          <span className="map-legend-title">{legend.title}</span>
          <div className="map-legend-stops">
            {legend.stops.map((stop) => (
              <span key={stop.label} className="map-legend-item">
                <span className="map-legend-swatch" style={{ background: stop.color }} />
                <span className="mono">{stop.label}</span>
              </span>
            ))}
          </div>
        </div>
      ) : null}
    </article>
  );
}
