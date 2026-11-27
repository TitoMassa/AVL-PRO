import {
  Accessibility,
  Bell,
  BellRing,
  BusFront,
  Compass,
  MapPin,
  Monitor,
  Navigation,
  Search,
  Snowflake,
  Star,
  Users,
  Volume2,
  X,
} from 'lucide-react';
import React, { useMemo, useState } from 'react';
import { useTransit } from '../../store/TransitContext';
import type { RoutePoint, Stop } from '../../types/transit';
import { speakEfiAudio } from '../../utils/audio';
import { formatDistance, haversineDistanceM } from '../../utils/geo';
import { formatClockHms } from '../../utils/time';
import { LedSignboard } from '../shared/LedSignboard';
import { MapView } from '../shared/MapView';

type ClTab = 'arribos' | 'cercanas' | 'recorridos' | 'favoritas' | 'totem';

interface IndexedStop {
  stop: Stop;
  ramalId: string;
  ramalName: string;
  banderaLabel: string;
  direction: 'IDA' | 'VUELTA';
  lineId: string;
  lineCode: string;
  lineColor: string;
}

export const CuandoLlegaApp: React.FC = () => {
  const {
    snapshot,
    liveUnits,
    realGps,
    arrivalAlarms,
    clockNowMs,
    getArrivalsForStop,
    toggleFavoriteStop,
    toggleArrivalAlarm,
    dismissArrivalAlarm,
    requestSingleUserGps,
  } = useTransit();

  const [activeTab, setActiveTab] = useState<ClTab>('arribos');
  const [searchQuery, setSearchQuery] = useState('');
  const [selectedLineId, setSelectedLineId] = useState<string>(snapshot.lines[0]?.id ?? '');
  const [selectedRamalId, setSelectedRamalId] = useState<string>(snapshot.ramales[0]?.id ?? '');
  const [selectedStopId, setSelectedStopId] = useState<string>(
    snapshot.ramales[0]?.stops[2]?.id ?? snapshot.ramales[0]?.stops[0]?.id ?? ''
  );
  const [trackedVehicleId, setTrackedVehicleId] = useState<string | null>(null);
  const [userPos, setUserPos] = useState<RoutePoint | null>(() =>
    realGps.lat !== null && realGps.lng !== null ? { lat: realGps.lat, lng: realGps.lng } : null
  );
  const [locating, setLocating] = useState(false);

  // Flatten all stops across all ramales for fast search and proximity ranking
  const allIndexedStops = useMemo<IndexedStop[]>(() => {
    const out: IndexedStop[] = [];
    for (const ramal of snapshot.ramales) {
      const line = snapshot.lines.find((l) => l.id === ramal.lineId);
      if (!line) continue;
      for (const stop of ramal.stops) {
        out.push({
          stop,
          ramalId: ramal.id,
          ramalName: ramal.name,
          banderaLabel: ramal.banderaLabel,
          direction: ramal.direction,
          lineId: line.id,
          lineCode: line.code,
          lineColor: line.color,
        });
      }
    }
    return out;
  }, [snapshot.ramales, snapshot.lines]);

  const currentRamal = useMemo(
    () => snapshot.ramales.find((r) => r.id === selectedRamalId) ?? snapshot.ramales[0],
    [snapshot.ramales, selectedRamalId]
  );

  const currentLine = useMemo(
    () => snapshot.lines.find((l) => l.id === (currentRamal?.lineId ?? selectedLineId)) ?? snapshot.lines[0],
    [snapshot.lines, currentRamal?.lineId, selectedLineId]
  );

  const currentStop = useMemo(() => {
    const found = allIndexedStops.find((s) => s.stop.id === selectedStopId);
    return found ?? allIndexedStops[0] ?? null;
  }, [allIndexedStops, selectedStopId]);

  const searchResults = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    if (!q) return [];
    return allIndexedStops
      .filter(
        (item) =>
          item.stop.name.toLowerCase().includes(q) ||
          item.stop.intersection.toLowerCase().includes(q) ||
          item.stop.code.toLowerCase().includes(q) ||
          item.lineCode.toLowerCase().includes(q)
      )
      .slice(0, 12);
  }, [allIndexedStops, searchQuery]);

  const nearbyStops = useMemo(() => {
    const refPt = userPos ?? { lat: snapshot.centerLat, lng: snapshot.centerLng };
    return allIndexedStops
      .map((item) => ({
        ...item,
        walkDistM: Math.round(haversineDistanceM(refPt, item.stop)),
      }))
      .sort((a, b) => a.walkDistM - b.walkDistM)
      .slice(0, 14);
  }, [allIndexedStops, userPos, snapshot.centerLat, snapshot.centerLng]);

  const liveArrivals = useMemo(
    () => (currentStop ? getArrivalsForStop(currentStop.stop.id) : []),
    [currentStop, getArrivalsForStop]
  );

  const isCurrentFavorite = useMemo(
    () => (currentStop ? snapshot.favorites.some((f) => f.stopId === currentStop.stop.id) : false),
    [snapshot.favorites, currentStop]
  );

  const handleLocateMe = async () => {
    setLocating(true);
    const pt = await requestSingleUserGps();
    if (pt) setUserPos(pt);
    setLocating(false);
  };

  const handleSelectIndexedStop = (item: IndexedStop) => {
    setSelectedLineId(item.lineId);
    setSelectedRamalId(item.ramalId);
    setSelectedStopId(item.stop.id);
    setTrackedVehicleId(null);
    setSearchQuery('');
    setActiveTab('arribos');
  };

  const handleSpeakArrivals = () => {
    if (!currentStop) return;
    if (liveArrivals.length === 0) {
      speakEfiAudio(`Sin arribos próximos registrados para parada ${currentStop.stop.name}.`, true);
      return;
    }
    const summary = liveArrivals
      .slice(0, 3)
      .map(
        (a) =>
          `Línea ${a.lineCode}, ${a.banderaLabel}, ${
            a.etaMinutes <= 1 ? 'arribando en menos de un minuto' : `en ${a.etaMinutes} minutos`
          }`
      )
      .join('. ');
    speakEfiAudio(`Próximos arribos en parada ${currentStop.stop.name}. ${summary}.`, true);
  };

  const triggeredAlarms = arrivalAlarms.filter((a) => a.triggered);

  return (
    <div className="cl-app">
      {/* Triggered Arrival Alarm Banner */}
      {triggeredAlarms.map((al) => (
        <div key={`${al.stopId}-${al.lineId}`} className="cl-alarm-banner">
          <BellRing size={18} />
          <span>
            <strong>¡Tu colectivo está llegando!</strong> Línea {al.lineCode} arribando a {al.stopName}.
          </span>
          <button type="button" className="btn-icon-plain" onClick={() => dismissArrivalAlarm(al.stopId, al.lineId)}>
            <X size={16} />
          </button>
        </div>
      ))}

      {/* Top Passenger Header */}
      <div className="cl-hero-bar">
        <div>
          <span className="cl-eyebrow">SMART MOVE PRO · MOVILIDAD URBANA</span>
          <h1 className="cl-title">¿Cuándo Llega? · ¿Cuándo Pasa?</h1>
        </div>

        <nav className="cl-tabs" aria-label="Navegación Cuándo Llega">
          <button
            type="button"
            className={`cl-tab ${activeTab === 'arribos' ? 'cl-tab--active' : ''}`}
            onClick={() => setActiveTab('arribos')}
          >
            <BusFront size={16} />
            <span>Arribos</span>
          </button>
          <button
            type="button"
            className={`cl-tab ${activeTab === 'cercanas' ? 'cl-tab--active' : ''}`}
            onClick={() => setActiveTab('cercanas')}
          >
            <MapPin size={16} />
            <span>Cercanas GPS</span>
          </button>
          <button
            type="button"
            className={`cl-tab ${activeTab === 'recorridos' ? 'cl-tab--active' : ''}`}
            onClick={() => setActiveTab('recorridos')}
          >
            <Navigation size={16} />
            <span>Líneas</span>
          </button>
          <button
            type="button"
            className={`cl-tab ${activeTab === 'favoritas' ? 'cl-tab--active' : ''}`}
            onClick={() => setActiveTab('favoritas')}
          >
            <Star size={16} />
            <span>Favoritas ({snapshot.favorites.length})</span>
          </button>
          <button
            type="button"
            className={`cl-tab ${activeTab === 'totem' ? 'cl-tab--active' : ''}`}
            onClick={() => setActiveTab('totem')}
          >
            <Monitor size={16} />
            <span>Cartel LED</span>
          </button>
        </nav>
      </div>

      {/* 1. ARRIBOS EN TIEMPO REAL */}
      {activeTab === 'arribos' && (
        <div className="cl-split">
          <div className="cl-left-col">
            {/* Quick Stop Search */}
            <div className="cl-card">
              <div className="cl-search-wrap">
                <Search size={17} />
                <input
                  id="cl-stop-search"
                  type="text"
                  placeholder="Buscar por código de parada (P-106), calle, intersección o línea..."
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                />
                {searchQuery && (
                  <button type="button" className="btn-icon-plain" onClick={() => setSearchQuery('')}>
                    <X size={15} />
                  </button>
                )}
              </div>

              {searchResults.length > 0 && (
                <div className="cl-search-results">
                  {searchResults.map((item) => (
                    <button
                      key={`${item.ramalId}-${item.stop.id}`}
                      type="button"
                      className="cl-search-item"
                      onClick={() => handleSelectIndexedStop(item)}
                    >
                      <span className="line-badge" style={{ background: item.lineColor }}>
                        {item.lineCode}
                      </span>
                      <div>
                        <strong>
                          {item.stop.code} · {item.stop.name}
                        </strong>
                        <span>
                          {item.stop.intersection} ({item.banderaLabel})
                        </span>
                      </div>
                    </button>
                  ))}
                </div>
              )}

              {/* Classic EFISAT 3-Step Selector: Línea -> Ramal -> Parada */}
              <div className="cl-selector-grid">
                <label className="cl-field">
                  <span>1. Línea</span>
                  <select
                    value={currentLine?.id ?? ''}
                    onChange={(e) => {
                      const nextL = e.target.value;
                      setSelectedLineId(nextL);
                      const firstR = snapshot.ramales.find((r) => r.lineId === nextL);
                      if (firstR) {
                        setSelectedRamalId(firstR.id);
                        if (firstR.stops[0]) setSelectedStopId(firstR.stops[0].id);
                      }
                    }}
                  >
                    {snapshot.lines.map((l) => (
                      <option key={l.id} value={l.id}>
                        {l.name.toLowerCase().includes(l.code.toLowerCase()) ? l.name : `Línea ${l.code} · ${l.name}`}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="cl-field">
                  <span>2. Bandera / Sentido</span>
                  <select
                    value={currentRamal?.id ?? ''}
                    onChange={(e) => {
                      const nextR = snapshot.ramales.find((r) => r.id === e.target.value);
                      if (nextR) {
                        setSelectedRamalId(nextR.id);
                        if (nextR.stops[0]) setSelectedStopId(nextR.stops[0].id);
                      }
                    }}
                  >
                    {snapshot.ramales
                      .filter((r) => r.lineId === currentLine?.id)
                      .map((r) => (
                        <option key={r.id} value={r.id}>
                          {r.direction} · {r.banderaLabel}
                        </option>
                      ))}
                  </select>
                </label>

                <label className="cl-field">
                  <span>3. Parada</span>
                  <select
                    value={currentStop?.stop.id ?? ''}
                    onChange={(e) => {
                      setSelectedStopId(e.target.value);
                      setTrackedVehicleId(null);
                    }}
                  >
                    {currentRamal?.stops.map((st) => (
                      <option key={st.id} value={st.id}>
                        {st.code} · {st.name} ({st.intersection})
                      </option>
                    ))}
                  </select>
                </label>
              </div>
            </div>

            {/* Selected Stop Header & Arrival Predictions */}
            {currentStop && (
              <div className="cl-card">
                <div className="cl-stop-header">
                  <div>
                    <div className="cl-stop-code mono">{currentStop.stop.code}</div>
                    <h2>{currentStop.stop.name}</h2>
                    <p>{currentStop.stop.intersection}</p>
                  </div>

                  <div className="cl-stop-actions">
                    <button
                      type="button"
                      className="cl-icon-btn"
                      title="Leer arribos por voz"
                      onClick={handleSpeakArrivals}
                    >
                      <Volume2 size={17} />
                    </button>
                    <button
                      type="button"
                      className={`cl-icon-btn ${isCurrentFavorite ? 'cl-icon-btn--star' : ''}`}
                      title="Guardar parada favorita"
                      onClick={() =>
                        toggleFavoriteStop(
                          currentStop.stop.id,
                          currentStop.ramalId,
                          currentStop.lineId,
                          currentStop.stop.name
                        )
                      }
                    >
                      <Star size={17} fill={isCurrentFavorite ? 'currentColor' : 'none'} />
                    </button>
                  </div>
                </div>

                <div className="cl-arrivals-list">
                  {liveArrivals.length === 0 ? (
                    <div className="cl-empty">
                      No hay unidades aproximándose a esta parada en este momento.
                    </div>
                  ) : (
                    liveArrivals.map((arr, idx) => {
                      const hasAlarm = arrivalAlarms.some(
                        (a) => a.stopId === arr.stopId && a.lineId === arr.lineId && a.active
                      );
                      const isTracked = trackedVehicleId && trackedVehicleId === arr.unitVehicleId;

                      return (
                        <div
                          key={`${arr.lineId}-${arr.unitVehicleId ?? arr.scheduledTimeLabel}-${idx}`}
                          className={`cl-arrival-card ${isTracked ? 'cl-arrival-card--tracked' : ''}`}
                        >
                          <div className="cl-arrival-card__left">
                            <span className="cl-line-pill" style={{ background: arr.lineColor }}>
                              {arr.lineCode}
                            </span>
                            <div>
                              <div className="cl-arrival-bandera">{arr.banderaLabel}</div>
                              <div className="cl-arrival-meta">
                                {arr.isLiveGps ? (
                                  <span className="cl-gps-tag">
                                    ● GPS Satelital · Int. #{arr.interno} · {formatDistance(arr.distanceMeters)}
                                  </span>
                                ) : (
                                  <span className="cl-sched-tag">
                                    Horario programado · {arr.scheduledTimeLabel}
                                  </span>
                                )}
                              </div>

                              <div className="cl-amenities">
                                {arr.lowFloor && (
                                  <span className="cl-amenity" title="Piso bajo accesible">
                                    <Accessibility size={13} /> Accesible
                                  </span>
                                )}
                                {arr.airConditioning && (
                                  <span className="cl-amenity" title="Aire acondicionado">
                                    <Snowflake size={13} /> A/A
                                  </span>
                                )}
                                {arr.isLiveGps && (
                                  <span className={`cl-occupancy cl-occupancy--${arr.occupancyLevel.toLowerCase()}`}>
                                    <Users size={12} /> Ocupación {arr.occupancyLevel.toLowerCase()}
                                  </span>
                                )}
                              </div>
                            </div>
                          </div>

                          <div className="cl-arrival-card__right">
                            <div
                              className={`cl-eta-badge mono ${
                                arr.etaMinutes <= 1
                                  ? 'cl-eta-badge--now'
                                  : arr.etaMinutes <= 5
                                    ? 'cl-eta-badge--soon'
                                    : ''
                              }`}
                            >
                              {arr.etaMinutes <= 1 ? (
                                <>
                                  <strong>ARRIBANDO</strong>
                                  <span>&lt; 1 min</span>
                                </>
                              ) : (
                                <>
                                  <strong>{arr.etaMinutes}</strong>
                                  <span>min</span>
                                </>
                              )}
                            </div>

                            <div className="cl-arrival-btns">
                              {arr.unitVehicleId && (
                                <button
                                  type="button"
                                  className={`cl-mini-btn ${isTracked ? 'cl-mini-btn--active' : ''}`}
                                  onClick={() =>
                                    setTrackedVehicleId(isTracked ? null : arr.unitVehicleId ?? null)
                                  }
                                >
                                  Ver bus
                                </button>
                              )}
                              <button
                                type="button"
                                className={`cl-mini-btn ${hasAlarm ? 'cl-mini-btn--alarm' : ''}`}
                                title="Avisarme cuando falten 2 minutos"
                                onClick={() =>
                                  toggleArrivalAlarm(
                                    arr.stopId,
                                    arr.lineId,
                                    currentStop.stop.name,
                                    arr.lineCode,
                                    2
                                  )
                                }
                              >
                                <Bell size={12} /> {hasAlarm ? 'Aviso ON' : 'Avisar'}
                              </button>
                            </div>
                          </div>
                        </div>
                      );
                    })
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Live Passenger Map */}
          <div className="cl-map-col">
            <MapView
              center={
                currentStop
                  ? { lat: currentStop.stop.lat, lng: currentStop.stop.lng }
                  : { lat: snapshot.centerLat, lng: snapshot.centerLng }
              }
              zoom={14}
              styleId="streets"
              ramales={currentRamal ? [currentRamal] : snapshot.ramales}
              lines={snapshot.lines}
              highlightedRamalId={currentRamal?.id ?? null}
              units={liveUnits.filter((u) => !currentRamal || u.ramalId === currentRamal.id)}
              selectedStopId={currentStop?.stop.id ?? null}
              selectedVehicleId={trackedVehicleId}
              followVehicleId={trackedVehicleId}
              userGpsPoint={userPos}
              showGeofences={false}
              showHazards={false}
              onStopClick={(st, rId) => {
                setSelectedRamalId(rId);
                setSelectedStopId(st.id);
              }}
              onVehicleClick={(vid) => setTrackedVehicleId(vid)}
            />
          </div>
        </div>
      )}

      {/* 2. PARADAS CERCANAS POR GPS DEL CELULAR */}
      {activeTab === 'cercanas' && (
        <div className="cl-split">
          <div className="cl-left-col">
            <div className="cl-card">
              <div className="cl-stop-header">
                <div>
                  <h2>Paradas Cercanas a tu Ubicación</h2>
                  <p>
                    {userPos
                      ? `GPS activo (${userPos.lat.toFixed(4)}, ${userPos.lng.toFixed(4)})`
                      : 'Usando centro de ciudad · Tocá "Ubicarme con GPS" para distancia real'}
                  </p>
                </div>
                <button type="button" className="btn btn--sm btn--primary" onClick={handleLocateMe}>
                  <Compass size={15} /> {locating ? 'Buscando...' : 'Ubicarme con GPS'}
                </button>
              </div>

              <div className="cl-nearby-list">
                {nearbyStops.map((item) => {
                  const next = getArrivalsForStop(item.stop.id, item.lineId)[0];
                  const walkMin = Math.max(1, Math.round(item.walkDistM / 75));
                  return (
                    <button
                      key={`${item.ramalId}-${item.stop.id}`}
                      type="button"
                      className="cl-nearby-item"
                      onClick={() => handleSelectIndexedStop(item)}
                    >
                      <span className="line-badge" style={{ background: item.lineColor }}>
                        {item.lineCode}
                      </span>
                      <div className="cl-nearby-item__body">
                        <strong>
                          {item.stop.code} · {item.stop.name}
                        </strong>
                        <span>
                          {item.stop.intersection} · A {formatDistance(item.walkDistM)} (~{walkMin} min a pie)
                        </span>
                      </div>
                      <div className="cl-nearby-eta mono">
                        {next ? (next.etaMinutes <= 1 ? 'Ahora' : `${next.etaMinutes} min`) : '—'}
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="cl-map-col">
            <MapView
              center={userPos ?? { lat: snapshot.centerLat, lng: snapshot.centerLng }}
              zoom={14}
              styleId="streets"
              ramales={snapshot.ramales}
              lines={snapshot.lines}
              units={liveUnits}
              userGpsPoint={userPos}
              onStopClick={(st, rId) => {
                const match = allIndexedStops.find((x) => x.stop.id === st.id && x.ramalId === rId);
                if (match) handleSelectIndexedStop(match);
              }}
            />
          </div>
        </div>
      )}

      {/* 3. LÍNEAS Y RECORRIDOS */}
      {activeTab === 'recorridos' && (
        <div className="cl-split">
          <div className="cl-left-col">
            <div className="cl-card">
              <h2>Líneas y Recorridos Disponibles</h2>
              <div className="cl-lines-browser">
                {snapshot.lines.map((line) => {
                  const rams = snapshot.ramales.filter((r) => r.lineId === line.id);
                  const activeCount = liveUnits.filter((u) => u.lineId === line.id).length;
                  return (
                    <div key={line.id} className="cl-line-block">
                      <div className="cl-line-block__head">
                        <span className="cl-line-pill" style={{ background: line.color }}>
                          {line.code}
                        </span>
                        <div>
                          <strong>{line.name}</strong>
                          <span>
                            {line.operator} · Tarifa ${line.fareArs} · {activeCount} coches en calle
                          </span>
                        </div>
                      </div>
                      <div className="cl-ramal-chips">
                        {rams.map((r) => (
                          <button
                            key={r.id}
                            type="button"
                            className={`cl-ramal-chip ${selectedRamalId === r.id ? 'cl-ramal-chip--active' : ''}`}
                            onClick={() => {
                              setSelectedLineId(line.id);
                              setSelectedRamalId(r.id);
                              if (r.stops[0]) setSelectedStopId(r.stops[0].id);
                            }}
                          >
                            {r.direction} · {r.banderaLabel} ({r.stops.length} paradas)
                          </button>
                        ))}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          </div>

          <div className="cl-map-col">
            <MapView
              center={
                currentRamal?.path[0] ?? { lat: snapshot.centerLat, lng: snapshot.centerLng }
              }
              zoom={13}
              styleId="streets"
              ramales={currentRamal ? [currentRamal] : snapshot.ramales}
              lines={snapshot.lines}
              highlightedRamalId={currentRamal?.id ?? null}
              units={liveUnits.filter((u) => !currentRamal || u.ramalId === currentRamal.id)}
              onStopClick={(st, rId) => {
                setSelectedRamalId(rId);
                setSelectedStopId(st.id);
                setActiveTab('arribos');
              }}
            />
          </div>
        </div>
      )}

      {/* 4. PARADAS FAVORITAS */}
      {activeTab === 'favoritas' && (
        <div className="cl-favorites-grid">
          {snapshot.favorites.length === 0 ? (
            <div className="cl-card cl-empty">
              Todavía no guardaste paradas favoritas. Tocá la estrella ★ en cualquier parada para acceso instantáneo.
            </div>
          ) : (
            snapshot.favorites.map((fav) => {
              const indexed = allIndexedStops.find((x) => x.stop.id === fav.stopId);
              if (!indexed) return null;
              const preds = getArrivalsForStop(fav.stopId).slice(0, 3);
              return (
                <div key={fav.stopId} className="cl-card cl-fav-card">
                  <div className="cl-stop-header">
                    <div>
                      <span className="cl-stop-code mono">{indexed.stop.code}</span>
                      <h3>{fav.alias}</h3>
                      <p>{indexed.stop.intersection}</p>
                    </div>
                    <button
                      type="button"
                      className="cl-icon-btn cl-icon-btn--star"
                      onClick={() => toggleFavoriteStop(fav.stopId, fav.ramalId, fav.lineId, fav.alias)}
                    >
                      <Star size={16} fill="currentColor" />
                    </button>
                  </div>

                  <div className="cl-fav-preds">
                    {preds.map((p, i) => (
                      <div key={i} className="cl-fav-pred-row">
                        <span className="line-badge" style={{ background: p.lineColor }}>
                          {p.lineCode}
                        </span>
                        <span className="cl-fav-bandera">{p.banderaLabel}</span>
                        <strong className="mono">
                          {p.etaMinutes <= 1 ? 'ARRIBANDO' : `${p.etaMinutes} min`}
                        </strong>
                      </div>
                    ))}
                  </div>

                  <button
                    type="button"
                    className="btn btn--sm btn--secondary"
                    style={{ marginTop: '12px', width: '100%' }}
                    onClick={() => handleSelectIndexedStop(indexed)}
                  >
                    Ver todos los arribos y mapa
                  </button>
                </div>
              );
            })
          )}
        </div>
      )}

      {/* 5. CARTEL INTELIGENTE LED DE PARADA (TÓTEM EFISAT) */}
      {activeTab === 'totem' && currentStop && (
        <div className="cl-totem-stage">
          <div className="cl-totem-cabinet">
            <div className="cl-totem-cabinet__top">
              <div>
                <span className="eyebrow">CARTEL INTELIGENTE EFISAT · PRÓXIMOS ARRIBOS</span>
                <h2>
                  PARADA {currentStop.stop.code} · {currentStop.stop.name.toUpperCase()}
                </h2>
                <p>{currentStop.stop.intersection}</p>
              </div>
              <div className="cl-totem-clock-box">
                <span className="mono cl-totem-clock">{formatClockHms(clockNowMs)}</span>
                <button type="button" className="btn-mini btn-mini--accent" onClick={handleSpeakArrivals}>
                  <Volume2 size={14} /> Anuncio Sonoro
                </button>
              </div>
            </div>

            <div className="cl-totem-rows">
              {liveArrivals.length === 0 ? (
                <LedSignboard lineCode="--" ledText="SIN SERVICIOS PROXIMOS EN RUTA" color="amber" />
              ) : (
                liveArrivals.slice(0, 5).map((arr, idx) => (
                  <div key={idx} className="cl-totem-row">
                    <LedSignboard
                      lineCode={arr.lineCode}
                      ledText={`${arr.ledText} ${arr.lowFloor ? '[PMR]' : ''}`}
                      color={arr.etaMinutes <= 2 ? 'emerald' : 'amber'}
                      subLabel={
                        arr.isLiveGps
                          ? `COCHE #${arr.interno} · ${formatDistance(arr.distanceMeters)} · SATELITAL`
                          : `PROGRAMADO ${arr.scheduledTimeLabel}`
                      }
                    />
                    <div className={`cl-totem-eta mono ${arr.etaMinutes <= 1 ? 'cl-totem-eta--blink' : ''}`}>
                      {arr.etaMinutes <= 1 ? 'LLEGA' : `${arr.etaMinutes} MIN`}
                    </div>
                  </div>
                ))
              )}
            </div>

            <div className="cl-totem-footer">
              <span>Cambiar parada en tótem:</span>
              <select
                value={currentStop.stop.id}
                onChange={(e) => {
                  const found = allIndexedStops.find((s) => s.stop.id === e.target.value);
                  if (found) {
                    setSelectedLineId(found.lineId);
                    setSelectedRamalId(found.ramalId);
                    setSelectedStopId(found.stop.id);
                  }
                }}
              >
                {allIndexedStops.map((s) => (
                  <option key={`${s.ramalId}-${s.stop.id}`} value={s.stop.id}>
                    [{s.lineCode}] {s.stop.code} · {s.stop.name}
                  </option>
                ))}
              </select>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
