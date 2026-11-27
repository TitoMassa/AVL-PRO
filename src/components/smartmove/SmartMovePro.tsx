import {
  AlertTriangle,
  Bus,
  CalendarClock,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Compass,
  Download,
  GitBranch,
  LocateFixed,
  Map as MapIcon,
  MessageSquare,
  Plus,
  RefreshCw,
  RotateCcw,
  Route,
  Send,
  ShieldAlert,
  Trash2,
  Upload,
  Users,
} from 'lucide-react';
import React, { useMemo, useRef, useState } from 'react';
import { CENTRAL_PRESET_MESSAGES } from '../../data/seedData';
import { useTransit } from '../../store/TransitContext';
import type {
  Driver,
  Line,
  Ramal,
  RoutePoint,
  Stop,
  TimetableDayType,
  Vehicle,
} from '../../types/transit';
import { formatDistance } from '../../utils/geo';
import { triggerCsvDownload, triggerJsonDownload } from '../../utils/storage';
import {
  classifyPunctuality,
  formatClockHm,
  formatClockHms,
  formatDeviationMmSs,
  formatMinutesOfDay,
  getCurrentDayType,
  getPunctualityLabel,
  parseHmToMinutes,
} from '../../utils/time';
import { LedSignboard } from '../shared/LedSignboard';
import { MapView } from '../shared/MapView';
import { MareyDiagram } from './MareyDiagram';

type SmpSection = 'monitor' | 'despacho' | 'lineas' | 'diagramas' | 'flota' | 'mensajes';

