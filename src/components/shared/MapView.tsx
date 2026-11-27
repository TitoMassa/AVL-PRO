import L from 'leaflet';
import React, { useEffect, useRef, useState } from 'react';
import type { Line, LiveUnitState, Ramal, RoutePoint, Stop } from '../../types/transit';
import { classifyPunctuality, formatDeviationMmSs } from '../../utils/time';

export type MapStyleId = 'dark' | 'streets' | 'satellite';

interface MapViewProps {
  center: RoutePoint;
  zoom?: number;
  styleId?: MapStyleId;
  allowStyleSwitch?: boolean;
  ramales?: Ramal[];
  lines?: Line[];
  highlightedRamalId?: string | null;
  units?: LiveUnitState[];
  selectedVehicleId?: string | null;
  followVehicleId?: string | null;
  selectedStopId?: string | null;
  userGpsPoint?: RoutePoint | null;
  userGpsAccuracyM?: number | null;
  showGeofences?: boolean;
  showHazards?: boolean;
  editorDraftPath?: RoutePoint[];
  editorDraftStops?: Stop[];
  onVehicleClick?: (vehicleId: string) => void;
  onStopClick?: (stop: Stop, ramalId: string) => void;
  onMapClick?: (point: RoutePoint) => void;
  className?: string;
}

const TILE_LAYERS: Record<MapStyleId, { url: string; attribution: string; label: string }> = {
  dark: {
    url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: '&copy; OpenStreetMap contributors',
    label: 'Oscuro',
  },
  streets: {
    url: 'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
    attribution: '&copy; OpenStreetMap contributors',
    label: 'Calles',
  },
  satellite: {
    url: 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}',
    attribution: '&copy; Esri World Imagery',
    label: 'Satélite',
  },
};

function getUnitStatusColor(unit: LiveUnitState, earlyTol = 60, lateTol = 120): string {
  if (unit.panicActive || unit.status === 'PANICO') return '#EF4444';
  if (unit.status === 'DESVIO') return '#F97316';
  const p = classifyPunctuality(unit.delaySec, earlyTol, lateTol);
  if (p === 'ADELANTADO') return '#0EA5E9';
  if (p === 'ATRASO_CRITICO') return '#EF4444';
  if (p === 'ATRASADO') return '#F59E0B';
  return '#10B981';
}

function buildBusIcon(unit: LiveUnitState, lineCode: string, color: string, isSelected: boolean): L.DivIcon {
  const pulse = unit.panicActive ? 'bus-marker--panic' : '';
  const sel = isSelected ? 'bus-marker--selected' : '';
  return L.divIcon({
    className: 'bus-marker-wrapper',
    iconSize: [44, 44],
    iconAnchor: [22, 22],
    html: `
      <div class="bus-marker ${pulse} ${sel}" style="--marker-color:${color}">
        <div class="bus-marker__arrow" style="transform: rotate(${Math.round(unit.heading)}deg)">
          <svg width="26" height="26" viewBox="0 0 26 26" fill="none">
            <path d="M13 2L22 22L13 17.5L4 22L13 2Z" fill="${color}" stroke="#081018" stroke-width="2" stroke-linejoin="round"/>
          </svg>
        </div>
        <div class="bus-marker__tag">
          <span class="bus-marker__line">${lineCode}</span>
          <span class="bus-marker__int">#${unit.interno}</span>
        </div>
      </div>
    `,
  });
}

function buildStopIcon(stop: Stop, color: string, isSelected: boolean): L.DivIcon {
  const cls = stop.isControlPoint ? 'stop-pin stop-pin--control' : 'stop-pin';
  const sel = isSelected ? 'stop-pin--selected' : '';
  return L.divIcon({
    className: 'stop-pin-wrapper',
    iconSize: [22, 22],
    iconAnchor: [11, 11],
    html: `<div class="${cls} ${sel}" style="--stop-color:${color}" title="${stop.code} · ${stop.name}">
      ${stop.isControlPoint ? '<span>PC</span>' : ''}
    </div>`,
  });
}