export const SmartMovePro: React.FC = () => {
  const {
    snapshot,
    liveUnits,
    clockNowMs,
    realGps,
    dispatchVehicle,
    removeVehicleFromService,
    sendMessage,
    clearPanic,
    acknowledgeAlert,
    clearAcknowledgedAlerts,
    saveLine,
    deleteLine,
    saveRamal,
    deleteRamal,
    saveSchedule,
    deleteSchedule,
    bulkGenerateSchedules,
    saveVehicle,
    deleteVehicle,
    saveDriver,
    deleteDriver,
    requestSingleUserGps,
    createLocalGpsLineHere,
    importSnapshotJson,
    resetToFactoryData,
  } = useTransit();

  const [section, setSection] = useState<SmpSection>('monitor');
  const [selectedLineFilter, setSelectedLineFilter] = useState<string>('ALL');
  const [selectedVehicleId, setSelectedVehicleId] = useState<string | null>(liveUnits[0]?.vehicleId ?? null);
  const [followSelected, setFollowSelected] = useState(false);
  const [quickMsgText, setQuickMsgText] = useState('');
  const [toast, setToast] = useState<string | null>(null);

  // Despacho form state
  const [dispLineId, setDispLineId] = useState(snapshot.lines[0]?.id ?? '');
  const [dispRamalId, setDispRamalId] = useState(snapshot.ramales[0]?.id ?? '');
  const [dispVehicleId, setDispVehicleId] = useState(snapshot.vehicles[0]?.id ?? '');
  const [dispDriverId, setDispDriverId] = useState(snapshot.drivers[0]?.id ?? '');
  const [dispProgressPct, setDispProgressPct] = useState(0);
  const [dispDelaySec, setDispDelaySec] = useState(0);

  // Line & Ramal Editor state
  const [editingLineId, setEditingLineId] = useState<string | null>(snapshot.lines[0]?.id ?? null);
  const [newLineCode, setNewLineCode] = useState('');
  const [newLineName, setNewLineName] = useState('');
  const [newLineColor, setNewLineColor] = useState('#10B981');
  const [newLineFare, setNewLineFare] = useState(940);

  const [editingRamal, setEditingRamal] = useState<Ramal | null>(() => snapshot.ramales[0] ?? null);
  const [mapEditTool, setMapEditTool] = useState<'NONE' | 'ADD_PATH' | 'ADD_STOP'>('NONE');
  const [newStopName, setNewStopName] = useState('');
  const [newStopIsControl, setNewStopIsControl] = useState(true);

  // Timetable & Diagrams state
  const [diagRamalId, setDiagRamalId] = useState<string>(snapshot.ramales[0]?.id ?? '');
  const [diagDayType, setDiagDayType] = useState<TimetableDayType>(() => getCurrentDayType());
  const [genStartHm, setGenStartHm] = useState('05:30');
  const [genEndHm, setGenEndHm] = useState('23:00');
  const [genFreqMin, setGenFreqMin] = useState(10);
  const [genPrefix, setGenPrefix] = useState('SRV');
  const [singleDepHm, setSingleDepHm] = useState('12:00');

  // Fleet / Driver creation state
  const [newVehInterno, setNewVehInterno] = useState('');
  const [newVehPlate, setNewVehPlate] = useState('');
  const [newVehChassis, setNewVehChassis] = useState('Mercedes-Benz OH 1621 L-sb');
  const [newVehTerminal, setNewVehTerminal] = useState<'U+TOUCH' | 'U+PRO'>('U+TOUCH');
  const [newVehLowFloor, setNewVehLowFloor] = useState(true);

  const [newDrvLegajo, setNewDrvLegajo] = useState('');
  const [newDrvName, setNewDrvName] = useState('');
  const [newDrvLicense, setNewDrvLicense] = useState('D2-500120');

  // Messaging Center state
  const [chatVehicleId, setChatVehicleId] = useState<string>(snapshot.vehicles[0]?.id ?? 'veh-201');
  const [chatText, setChatText] = useState('');

  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const showNotice = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3500);
  };

  // Fleet KPIs
  const fleetKpis = useMemo(() => {
    let onTime = 0;
    let early = 0;
    let late = 0;
    let panics = 0;
    let paxTotal = 0;

    for (const u of liveUnits) {
      const r = snapshot.ramales.find((rm) => rm.id === u.ramalId);
      const p = classifyPunctuality(u.delaySec, r?.earlyToleranceSec, r?.lateToleranceSec);
      if (p === 'EN_HORARIO') onTime++;
      else if (p === 'ADELANTADO') early++;
      else late++;
      if (u.panicActive) panics++;
      paxTotal += u.passengersOnBoard;
    }
    const pctOnTime = liveUnits.length > 0 ? Math.round((onTime / liveUnits.length) * 100) : 100;
    return { total: liveUnits.length, onTime, early, late, panics, paxTotal, pctOnTime };
  }, [liveUnits, snapshot.ramales]);

  const filteredUnits = useMemo(
    () =>
      selectedLineFilter === 'ALL'
        ? liveUnits
        : liveUnits.filter((u) => u.lineId === selectedLineFilter),
    [liveUnits, selectedLineFilter]
  );

  const selectedUnit = useMemo(
    () => liveUnits.find((u) => u.vehicleId === selectedVehicleId) ?? null,
    [liveUnits, selectedVehicleId]
  );

  const unreadAlerts = useMemo(
    () => snapshot.alerts.filter((a) => !a.acknowledged),
    [snapshot.alerts]
  );

  const activeDiagRamal = useMemo(
    () => snapshot.ramales.find((r) => r.id === diagRamalId) ?? snapshot.ramales[0],
    [snapshot.ramales, diagRamalId]
  );

  const diagSchedules = useMemo(
    () =>
      snapshot.schedules.filter(
        (s) => s.ramalId === activeDiagRamal?.id && s.dayType === diagDayType
      ),
    [snapshot.schedules, activeDiagRamal?.id, diagDayType]
  );

  // Handlers for Route & Stop Interactive Map Editor
  const handleRouteMapClick = (pt: RoutePoint) => {
    if (!editingRamal || mapEditTool === 'NONE') return;

    if (mapEditTool === 'ADD_PATH') {
      setEditingRamal((prev) => (prev ? { ...prev, path: [...prev.path, pt] } : prev));
    } else if (mapEditTool === 'ADD_STOP') {
      const nextNum = editingRamal.stops.length + 1;
      const stop: Stop = {
        id: `st-${Date.now().toString(36)}`,
        code: `P-${editingRamal.code.slice(0, 3)}-${nextNum}`,
        name: newStopName.trim() || `Parada ${nextNum}`,
        intersection: `${pt.lat.toFixed(4)}, ${pt.lng.toFixed(4)}`,
        lat: pt.lat,
        lng: pt.lng,
        isControlPoint: newStopIsControl,
        geofenceRadiusM: newStopIsControl ? 85 : 55,
        distanceFromStartM: 0,
        scheduledOffsetMin: 0,
        accessible: true,
        shelter: true,
      };
      setEditingRamal((prev) =>
        prev
          ? {
              ...prev,
              path: prev.path.length < 2 ? [...prev.path, pt] : prev.path,
              stops: [...prev.stops, stop],
            }
          : prev
      );
      setNewStopName('');
    }
  };

  const handleAddStopAtMyGps = async () => {
    if (!editingRamal) return;
    const pos = await requestSingleUserGps();
    if (!pos) {
      showNotice('No se pudo leer tu ubicación GPS actual.');
      return;
    }
    const nextNum = editingRamal.stops.length + 1;
    const stop: Stop = {
      id: `st-gps-${Date.now().toString(36)}`,
      code: `GPS-${nextNum}`,
      name: newStopName.trim() || `Parada GPS #${nextNum}`,
      intersection: `GPS ${pos.lat.toFixed(5)}, ${pos.lng.toFixed(5)}`,
      lat: pos.lat,
      lng: pos.lng,
      isControlPoint: newStopIsControl,
      geofenceRadiusM: newStopIsControl ? 85 : 55,
      distanceFromStartM: 0,
      scheduledOffsetMin: 0,
      accessible: true,
      shelter: true,
    };
    setEditingRamal((prev) =>
      prev
        ? {
            ...prev,
            path: [...prev.path, pos],
            stops: [...prev.stops, stop],
          }
        : prev
    );
    showNotice(`Parada GPS marcada en ${pos.lat.toFixed(5)}, ${pos.lng.toFixed(5)}`);
  };

  const handleCreateLine = (e: React.FormEvent) => {
    e.preventDefault();
    if (!newLineCode.trim() || !newLineName.trim()) return;
    const id = `line-${Date.now().toString(36)}`;
    const line: Line = {
      id,
      code: newLineCode.trim().toUpperCase(),
      name: newLineName.trim(),
      operator: 'Operador Smart Move Pro',
      color: newLineColor,
      fareArs: newLineFare,
      active: true,
    };
    saveLine(line);
    setEditingLineId(id);
    setNewLineCode('');
    setNewLineName('');
    showNotice(`Línea ${line.code} creada.`);
  };

  const handleNewRamalForLine = (lineId: string) => {
    const line = snapshot.lines.find((l) => l.id === lineId);
    if (!line) return;
    const id = `ram-${Date.now().toString(36)}`;
    const ramal: Ramal = {
      id,
      lineId,
      code: `${line.code}-NVO-IDA`,
      name: `Nuevo Ramal ${line.code}`,
      banderaLabel: `BANDERA ${line.code}`,
      ledText: `${line.code} NUEVO RAMAL`,
      direction: 'IDA',
      color: line.color,
      speedLimitKmh: 50,
      earlyToleranceSec: 60,
      lateToleranceSec: 120,
      commercialSpeedKmh: 22,
      totalDistanceM: 0,
      totalDurationMin: 20,
      path: [],
      stops: [],
      hazards: [],
    };
    setEditingRamal(ramal);
    setMapEditTool('ADD_PATH');
    showNotice('Hacé clic en el mapa para trazar los puntos del nuevo recorrido.');
  };

  const handleCreateReturnRamal = () => {
    if (!editingRamal || editingRamal.path.length < 2) return;
    const revPath = [...editingRamal.path].reverse().map((p) => ({
      lat: +(p.lat - 0.0009).toFixed(6),
      lng: +(p.lng + 0.0004).toFixed(6),
    }));
    const revStops: Stop[] = [...editingRamal.stops].reverse().map((s, idx) => ({
      ...s,
      id: `st-vta-${Date.now().toString(36)}-${idx}`,
      code: `${s.code}V`,
      lat: +(s.lat - 0.0009).toFixed(6),
      lng: +(s.lng + 0.0004).toFixed(6),
      scheduledOffsetMin: 0,
    }));
    const newDir = editingRamal.direction === 'IDA' ? 'VUELTA' : 'IDA';
    const created: Ramal = {
      ...editingRamal,
      id: `ram-${Date.now().toString(36)}`,
      code: editingRamal.code.replace(/IDA|VTA/g, newDir === 'VUELTA' ? 'VTA' : 'IDA'),
      name: `${editingRamal.name} (${newDir})`,
      direction: newDir,
      path: revPath,
      stops: revStops,
    };
    saveRamal(created);
    setEditingRamal(created);
    showNotice(`Ramal de ${newDir} generado automáticamente desde traza inversa.`);
  };

  const handleDispatchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (!dispVehicleId || !dispDriverId || !dispLineId || !dispRamalId) return;
    dispatchVehicle({
      vehicleId: dispVehicleId,
      driverId: dispDriverId,
      lineId: dispLineId,
      ramalId: dispRamalId,
      initialProgressPct: dispProgressPct,
      delaySecOffset: dispDelaySec,
    });
    const veh = snapshot.vehicles.find((v) => v.id === dispVehicleId);
    const rm = snapshot.ramales.find((r) => r.id === dispRamalId);
    showNotice(`Interno #${veh?.interno} despachado en ${rm?.banderaLabel}.`);
  };

  const handleGenerateDiagram = (e: React.FormEvent) => {
    e.preventDefault();
    if (!activeDiagRamal) return;
    const startMin = parseHmToMinutes(genStartHm);
    const endMin = parseHmToMinutes(genEndHm);
    if (endMin <= startMin) {
      showNotice('La hora de fin debe ser posterior a la hora de inicio.');
      return;
    }
    bulkGenerateSchedules({
      lineId: activeDiagRamal.lineId,
      ramalId: activeDiagRamal.id,
      dayType: diagDayType,
      startMin,
      endMin,
      frequencyMin: genFreqMin,
      prefix: genPrefix.trim() || 'SRV',
      replaceExisting: true,
    });
    showNotice(`Diagrama ${diagDayType} generado cada ${genFreqMin} min.`);
  };

  const handleExportSchedulesCsv = () => {
    if (!activeDiagRamal) return;
    const headers = ['Servicio', 'TipoDia', 'Linea', 'Ramal', 'Salida', 'LlegadaEst', 'Interno', 'Chofer'];
    const line = snapshot.lines.find((l) => l.id === activeDiagRamal.lineId);
    const rows = diagSchedules.map((s) => {
      const v = snapshot.vehicles.find((vh) => vh.id === s.assignedVehicleId);
      const d = snapshot.drivers.find((dr) => dr.id === s.assignedDriverId);
      return [
        s.serviceCode,
        s.dayType,
        line?.code ?? '',
        activeDiagRamal.code,
        formatMinutesOfDay(s.departureMin),
        formatMinutesOfDay(s.departureMin + activeDiagRamal.totalDurationMin),
        v?.interno ?? '',
        d?.name ?? '',
      ];
    });
    triggerCsvDownload(`diagrama-${activeDiagRamal.code}-${diagDayType}.csv`, headers, rows);
  };

  const handleImportFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = () => {
      const res = importSnapshotJson(String(reader.result ?? ''));
      showNotice(res.ok ? 'Base de datos AVL-PRO importada correctamente.' : res.error ?? 'Error');
    };
    reader.readAsText(file);
    e.target.value = '';
  };

  return (
    <div className="smp-layout">
      {/* Left Operations Rail */}
      <aside className="smp-rail">
        <div className="smp-rail__head">
          <span className="eyebrow">CENTRO DE OPERACIONES</span>
          <h2>Smart Move Pro</h2>
        </div>

        <nav className="smp-nav" aria-label="Secciones Smart Move Pro">
          <button
            type="button"
            className={`smp-nav-btn ${section === 'monitor' ? 'smp-nav-btn--active' : ''}`}
            onClick={() => setSection('monitor')}
          >
            <MapIcon size={17} />
            <span>Monitor Satelital</span>
            <span className="smp-nav-pill mono">{fleetKpis.total}</span>
          </button>

          <button
            type="button"
            className={`smp-nav-btn ${section === 'despacho' ? 'smp-nav-btn--active' : ''}`}
            onClick={() => setSection('despacho')}
          >
            <Send size={17} />
            <span>Despacho en Vivo</span>
          </button>

          <button
            type="button"
            className={`smp-nav-btn ${section === 'lineas' ? 'smp-nav-btn--active' : ''}`}
            onClick={() => setSection('lineas')}
          >
            <Route size={17} />
            <span>Líneas y Recorridos</span>
          </button>

          <button
            type="button"
            className={`smp-nav-btn ${section === 'diagramas' ? 'smp-nav-btn--active' : ''}`}
            onClick={() => setSection('diagramas')}
          >
            <CalendarClock size={17} />
            <span>Horarios y Diagramas</span>
          </button>

          <button
            type="button"
            className={`smp-nav-btn ${section === 'flota' ? 'smp-nav-btn--active' : ''}`}
            onClick={() => setSection('flota')}
          >
            <Bus size={17} />
            <span>Flota, Choferes e IRAM</span>
          </button>

          <button
            type="button"
            className={`smp-nav-btn ${section === 'mensajes' ? 'smp-nav-btn--active' : ''}`}
            onClick={() => setSection('mensajes')}
          >
            <MessageSquare size={17} />
            <span>Mensajes y Alertas</span>
            {unreadAlerts.length > 0 && <span className="smp-nav-badge">{unreadAlerts.length}</span>}
          </button>
        </nav>

        {/* Live Fleet Punctuality Summary */}
        <div className="smp-kpi-box">
          <div className="smp-kpi-row">
            <span>Cumplimiento horario</span>
            <strong className="mono">{fleetKpis.pctOnTime}%</strong>
          </div>
          <div className="smp-kpi-bars">
            <span className="kpi-dot kpi-dot--ok">{fleetKpis.onTime} OK</span>
            <span className="kpi-dot kpi-dot--early">{fleetKpis.early} Adel.</span>
            <span className="kpi-dot kpi-dot--late">{fleetKpis.late} Atras.</span>
          </div>
          <div className="smp-kpi-row">
            <span>Pasajeros a bordo</span>
            <strong className="mono">{fleetKpis.paxTotal}</strong>
          </div>
        </div>
      </aside>

      {/* Main Content Stage */}
      <div className="smp-stage">
        {toast && <div className="u-toast smp-toast">{toast}</div>}

        {/* 1. MONITOR SATELITAL EN VIVO */}
        {section === 'monitor' && (
          <div className="smp-monitor-grid">
            <div className="smp-monitor-map-wrap">
              <div className="smp-filter-bar">
                <button
                  type="button"
                  className={`chip-btn ${selectedLineFilter === 'ALL' ? 'chip-btn--active' : ''}`}
                  onClick={() => setSelectedLineFilter('ALL')}
                >
                  Todas ({liveUnits.length})
                </button>
                {snapshot.lines.map((l) => (
                  <button
                    key={l.id}
                    type="button"
                    className={`chip-btn ${selectedLineFilter === l.id ? 'chip-btn--active' : ''}`}
                    style={{ '--chip-color': l.color } as React.CSSProperties}
                    onClick={() => setSelectedLineFilter(l.id)}
                  >
                    <span className="line-swatch" style={{ background: l.color }} />
                    Línea {l.code}
                  </button>
                ))}
              </div>

              <MapView
                center={{ lat: snapshot.centerLat, lng: snapshot.centerLng }}
                zoom={13}
                styleId="dark"
                ramales={
                  selectedLineFilter === 'ALL'
                    ? snapshot.ramales
                    : snapshot.ramales.filter((r) => r.lineId === selectedLineFilter)
                }
                lines={snapshot.lines}
                highlightedRamalId={selectedUnit?.ramalId ?? null}
                units={filteredUnits}
                selectedVehicleId={selectedVehicleId}
                followVehicleId={followSelected ? selectedVehicleId : null}
                userGpsPoint={
                  realGps.lat !== null && realGps.lng !== null ? { lat: realGps.lat, lng: realGps.lng } : null
                }
                showGeofences={true}
                showHazards={true}
                onVehicleClick={(vid) => setSelectedVehicleId(vid)}
              />
            </div>

            <div className="smp-monitor-sidebar">
              {/* Active Fleet List */}
              <div className="smp-panel">
                <div className="smp-panel__head">
                  <h3>Flota en Circulación ({filteredUnits.length})</h3>
                  <button
                    type="button"
                    className={`btn-mini ${followSelected ? 'btn-mini--accent' : ''}`}
                    onClick={() => setFollowSelected((v) => !v)}
                  >
                    <LocateFixed size={13} /> {followSelected ? 'Siguiendo' : 'Seguir'}
                  </button>
                </div>

                <div className="smp-unit-list">
                  {filteredUnits.map((u) => {
                    const line = snapshot.lines.find((l) => l.id === u.lineId);
                    const ramal = snapshot.ramales.find((r) => r.id === u.ramalId);
                    const p = classifyPunctuality(u.delaySec, ramal?.earlyToleranceSec, ramal?.lateToleranceSec);
                    return (
                      <button
                        key={u.vehicleId}
                        type="button"
                        className={`smp-unit-card ${
                          selectedVehicleId === u.vehicleId ? 'smp-unit-card--selected' : ''
                        } ${u.panicActive ? 'smp-unit-card--panic' : ''}`}
                        onClick={() => setSelectedVehicleId(u.vehicleId)}
                      >
                        <div className="smp-unit-card__top">
                          <span className="line-badge" style={{ background: line?.color ?? '#10B981' }}>
                            {line?.code}
                          </span>
                          <strong className="mono">Interno #{u.interno}</strong>
                          <span className={`delta-badge delta-badge--${p.toLowerCase()}`}>
                            {u.delaySec > 0 ? '+' : u.delaySec < 0 ? '-' : ''}
                            {formatDeviationMmSs(u.delaySec)}
                          </span>
                        </div>
                        <div className="smp-unit-card__meta">
                          <span>{ramal?.banderaLabel}</span>
                          <span className="mono">{u.speedKmh} km/h</span>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Selected Vehicle Telemetry Inspector */}
              {selectedUnit && (
                <div className="smp-panel smp-inspector">
                  {(() => {
                    const veh = snapshot.vehicles.find((v) => v.id === selectedUnit.vehicleId);
                    const drv = snapshot.drivers.find((d) => d.id === selectedUnit.driverId);
                    const rm = snapshot.ramales.find((r) => r.id === selectedUnit.ramalId);
                    const p = classifyPunctuality(selectedUnit.delaySec, rm?.earlyToleranceSec, rm?.lateToleranceSec);

                    return (
                      <>
                        <div className="smp-panel__head">
                          <div>
                            <h3>
                              Interno #{selectedUnit.interno} · {veh?.terminalModel}
                            </h3>
                            <span className="muted-sub">
                              {drv?.name} (Leg. {drv?.legajo}) · {veh?.plate}
                            </span>
                          </div>
                          {selectedUnit.panicActive && (
                            <button
                              type="button"
                              className="btn-mini btn-mini--danger"
                              onClick={() => clearPanic(selectedUnit.vehicleId)}
                            >
                              Atender SOS
                            </button>
                          )}
                        </div>

                        <div className="smp-inspector-stats">
                          <div>
                            <span>Estado</span>
                            <strong className={`text-${p.toLowerCase()}`}>{getPunctualityLabel(p)}</strong>
                          </div>
                          <div>
                            <span>Velocidad</span>
                            <strong className="mono">{selectedUnit.speedKmh} km/h</strong>
                          </div>
                          <div>
                            <span>Pasajeros</span>
                            <strong className="mono">
                              {selectedUnit.passengersOnBoard}/{veh?.capacity ?? 44}
                            </strong>
                          </div>
                          <div>
                            <span>Combustible</span>
                            <strong className="mono">{Math.round(selectedUnit.fuelPct)}%</strong>
                          </div>
                        </div>

                        <form
                          className="smp-quick-msg"
                          onSubmit={(e) => {
                            e.preventDefault();
                            if (!quickMsgText.trim()) return;
                            sendMessage({
                              from: 'CENTRAL',
                              vehicleId: selectedUnit.vehicleId,
                              text: quickMsgText.trim(),
                              priority: 'ALTA',
                            });
                            setQuickMsgText('');
                            showNotice(`Orden enviada a consola #${selectedUnit.interno}`);
                          }}
                        >
                          <input
                            type="text"
                            placeholder={`Enviar orden a U+ #${selectedUnit.interno}...`}
                            value={quickMsgText}
                            onChange={(e) => setQuickMsgText(e.target.value)}
                          />
                          <button type="submit" className="btn btn--sm btn--primary">
                            <Send size={14} />
                          </button>
                        </form>
                      </>
                    );
                  })()}
                </div>
              )}
            </div>
          </div>
        )}

        {/* 2. DESPACHO EN TIEMPO REAL */}
        {section === 'despacho' && (
          <div className="smp-section-pad">
            <div className="smp-section-head">
              <div>
                <span className="eyebrow">SMART MOVE PRO · DESPACHO OPERATIVO</span>
                <h3>Despacho de Servicios en Tiempo Real</h3>
                <p>Asigne línea, bandera, interno y chofer para despachar inmediatamente hacia las consolas U+.</p>
              </div>
            </div>

            <div className="smp-two-col">
              <form className="smp-card" onSubmit={handleDispatchSubmit}>
                <h4>Nuevo Despacho / Reasignación</h4>
                <div className="form-grid">
                  <label className="field">
                    <span>Línea</span>
                    <select
                      value={dispLineId}
                      onChange={(e) => {
                        setDispLineId(e.target.value);
                        const rm = snapshot.ramales.find((r) => r.lineId === e.target.value);
                        if (rm) setDispRamalId(rm.id);
                      }}
                    >
                      {snapshot.lines.map((l) => (
                        <option key={l.id} value={l.id}>
                          Línea {l.code} · {l.name}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="field">
                    <span>Bandera / Ramal</span>
                    <select value={dispRamalId} onChange={(e) => setDispRamalId(e.target.value)}>
                      {snapshot.ramales
                        .filter((r) => r.lineId === dispLineId)
                        .map((r) => (
                          <option key={r.id} value={r.id}>
                            {r.direction} · {r.banderaLabel} ({r.code})
                          </option>
                        ))}
                    </select>
                  </label>

                  <label className="field">
                    <span>Coche / Interno</span>
                    <select value={dispVehicleId} onChange={(e) => setDispVehicleId(e.target.value)}>
                      {snapshot.vehicles.map((v) => (
                        <option key={v.id} value={v.id}>
                          Interno #{v.interno} · {v.chassis} ({v.terminalModel})
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="field">
                    <span>Conductor</span>
                    <select value={dispDriverId} onChange={(e) => setDispDriverId(e.target.value)}>
                      {snapshot.drivers.map((d) => (
                        <option key={d.id} value={d.id}>
                          Legajo {d.legajo} · {d.name}
                        </option>
                      ))}
                    </select>
                  </label>

                  <label className="field">
                    <span>Avance inicial en vuelta ({dispProgressPct}%)</span>
                    <input
                      type="range"
                      min={0}
                      max={85}
                      value={dispProgressPct}
                      onChange={(e) => setDispProgressPct(Number(e.target.value))}
                    />
                  </label>

                  <label className="field">
                    <span>Desvío inicial ({dispDelaySec}s)</span>
                    <input
                      type="number"
                      min={-300}
                      max={600}
                      step={15}
                      value={dispDelaySec}
                      onChange={(e) => setDispDelaySec(Number(e.target.value))}
                    />
                  </label>
                </div>

                <button type="submit" className="btn btn--primary" style={{ marginTop: '14px' }}>
                  <Send size={16} /> Despachar Coche a Consola U+
                </button>
              </form>

              <div className="smp-card">
                <h4>Servicios Activos en Calle ({liveUnits.length})</h4>
                <div className="u-table-wrap">
                  <table className="u-table">
                    <thead>
                      <tr>
                        <th>Int.</th>
                        <th>Línea / Bandera</th>
                        <th>Chofer</th>
                        <th>Avance</th>
                        <th>Desvío</th>
                        <th>Acción</th>
                      </tr>
                    </thead>
                    <tbody>
                      {liveUnits.map((u) => {
                        const ln = snapshot.lines.find((l) => l.id === u.lineId);
                        const rm = snapshot.ramales.find((r) => r.id === u.ramalId);
                        const dr = snapshot.drivers.find((d) => d.id === u.driverId);
                        const p = classifyPunctuality(u.delaySec, rm?.earlyToleranceSec, rm?.lateToleranceSec);
                        return (
                          <tr key={u.vehicleId}>
                            <td className="mono">
                              <strong>#{u.interno}</strong>
                            </td>
                            <td>
                              <span className="line-badge" style={{ background: ln?.color }}>
                                {ln?.code}
                              </span>{' '}
                              {rm?.code}
                            </td>
                            <td>{dr?.name ?? '-'}</td>
                            <td className="mono">{u.routeProgressPct}%</td>
                            <td className="mono">
                              <span className={`delta-badge delta-badge--${p.toLowerCase()}`}>
                                {u.delaySec > 0 ? '+' : u.delaySec < 0 ? '-' : ''}
                                {formatDeviationMmSs(u.delaySec)}
                              </span>
                            </td>
                            <td>
                              <button
                                type="button"
                                className="btn-mini btn-mini--danger"
                                onClick={() => removeVehicleFromService(u.vehicleId)}
                              >
                                Retirar
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* 3. LÍNEAS, BANDERAS Y EDITOR INTERACTIVO DE RECORRIDOS */}
        {section === 'lineas' && (
          <div className="smp-section-pad">
            <div className="smp-section-head">
              <div>
                <span className="eyebrow">INGENIERÍA DE RED · TRAZAS Y GEOCERCAS</span>
                <h3>Gestión de Líneas, Banderas, Recorridos y Paradas</h3>
              </div>
              <button
                type="button"
                className="btn btn--secondary"
                onClick={async () => {
                  const res = await createLocalGpsLineHere();
                  showNotice(res.message);
                }}
              >
                <Compass size={16} /> Crear Línea en mi GPS actual
              </button>
            </div>

            <div className="smp-lines-grid">
              {/* Left: Lines & Ramales Tree */}
              <div className="smp-card">
                <h4>Líneas Operativas ({snapshot.lines.length})</h4>
                <div className="smp-lines-list">
                  {snapshot.lines.map((line) => {
                    const lineRamales = snapshot.ramales.filter((r) => r.lineId === line.id);
                    return (
                      <div key={line.id} className="smp-line-group">
                        <div className="smp-line-group__head">
                          <span className="line-badge" style={{ background: line.color }}>
                            {line.code}
                          </span>
                          <div className="smp-line-group__info">
                            <strong>{line.name}</strong>
                            <span>Tarifa ${line.fareArs}</span>
                          </div>
                          <button
                            type="button"
                            className="btn-mini"
                            onClick={() => handleNewRamalForLine(line.id)}
                            title="Crear nuevo ramal"
                          >
                            <Plus size={13} /> Ramal
                          </button>
                          {snapshot.lines.length > 1 && (
                            <button
                              type="button"
                              className="btn-mini btn-mini--danger"
                              onClick={() => deleteLine(line.id)}
                              title="Eliminar línea"
                            >
                              <Trash2 size={13} />
                            </button>
                          )}
                        </div>

                        <div className="smp-ramal-list">
                          {lineRamales.map((rm) => (
                            <button
                              key={rm.id}
                              type="button"
                              className={`smp-ramal-btn ${
                                editingRamal?.id === rm.id ? 'smp-ramal-btn--active' : ''
                              }`}
                              onClick={() => {
                                setEditingLineId(line.id);
                                setEditingRamal(rm);
                                setMapEditTool('NONE');
                              }}
                            >
                              <GitBranch size={13} />
                              <span>
                                {rm.direction} · {rm.banderaLabel}
                              </span>
                              <small className="mono">{formatDistance(rm.totalDistanceM)}</small>
                            </button>
                          ))}
                        </div>
                      </div>
                    );
                  })}
                </div>

                {/* Add New Line Form */}
                <form className="smp-inline-form" onSubmit={handleCreateLine}>
                  <h5>Nueva Línea</h5>
                  <div className="form-row">
                    <input
                      type="text"
                      placeholder="Cód. (ej 142)"
                      value={newLineCode}
                      onChange={(e) => setNewLineCode(e.target.value)}
                      style={{ width: '95px' }}
                    />
                    <input
                      type="text"
                      placeholder="Nombre descriptivo"
                      value={newLineName}
                      onChange={(e) => setNewLineName(e.target.value)}
                    />
                    <input
                      type="color"
                      value={newLineColor}
                      onChange={(e) => setNewLineColor(e.target.value)}
                      title="Color de línea"
                    />
                    <input
                      type="number"
                      value={newLineFare}
                      onChange={(e) => setNewLineFare(Number(e.target.value))}
                      style={{ width: '78px' }}
                      title="Tarifa ARS"
                    />
                    <button type="submit" className="btn btn--sm btn--primary">
                      <Plus size={14} /> Crear
                    </button>
                  </div>
                </form>
              </div>

              {/* Right: Ramal Properties + Interactive Map Route Builder */}
              {editingRamal && (
                <div className="smp-card smp-editor-card">
                  <div className="smp-panel__head">
                    <div>
                      <h4>Editor de Ramal / Bandera: {editingRamal.code}</h4>
                      <span className="muted-sub">
                        {editingRamal.path.length} vértices · {editingRamal.stops.length} paradas ·{' '}
                        {formatDistance(editingRamal.totalDistanceM)}
                      </span>
                    </div>
                    <div className="btn-group">
                      <button type="button" className="btn-mini" onClick={handleCreateReturnRamal}>
                        Generar Vuelta
                      </button>
                      <button
                        type="button"
                        className="btn btn--sm btn--primary"
                        onClick={() => {
                          saveRamal(editingRamal);
                          showNotice(`Ramal ${editingRamal.code} guardado y publicado en U+ y ¿Cuándo Llega?`);
                        }}
                      >
                        <Check size={14} /> Guardar Ramal
                      </button>
                      {snapshot.ramales.length > 1 && (
                        <button
                          type="button"
                          className="btn-mini btn-mini--danger"
                          onClick={() => {
                            deleteRamal(editingRamal.id);
                            setEditingRamal(snapshot.ramales.find((r) => r.id !== editingRamal.id) ?? null);
                          }}
                        >
                          <Trash2 size={14} />
                        </button>
                      )}
                    </div>
                  </div>

                  <LedSignboard
                    lineCode={
                      snapshot.lines.find((l) => l.id === (editingRamal.lineId || editingLineId))?.code ?? '?'
                    }
                    ledText={editingRamal.ledText}
                    color="amber"
                    compact={true}
                  />

                  <div className="form-grid form-grid--3">
                    <label className="field">
                      <span>Código Ramal</span>
                      <input
                        value={editingRamal.code}
                        onChange={(e) => setEditingRamal({ ...editingRamal, code: e.target.value })}
                      />
                    </label>
                    <label className="field">
                      <span>Bandera / Cartel</span>
                      <input
                        value={editingRamal.banderaLabel}
                        onChange={(e) => setEditingRamal({ ...editingRamal, banderaLabel: e.target.value })}
                      />
                    </label>
                    <label className="field">
                      <span>Texto Cartel LED</span>
                      <input
                        value={editingRamal.ledText}
                        onChange={(e) => setEditingRamal({ ...editingRamal, ledText: e.target.value.toUpperCase() })}
                      />
                    </label>
                    <label className="field">
                      <span>Sentido</span>
                      <select
                        value={editingRamal.direction}
                        onChange={(e) =>
                          setEditingRamal({ ...editingRamal, direction: e.target.value as 'IDA' | 'VUELTA' })
                        }
                      >
                        <option value="IDA">IDA</option>
                        <option value="VUELTA">VUELTA</option>
                      </select>
                    </label>
                    <label className="field">
                      <span>Vel. Comercial (km/h)</span>
                      <input
                        type="number"
                        min={8}
                        max={60}
                        value={editingRamal.commercialSpeedKmh}
                        onChange={(e) =>
                          setEditingRamal({ ...editingRamal, commercialSpeedKmh: Number(e.target.value) })
                        }
                      />
                    </label>
                    <label className="field">
                      <span>Vel. Máxima (km/h)</span>
                      <input
                        type="number"
                        min={20}
                        max={100}
                        value={editingRamal.speedLimitKmh}
                        onChange={(e) =>
                          setEditingRamal({ ...editingRamal, speedLimitKmh: Number(e.target.value) })
                        }
                      />
                    </label>
                  </div>

                  {/* Interactive Map Drawing Toolbar */}
                  <div className="smp-editor-toolbar">
                    <button
                      type="button"
                      className={`btn-mini ${mapEditTool === 'ADD_PATH' ? 'btn-mini--accent' : ''}`}
                      onClick={() => setMapEditTool(mapEditTool === 'ADD_PATH' ? 'NONE' : 'ADD_PATH')}
                    >
                      + Trazar Vértices en Mapa
                    </button>
                    <button
                      type="button"
                      className={`btn-mini ${mapEditTool === 'ADD_STOP' ? 'btn-mini--accent' : ''}`}
                      onClick={() => setMapEditTool(mapEditTool === 'ADD_STOP' ? 'NONE' : 'ADD_STOP')}
                    >
                      + Colocar Parada en Mapa
                    </button>
                    <button type="button" className="btn-mini" onClick={handleAddStopAtMyGps}>
                      <LocateFixed size={13} /> Marcar Parada en mi GPS
                    </button>
                    <button
                      type="button"
                      className="btn-mini"
                      onClick={() =>
                        setEditingRamal((p) => (p ? { ...p, path: p.path.slice(0, -1) } : p))
                      }
                    >
                      Deshacer Vértice
                    </button>
                    <button
                      type="button"
                      className="btn-mini btn-mini--danger"
                      onClick={() => setEditingRamal((p) => (p ? { ...p, path: [], stops: [] } : p))}
                    >
                      Limpiar Traza
                    </button>
                  </div>

                  {mapEditTool === 'ADD_STOP' && (
                    <div className="smp-stop-tool-bar">
                      <input
                        type="text"
                        placeholder="Nombre de la parada antes de hacer clic en el mapa..."
                        value={newStopName}
                        onChange={(e) => setNewStopName(e.target.value)}
                      />
                      <label className="checkbox-inline">
                        <input
                          type="checkbox"
                          checked={newStopIsControl}
                          onChange={(e) => setNewStopIsControl(e.target.checked)}
                        />
                        <span>Es Punto de Control (PC)</span>
                      </label>
                    </div>
                  )}

                  <div className="smp-editor-map">
                    <MapView
                      center={
                        editingRamal.path[0] ?? { lat: snapshot.centerLat, lng: snapshot.centerLng }
                      }
                      zoom={13}
                      styleId="streets"
                      ramales={[]}
                      editorDraftPath={editingRamal.path}
                      editorDraftStops={editingRamal.stops}
                      onMapClick={handleRouteMapClick}
                    />
                  </div>

                  {/* Editable Stops List */}
                  <div className="u-table-wrap" style={{ maxHeight: '220px' }}>
                    <table className="u-table">
                      <thead>
                        <tr>
                          <th>Cód.</th>
                          <th>Nombre Parada</th>
                          <th>PC</th>
                          <th>Radio (m)</th>
                          <th>Min. Teór.</th>
                          <th></th>
                        </tr>
                      </thead>
                      <tbody>
                        {editingRamal.stops.map((st, i) => (
                          <tr key={st.id}>
                            <td className="mono">{st.code}</td>
                            <td>
                              <input
                                className="cell-input"
                                value={st.name}
                                onChange={(e) =>
                                  setEditingRamal({
                                    ...editingRamal,
                                    stops: editingRamal.stops.map((s, idx) =>
                                      idx === i ? { ...s, name: e.target.value } : s
                                    ),
                                  })
                                }
                              />
                            </td>
                            <td>
                              <input
                                type="checkbox"
                                checked={st.isControlPoint}
                                onChange={(e) =>
                                  setEditingRamal({
                                    ...editingRamal,
                                    stops: editingRamal.stops.map((s, idx) =>
                                      idx === i ? { ...s, isControlPoint: e.target.checked } : s
                                    ),
                                  })
                                }
                              />
                            </td>
                            <td>
                              <input
                                type="number"
                                className="cell-input cell-input--num"
                                value={st.geofenceRadiusM}
                                onChange={(e) =>
                                  setEditingRamal({
                                    ...editingRamal,
                                    stops: editingRamal.stops.map((s, idx) =>
                                      idx === i ? { ...s, geofenceRadiusM: Number(e.target.value) } : s
                                    ),
                                  })
                                }
                              />
                            </td>
                            <td>
                              <input
                                type="number"
                                step={0.5}
                                className="cell-input cell-input--num"
                                value={st.scheduledOffsetMin}
                                onChange={(e) =>
                                  setEditingRamal({
                                    ...editingRamal,
                                    stops: editingRamal.stops.map((s, idx) =>
                                      idx === i ? { ...s, scheduledOffsetMin: Number(e.target.value) } : s
                                    ),
                                  })
                                }
                              />
                            </td>
                            <td>
                              <button
                                type="button"
                                className="btn-mini btn-mini--danger"
                                onClick={() =>
                                  setEditingRamal({
                                    ...editingRamal,
                                    stops: editingRamal.stops.filter((s) => s.id !== st.id),
                                  })
                                }
                              >
                                <Trash2 size={12} />
                              </button>
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
            </div>
          </div>
        )}

        {/* 4. HORARIOS Y DIAGRAMAS */}
        {section === 'diagramas' && activeDiagRamal && (
          <div className="smp-section-pad">
            <div className="smp-section-head">
              <div>
                <span className="eyebrow">PROGRAMACIÓN DE SERVICIOS · CUADRO DE MARCHA</span>
                <h3>Gestión de Horarios y Diagramas</h3>
              </div>

              <div className="btn-group">
                <select
                  className="select-compact"
                  value={activeDiagRamal.id}
                  onChange={(e) => setDiagRamalId(e.target.value)}
                >
                  {snapshot.ramales.map((r) => {
                    const ln = snapshot.lines.find((l) => l.id === r.lineId);
                    return (
                      <option key={r.id} value={r.id}>
                        Línea {ln?.code} · {r.banderaLabel} ({r.direction})
                      </option>
                    );
                  })}
                </select>

                <div className="segmented">
                  {(['HABIL', 'SABADO', 'DOMINGO'] as TimetableDayType[]).map((dt) => (
                    <button
                      key={dt}
                      type="button"
                      className={`seg-btn ${diagDayType === dt ? 'seg-btn--active' : ''}`}
                      onClick={() => setDiagDayType(dt)}
                    >
                      {dt}
                    </button>
                  ))}
                </div>

                <button type="button" className="btn btn--sm btn--secondary" onClick={handleExportSchedulesCsv}>
                  <Download size={14} /> CSV
                </button>
              </div>
            </div>

            {/* Space-Time Marey Diagram */}
            <MareyDiagram
              ramal={activeDiagRamal}
              schedules={diagSchedules}
              liveUnits={liveUnits}
              clockNowMs={clockNowMs}
            />

            <div className="smp-two-col" style={{ marginTop: '16px' }}>
              {/* Auto-Generator by Frequency */}
              <form className="smp-card" onSubmit={handleGenerateDiagram}>
                <h4>Generador Automático de Diagrama por Frecuencia</h4>
                <div className="form-grid">
                  <label className="field">
                    <span>Primera Salida</span>
                    <input type="time" value={genStartHm} onChange={(e) => setGenStartHm(e.target.value)} />
                  </label>
                  <label className="field">
                    <span>Última Salida</span>
                    <input type="time" value={genEndHm} onChange={(e) => setGenEndHm(e.target.value)} />
                  </label>
                  <label className="field">
                    <span>Frecuencia (minutos)</span>
                    <input
                      type="number"
                      min={2}
                      max={120}
                      value={genFreqMin}
                      onChange={(e) => setGenFreqMin(Number(e.target.value))}
                    />
                  </label>
                  <label className="field">
                    <span>Prefijo de Servicio</span>
                    <input value={genPrefix} onChange={(e) => setGenPrefix(e.target.value)} />
                  </label>
                </div>
                <button type="submit" className="btn btn--primary" style={{ marginTop: '12px' }}>
                  <RefreshCw size={15} /> Generar Cuadro de Salidas ({diagDayType})
                </button>

                <hr className="divider" />

                <h5>Agregar Salida Puntual (Refuerzo)</h5>
                <div className="form-row">
                  <input type="time" value={singleDepHm} onChange={(e) => setSingleDepHm(e.target.value)} />
                  <button
                    type="button"
                    className="btn btn--sm btn--secondary"
                    onClick={() => {
                      const depMin = parseHmToMinutes(singleDepHm);
                      saveSchedule({
                        id: `sch-man-${Date.now().toString(36)}`,
                        serviceCode: `REF-${formatMinutesOfDay(depMin).replace(':', '')}`,
                        lineId: activeDiagRamal.lineId,
                        ramalId: activeDiagRamal.id,
                        dayType: diagDayType,
                        departureMin: depMin,
                        assignedVehicleId: snapshot.vehicles[0]?.id,
                        assignedDriverId: snapshot.drivers[0]?.id,
                        active: true,
                      });
                      showNotice(`Refuerzo ${singleDepHm} agregado al diagrama.`);
                    }}
                  >
                    <Plus size={14} /> Agregar Salida
                  </button>
                </div>
              </form>

              {/* Timetable Services Table */}
              <div className="smp-card">
                <h4>
                  Salidas Programadas ({diagSchedules.length}) · Duración {activeDiagRamal.totalDurationMin} min
                </h4>
                <div className="u-table-wrap" style={{ maxHeight: '340px' }}>
                  <table className="u-table">
                    <thead>
                      <tr>
                        <th>Servicio</th>
                        <th>Salida</th>
                        <th>Llegada</th>
                        <th>Coche</th>
                        <th>Chofer</th>
                        <th></th>
                      </tr>
                    </thead>
                    <tbody>
                      {diagSchedules.map((sch) => {
                        const veh = snapshot.vehicles.find((v) => v.id === sch.assignedVehicleId);
                        const drv = snapshot.drivers.find((d) => d.id === sch.assignedDriverId);
                        return (
                          <tr key={sch.id}>
                            <td className="mono">{sch.serviceCode}</td>
                            <td className="mono">
                              <strong>{formatMinutesOfDay(sch.departureMin)}</strong>
                            </td>
                            <td className="mono">
                              {formatMinutesOfDay(sch.departureMin + activeDiagRamal.totalDurationMin)}
                            </td>
                            <td className="mono">{veh ? `#${veh.interno}` : '—'}</td>
                            <td>{drv?.name ?? '—'}</td>
                            <td>
                              <button
                                type="button"
                                className="btn-mini btn-mini--danger"
                                onClick={() => deleteSchedule(sch.id)}
                              >
                                <Trash2 size={12} />
                              </button>
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>
            </div>
          </div>
        )}

        {/* 5. FLOTA, CHOFERES E IRAM 3810 */}
        {section === 'flota' && (
          <div className="smp-section-pad">
            <div className="smp-section-head">
              <div>
                <span className="eyebrow">PARQUE MÓVIL · PERSONAL · NORMA IRAM 3810</span>
                <h3>Gestión de Flota, Conductores y Auditoría IRAM 3810</h3>
              </div>
            </div>

            <div className="smp-two-col">
              {/* Vehicles CRUD */}
              <div className="smp-card">
                <h4>Flota de Unidades ({snapshot.vehicles.length})</h4>
                <div className="u-table-wrap" style={{ maxHeight: '260px' }}>
                  <table className="u-table">
                    <thead>
                      <tr>
                        <th>Int.</th>
                        <th>Patente / Chasis</th>
                        <th>Terminal</th>
                        <th>Piso Bajo</th>
                        <th></th>
                      </tr>
                    </thead>
                    <tbody>
                      {snapshot.vehicles.map((v) => (
                        <tr key={v.id}>
                          <td className="mono">
                            <strong>#{v.interno}</strong>
                          </td>
                          <td>
                            {v.plate}
                            <div className="u-cell-sub">{v.chassis}</div>
                          </td>
                          <td className="mono">{v.terminalModel}</td>
                          <td>{v.lowFloor ? 'Sí' : 'No'}</td>
                          <td>
                            {snapshot.vehicles.length > 1 && (
                              <button
                                type="button"
                                className="btn-mini btn-mini--danger"
                                onClick={() => deleteVehicle(v.id)}
                              >
                                <Trash2 size={12} />
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <form
                  className="smp-inline-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!newVehInterno.trim()) return;
                    const veh: Vehicle = {
                      id: `veh-${Date.now().toString(36)}`,
                      interno: newVehInterno.trim(),
                      plate: newVehPlate.trim().toUpperCase() || 'AG 999 XX',
                      chassis: newVehChassis.trim(),
                      capacity: 44,
                      lowFloor: newVehLowFloor,
                      airConditioning: true,
                      terminalModel: newVehTerminal,
                      fuelPct: 90,
                      odometerKm: 12000,
                      active: true,
                    };
                    saveVehicle(veh);
                    setNewVehInterno('');
                    setNewVehPlate('');
                    showNotice(`Interno #${veh.interno} dado de alta.`);
                  }}
                >
                  <h5>Alta de Unidad</h5>
                  <div className="form-row">
                    <input
                      placeholder="Interno"
                      value={newVehInterno}
                      onChange={(e) => setNewVehInterno(e.target.value)}
                      style={{ width: '85px' }}
                    />
                    <input
                      placeholder="Patente"
                      value={newVehPlate}
                      onChange={(e) => setNewVehPlate(e.target.value)}
                      style={{ width: '105px' }}
                    />
                    <input
                      placeholder="Chasis"
                      value={newVehChassis}
                      onChange={(e) => setNewVehChassis(e.target.value)}
                    />
                    <select
                      value={newVehTerminal}
                      onChange={(e) => setNewVehTerminal(e.target.value as 'U+TOUCH' | 'U+PRO')}
                    >
                      <option value="U+TOUCH">U+TOUCH</option>
                      <option value="U+PRO">U+PRO</option>
                    </select>
                    <label className="checkbox-inline">
                      <input
                        type="checkbox"
                        checked={newVehLowFloor}
                        onChange={(e) => setNewVehLowFloor(e.target.checked)}
                      />
                      <span>PMR</span>
                    </label>
                    <button type="submit" className="btn btn--sm btn--primary">
                      <Plus size={14} /> Alta
                    </button>
                  </div>
                </form>
              </div>

              {/* Drivers CRUD */}
              <div className="smp-card">
                <h4>Conductores ({snapshot.drivers.length})</h4>
                <div className="u-table-wrap" style={{ maxHeight: '260px' }}>
                  <table className="u-table">
                    <thead>
                      <tr>
                        <th>Legajo</th>
                        <th>Nombre</th>
                        <th>Licencia</th>
                        <th>IRAM</th>
                        <th></th>
                      </tr>
                    </thead>
                    <tbody>
                      {snapshot.drivers.map((d) => (
                        <tr key={d.id}>
                          <td className="mono">{d.legajo}</td>
                          <td>{d.name}</td>
                          <td className="mono">{d.license}</td>
                          <td className="mono">{d.iramScore}/100</td>
                          <td>
                            {snapshot.drivers.length > 1 && (
                              <button
                                type="button"
                                className="btn-mini btn-mini--danger"
                                onClick={() => deleteDriver(d.id)}
                              >
                                <Trash2 size={12} />
                              </button>
                            )}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <form
                  className="smp-inline-form"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!newDrvLegajo.trim() || !newDrvName.trim()) return;
                    const drv: Driver = {
                      id: `drv-${Date.now().toString(36)}`,
                      legajo: newDrvLegajo.trim(),
                      name: newDrvName.trim(),
                      license: newDrvLicense.trim(),
                      phone: '+54 341 555-0000',
                      iramScore: 100,
                      active: true,
                    };
                    saveDriver(drv);
                    setNewDrvLegajo('');
                    setNewDrvName('');
                    showNotice(`Chofer ${drv.name} registrado.`);
                  }}
                >
                  <h5>Alta de Conductor</h5>
                  <div className="form-row">
                    <input
                      placeholder="Legajo"
                      value={newDrvLegajo}
                      onChange={(e) => setNewDrvLegajo(e.target.value)}
                      style={{ width: '90px' }}
                    />
                    <input
                      placeholder="Nombre completo"
                      value={newDrvName}
                      onChange={(e) => setNewDrvName(e.target.value)}
                    />
                    <input
                      placeholder="Licencia"
                      value={newDrvLicense}
                      onChange={(e) => setNewDrvLicense(e.target.value)}
                      style={{ width: '115px' }}
                    />
                    <button type="submit" className="btn btn--sm btn--primary">
                      <Plus size={14} /> Alta
                    </button>
                  </div>
                </form>
              </div>
            </div>

            {/* IRAM 3810 Audit History */}
            <div className="smp-card" style={{ marginTop: '16px' }}>
              <div className="smp-panel__head">
                <h4>
                  <ClipboardCheck size={16} /> Registros Digitales Norma IRAM 3810 ({snapshot.iramRecords.length})
                </h4>
              </div>
              <div className="u-table-wrap">
                <table className="u-table">
                  <thead>
                    <tr>
                      <th>Fecha / Hora</th>
                      <th>Tipo</th>
                      <th>Interno</th>
                      <th>Conductor</th>
                      <th>Odómetro</th>
                      <th>Resultado</th>
                    </tr>
                  </thead>
                  <tbody>
                    {snapshot.iramRecords.map((rec) => (
                      <tr key={rec.id}>
                        <td className="mono">{formatClockHms(rec.timestampMs)}</td>
                        <td className="mono">{rec.type}</td>
                        <td className="mono">#{rec.interno}</td>
                        <td>{rec.driverName}</td>
                        <td className="mono">{rec.odometerKm.toLocaleString('es-AR')} km</td>
                        <td>
                          <span className={`iram-pill ${rec.passed ? 'iram-pill--ok' : 'iram-pill--fail'}`}>
                            {rec.passed ? 'APTO' : 'CON NOVEDADES'}
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        )}

        {/* 6. MENSAJERÍA, ALERTAS Y BACKUP */}
        {section === 'mensajes' && (
          <div className="smp-section-pad">
            <div className="smp-section-head">
              <div>
                <span className="eyebrow">COMUNICACIONES · SEGURIDAD · RESPALDO</span>
                <h3>Central de Mensajes, Alertas y Respaldo de Red</h3>
              </div>
              <div className="btn-group">
                <button
                  type="button"
                  className="btn btn--sm btn--secondary"
                  onClick={() => triggerJsonDownload(`avl-pro-backup-${Date.now()}.json`, snapshot)}
                >
                  <Download size={14} /> Exportar JSON
                </button>
                <button
                  type="button"
                  className="btn btn--sm btn--secondary"
                  onClick={() => fileInputRef.current?.click()}
                >
                  <Upload size={14} /> Importar JSON
                </button>
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="application/json"
                  style={{ display: 'none' }}
                  onChange={handleImportFile}
                />
                <button
                  type="button"
                  className="btn btn--sm btn--danger-outline"
                  onClick={() => {
                    resetToFactoryData();
                    showNotice('Red restaurada a valores iniciales (Rosario · EFISAT+).');
                  }}
                >
                  <RotateCcw size={14} /> Restaurar Demo
                </button>
              </div>
            </div>

            <div className="smp-two-col">
              {/* Central <-> Console Bidirectional Messaging */}
              <div className="smp-card">
                <div className="smp-panel__head">
                  <h4>Despacho de Mensajes a Consolas U+</h4>
                  <select
                    className="select-compact"
                    value={chatVehicleId}
                    onChange={(e) => setChatVehicleId(e.target.value)}
                  >
                    {snapshot.vehicles.map((v) => (
                      <option key={v.id} value={v.id}>
                        Interno #{v.interno} ({v.terminalModel})
                      </option>
                    ))}
                  </select>
                </div>

                <div className="u-preset-grid" style={{ marginBottom: '12px' }}>
                  {CENTRAL_PRESET_MESSAGES.map((p) => (
                    <button
                      key={p.code}
                      type="button"
                      className="u-preset-btn"
                      onClick={() => {
                        sendMessage({
                          from: 'CENTRAL',
                          vehicleId: chatVehicleId,
                          text: p.label,
                          presetCode: p.code,
                          priority: p.priority,
                        });
                        showNotice(`Orden ${p.code} enviada a consola.`);
                      }}
                    >
                      <span className="mono u-preset-code">{p.code}</span>
                      <span>{p.label}</span>
                    </button>
                  ))}
                </div>

                <form
                  className="u-msg-composer"
                  onSubmit={(e) => {
                    e.preventDefault();
                    if (!chatText.trim()) return;
                    sendMessage({
                      from: 'CENTRAL',
                      vehicleId: chatVehicleId,
                      text: chatText.trim(),
                      priority: 'ALTA',
                    });
                    setChatText('');
                  }}
                >
                  <input
                    type="text"
                    placeholder="Escribir mensaje directo al chofer..."
                    value={chatText}
                    onChange={(e) => setChatText(e.target.value)}
                  />
                  <button type="submit" className="btn btn--primary">
                    <Send size={15} /> Enviar
                  </button>
                </form>

                <div className="u-msg-list" style={{ marginTop: '12px', maxHeight: '280px' }}>
                  {snapshot.messages
                    .filter((m) => m.vehicleId === chatVehicleId)
                    .map((m) => (
                      <div key={m.id} className={`u-msg-item u-msg-item--${m.from.toLowerCase()}`}>
                        <div className="u-msg-item__meta">
                          <strong>
                            {m.from === 'CENTRAL' ? 'CENTRAL' : `CHOFER #${m.interno} (${m.driverName})`}
                          </strong>
                          <span className="mono">{formatClockHms(m.timestampMs)}</span>
                        </div>
                        <p>{m.text}</p>
                        {m.acknowledged && <span className="u-msg-ack">✓ Confirmado por chofer</span>}
                      </div>
                    ))}
                </div>
              </div>

              {/* Alerts & SOS Queue */}
              <div className="smp-card">
                <div className="smp-panel__head">
                  <h4>
                    <ShieldAlert size={16} /> Cola de Alertas Telemétricas ({snapshot.alerts.length})
                  </h4>
                  <button type="button" className="btn-mini" onClick={clearAcknowledgedAlerts}>
                    Limpiar atendidas
                  </button>
                </div>

                <div className="alert-feed">
                  {snapshot.alerts.length === 0 ? (
                    <div className="u-empty">
                      <CheckCircle2 size={24} />
                      <span>Sin alertas activas. Operación nominal.</span>
                    </div>
                  ) : (
                    snapshot.alerts.map((al) => (
                      <div
                        key={al.id}
                        className={`alert-item alert-item--${al.severity.toLowerCase()} ${
                          al.acknowledged ? 'alert-item--ack' : ''
                        }`}
                      >
                        <div className="alert-item__top">
                          <span className="alert-type-tag">
                            <AlertTriangle size={13} /> {al.type}
                          </span>
                          <span className="mono">
                            Línea {al.lineCode} · #{al.interno} · {formatClockHm(al.timestampMs)}
                          </span>
                        </div>
                        <p>{al.message}</p>
                        <div className="alert-item__foot">
                          <span className="mono">
                            {al.lat.toFixed(4)}, {al.lng.toFixed(4)}
                          </span>
                          {!al.acknowledged && (
                            <button
                              type="button"
                              className="btn-mini btn-mini--accent"
                              onClick={() => {
                                acknowledgeAlert(al.id);
                                if (al.type === 'PANICO') clearPanic(al.vehicleId);
                              }}
                            >
                              <Users size={12} /> Acusar / Atender
                            </button>
                          )}
                        </div>
                      </div>
                    ))
                  )}
                </div>
              </div>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