export const MapView: React.FC<MapViewProps> = ({
  center,
  zoom = 13,
  styleId = 'dark',
  allowStyleSwitch = true,
  ramales = [],
  lines = [],
  highlightedRamalId = null,
  units = [],
  selectedVehicleId = null,
  followVehicleId = null,
  selectedStopId = null,
  userGpsPoint = null,
  userGpsAccuracyM = null,
  showGeofences = false,
  showHazards = true,
  editorDraftPath,
  editorDraftStops,
  onVehicleClick,
  onStopClick,
  onMapClick,
  className = '',
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const tileLayerRef = useRef<L.TileLayer | null>(null);
  const routesLayerRef = useRef<L.LayerGroup | null>(null);
  const stopsLayerRef = useRef<L.LayerGroup | null>(null);
  const unitsLayerRef = useRef<L.LayerGroup | null>(null);
  const userLayerRef = useRef<L.LayerGroup | null>(null);
  const editorLayerRef = useRef<L.LayerGroup | null>(null);

  const onMapClickRef = useRef(onMapClick);
  onMapClickRef.current = onMapClick;
  const onVehicleClickRef = useRef(onVehicleClick);
  onVehicleClickRef.current = onVehicleClick;
  const onStopClickRef = useRef(onStopClick);
  onStopClickRef.current = onStopClick;

  const [activeStyle, setActiveStyle] = useState<MapStyleId>(styleId);

  useEffect(() => {
    setActiveStyle(styleId);
  }, [styleId]);

  // Initialize Leaflet map once
  useEffect(() => {
    if (!containerRef.current || mapRef.current) return;

    const map = L.map(containerRef.current, {
      center: [center.lat, center.lng],
      zoom,
      zoomControl: false,
      attributionControl: true,
    });

    L.control.zoom({ position: 'bottomright' }).addTo(map);

    routesLayerRef.current = L.layerGroup().addTo(map);
    stopsLayerRef.current = L.layerGroup().addTo(map);
    editorLayerRef.current = L.layerGroup().addTo(map);
    userLayerRef.current = L.layerGroup().addTo(map);
    unitsLayerRef.current = L.layerGroup().addTo(map);

    map.on('click', (e: L.LeafletMouseEvent) => {
      onMapClickRef.current?.({ lat: +e.latlng.lat.toFixed(6), lng: +e.latlng.lng.toFixed(6) });
    });

    mapRef.current = map;

    const resizeObs = new ResizeObserver(() => {
      map.invalidateSize();
    });
    resizeObs.observe(containerRef.current);

    return () => {
      resizeObs.disconnect();
      map.remove();
      mapRef.current = null;
    };
  }, []);

  // Update tile layer when style changes
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (tileLayerRef.current) {
      map.removeLayer(tileLayerRef.current);
    }
    const cfg = TILE_LAYERS[activeStyle];
    tileLayerRef.current = L.tileLayer(cfg.url, {
      attribution: cfg.attribution,
      maxZoom: 19,
    }).addTo(map);
  }, [activeStyle]);

  // Recenter smoothly when explicit center changes (and not following a moving vehicle)
  const prevCenterRef = useRef<string>(`${center.lat.toFixed(4)},${center.lng.toFixed(4)}`);
  useEffect(() => {
    const map = mapRef.current;
    if (!map || followVehicleId) return;
    const key = `${center.lat.toFixed(4)},${center.lng.toFixed(4)}`;
    if (key !== prevCenterRef.current) {
      prevCenterRef.current = key;
      map.panTo([center.lat, center.lng], { animate: true, duration: 0.6 });
    }
  }, [center.lat, center.lng, followVehicleId]);

  // Render routes, stops, geofences & hazard POIs
  useEffect(() => {
    const routesLayer = routesLayerRef.current;
    const stopsLayer = stopsLayerRef.current;
    if (!routesLayer || !stopsLayer) return;

    routesLayer.clearLayers();
    stopsLayer.clearLayers();

    for (const ramal of ramales) {
      if (ramal.path.length < 2) continue;
      const isHighlighted = !highlightedRamalId || highlightedRamalId === ramal.id;
      const latlngs = ramal.path.map((p) => [p.lat, p.lng] as [number, number]);

      L.polyline(latlngs, {
        color: ramal.color,
        weight: isHighlighted ? 5 : 2.5,
        opacity: isHighlighted ? 0.88 : 0.25,
        dashArray: ramal.direction === 'VUELTA' ? '8 6' : undefined,
      }).addTo(routesLayer);

      if (isHighlighted) {
        for (const stop of ramal.stops) {
          if (showGeofences && stop.isControlPoint) {
            L.circle([stop.lat, stop.lng], {
              radius: stop.geofenceRadiusM,
              color: ramal.color,
              fillColor: ramal.color,
              fillOpacity: 0.12,
              weight: 1.5,
              dashArray: '4 4',
            }).addTo(stopsLayer);
          }

          const marker = L.marker([stop.lat, stop.lng], {
            icon: buildStopIcon(stop, ramal.color, selectedStopId === stop.id),
          }).addTo(stopsLayer);

          marker.bindTooltip(
            `<strong>${stop.code} · ${stop.name}</strong><br/>${stop.intersection}${
              stop.isControlPoint ? ' · <em>Punto de Control</em>' : ''
            }`,
            { direction: 'top', offset: [0, -10] }
          );

          marker.on('click', () => {
            onStopClickRef.current?.(stop, ramal.id);
          });
        }

        if (showHazards) {
          for (const haz of ramal.hazards) {
            L.circle([haz.lat, haz.lng], {
              radius: haz.alertRadiusM,
              color: '#F59E0B',
              fillColor: '#F59E0B',
              fillOpacity: 0.08,
              weight: 1,
              dashArray: '3 5',
            }).addTo(stopsLayer);

            L.marker([haz.lat, haz.lng], {
              icon: L.divIcon({
                className: 'hazard-pin-wrapper',
                iconSize: [24, 24],
                iconAnchor: [12, 12],
                html: `<div class="hazard-pin" title="${haz.name}">!</div>`,
              }),
            })
              .bindTooltip(`<strong>⚠ ${haz.name}</strong><br/>Radio alerta: ${haz.alertRadiusM} m`, {
                direction: 'top',
              })
              .addTo(stopsLayer);
          }
        }
      }
    }
  }, [ramales, highlightedRamalId, selectedStopId, showGeofences, showHazards]);

  // Render route editor draft overlay
  useEffect(() => {
    const layer = editorLayerRef.current;
    if (!layer) return;
    layer.clearLayers();

    if (editorDraftPath && editorDraftPath.length > 0) {
      if (editorDraftPath.length >= 2) {
        L.polyline(
          editorDraftPath.map((p) => [p.lat, p.lng] as [number, number]),
          {
            color: '#22D3EE',
            weight: 4,
            dashArray: '6 6',
          }
        ).addTo(layer);
      }
      editorDraftPath.forEach((pt, idx) => {
        L.circleMarker([pt.lat, pt.lng], {
          radius: 5,
          color: '#081018',
          fillColor: '#22D3EE',
          fillOpacity: 1,
          weight: 2,
        })
          .bindTooltip(`Vértice #${idx + 1}`)
          .addTo(layer);
      });
    }

    if (editorDraftStops) {
      editorDraftStops.forEach((s) => {
        L.circle([s.lat, s.lng], {
          radius: s.geofenceRadiusM,
          color: s.isControlPoint ? '#F59E0B' : '#10B981',
          fillOpacity: 0.14,
          weight: 1.5,
        }).addTo(layer);
        L.marker([s.lat, s.lng], {
          icon: buildStopIcon(s, s.isControlPoint ? '#F59E0B' : '#10B981', true),
        })
          .bindTooltip(`${s.code} · ${s.name}`)
          .addTo(layer);
      });
    }
  }, [editorDraftPath, editorDraftStops]);

  // Render live vehicles & follow mode
  useEffect(() => {
    const unitsLayer = unitsLayerRef.current;
    const map = mapRef.current;
    if (!unitsLayer || !map) return;

    unitsLayer.clearLayers();

    for (const unit of units) {
      const ramal = ramales.find((r) => r.id === unit.ramalId);
      const line = lines.find((l) => l.id === unit.lineId);
      const color = getUnitStatusColor(unit, ramal?.earlyToleranceSec, ramal?.lateToleranceSec);
      const isSelected = selectedVehicleId === unit.vehicleId;

      const marker = L.marker([unit.lat, unit.lng], {
        icon: buildBusIcon(unit, line?.code ?? '?', color, isSelected),
        zIndexOffset: isSelected ? 900 : unit.panicActive ? 1000 : 500,
      }).addTo(unitsLayer);

      const sign = unit.delaySec > 0 ? `+${formatDeviationMmSs(unit.delaySec)} atraso` : `-${formatDeviationMmSs(unit.delaySec)} adelanto`;
      marker.bindTooltip(
        `<strong>Línea ${line?.code ?? '?'} · Interno #${unit.interno}</strong><br/>` +
          `${unit.speedKmh} km/h · ${sign}<br/>` +
          `Pasajeros: ${unit.passengersOnBoard} · ${unit.gpsSource === 'GPS_REAL' ? 'GPS Celular' : 'AVL'}`,
        { direction: 'top', offset: [0, -18] }
      );

      marker.on('click', () => {
        onVehicleClickRef.current?.(unit.vehicleId);
      });

      if (followVehicleId && followVehicleId === unit.vehicleId) {
        map.panTo([unit.lat, unit.lng], { animate: true, duration: 0.5 });
      }
    }
  }, [units, ramales, lines, selectedVehicleId, followVehicleId]);

  // Render real mobile GPS position marker
  useEffect(() => {
    const layer = userLayerRef.current;
    if (!layer) return;
    layer.clearLayers();

    if (userGpsPoint) {
      if (userGpsAccuracyM && userGpsAccuracyM < 400) {
        L.circle([userGpsPoint.lat, userGpsPoint.lng], {
          radius: userGpsAccuracyM,
          color: '#38BDF8',
          fillColor: '#38BDF8',
          fillOpacity: 0.14,
          weight: 1,
        }).addTo(layer);
      }
      L.circleMarker([userGpsPoint.lat, userGpsPoint.lng], {
        radius: 7,
        color: '#FFFFFF',
        fillColor: '#0284C7',
        fillOpacity: 1,
        weight: 3,
      })
        .bindTooltip('Mi ubicación GPS')
        .addTo(layer);
    }
  }, [userGpsPoint, userGpsAccuracyM]);

  return (
    <div className={`map-shell ${activeStyle === 'dark' ? 'map-shell--dark' : ''} ${className}`}>
      <div ref={containerRef} className="map-shell__canvas" />
      {allowStyleSwitch && (
        <div className="map-style-switcher" role="group" aria-label="Tipo de mapa">
          {(['dark', 'streets', 'satellite'] as MapStyleId[]).map((id) => (
            <button
              key={id}
              type="button"
              className={`map-style-btn ${activeStyle === id ? 'map-style-btn--active' : ''}`}
              onClick={() => setActiveStyle(id)}
            >
              {TILE_LAYERS[id].label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
};
