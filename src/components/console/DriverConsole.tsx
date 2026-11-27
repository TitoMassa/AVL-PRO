import {
  Activity,
  AlertOctagon,
  ArrowDown,
  ArrowUp,
  Bell,
  CheckCircle2,
  ClipboardCheck,
  Compass,
  CreditCard,
  Crosshair,
  Fuel,
  Gauge,
  LocateFixed,
  LogOut,
  Map as MapIcon,
  Maximize2,
  MessageSquare,
  Minimize2,
  Navigation,
  Pause,
  PhoneCall,
  Play,
  Radio,
  Send,
  ShieldAlert,
  Sliders,
  Sun,
  Users,
  Volume2,
  VolumeX,
} from 'lucide-react';
import React, { useEffect, useMemo, useRef, useState } from 'react';
import { DEFAULT_IRAM_ITEMS, U_PRESET_MESSAGES } from '../../data/seedData';
import { useTransit } from '../../store/TransitContext';
import type { IramChecklistItem } from '../../types/transit';
import { playKeyBeep, speakEfiAudio } from '../../utils/audio';
import { formatDistance } from '../../utils/geo';
import {
  classifyPunctuality,
  formatClockHm,
  formatClockHms,
  formatDeviationMmSs,
  getPunctualityAdvice,
  getPunctualityLabel,
} from '../../utils/time';
import { LedSignboard } from '../shared/LedSignboard';
import { MapView } from '../shared/MapView';

type ConsoleTab = 'operacion' | 'mapa' | 'controles' | 'mensajes' | 'pasajeros' | 'servicio';

interface DriverConsoleProps {
  hardwareModel: 'U+TOUCH' | 'U+PRO';
}

export const DriverConsole: React.FC<DriverConsoleProps> = ({ hardwareModel }) => {
  const {
    snapshot,
    liveUnits,
    driverSession,
    driverUnit,
    realGps,
    clockNowMs,
    updateDriverSession,
    startDriverService,
    endDriverService,
    injectDriverDelaySec,
    jumpDriverToStop,
    triggerHardBrakeDemo,
    triggerOffRouteDemo,
    adjustDriverPassengers,
    getHeadwayForUnit,
    sendMessage,
    markMessagesRead,
    acknowledgeMessage,
    triggerPanic,
    clearPanic,
    submitIramChecklist,
    createLocalGpsLineHere,
  } = useTransit();

  const [activeTab, setActiveTab] = useState<ConsoleTab>('operacion');
  const [followBus, setFollowBus] = useState(true);
  const [customMessage, setCustomMessage] = useState('');
  const [showSimDrawer, setShowSimDrawer] = useState(false);
  const [showIramModal, setShowIramModal] = useState(false);
  const [iramType, setIramType] = useState<'CHECK_IN' | 'CHECK_OUT'>('CHECK_IN');
  const [iramItems, setIramItems] = useState<IramChecklistItem[]>(() => DEFAULT_IRAM_ITEMS.map((i) => ({ ...i })));
  const [panicConfirmArmed, setPanicConfirmArmed] = useState(false);
  const [callBanner, setCallBanner] = useState<string | null>(null);
  const [gpsStatusToast, setGpsStatusToast] = useState<string | null>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [wakeLockActive, setWakeLockActive] = useState(false);
  const wakeLockRef = useRef<{ release: () => Promise<void> } | null>(null);
  const consoleRootRef = useRef<HTMLDivElement | null>(null);

  // Login / service setup form state
  const [formVehicleId, setFormVehicleId] = useState(driverSession.vehicleId);
  const [formDriverId, setFormDriverId] = useState(driverSession.driverId);
  const [formLineId, setFormLineId] = useState(driverSession.lineId);
  const [formRamalId, setFormRamalId] = useState(driverSession.ramalId);

  useEffect(() => {
    setFormVehicleId(driverSession.vehicleId);
    setFormDriverId(driverSession.driverId);
    setFormLineId(driverSession.lineId);
    setFormRamalId(driverSession.ramalId);
  }, [driverSession.vehicleId, driverSession.driverId, driverSession.lineId, driverSession.ramalId]);

  useEffect(() => {
    if (activeTab === 'mensajes' && driverSession.vehicleId) {
      markMessagesRead(driverSession.vehicleId);
    }
  }, [activeTab, driverSession.vehicleId, markMessagesRead]);

  // Cleanup WakeLock on unmount
  useEffect(() => {
    return () => {
      wakeLockRef.current?.release().catch(() => {});
    };
  }, []);

  const currentLine = useMemo(
    () => snapshot.lines.find((l) => l.id === driverSession.lineId) ?? snapshot.lines[0],
    [snapshot.lines, driverSession.lineId]
  );

  const currentRamal = useMemo(
    () => snapshot.ramales.find((r) => r.id === driverSession.ramalId) ?? snapshot.ramales[0],
    [snapshot.ramales, driverSession.ramalId]
  );

  const currentVehicle = useMemo(
    () => snapshot.vehicles.find((v) => v.id === driverSession.vehicleId) ?? snapshot.vehicles[0],
    [snapshot.vehicles, driverSession.vehicleId]
  );

  const currentDriver = useMemo(
    () => snapshot.drivers.find((d) => d.id === driverSession.driverId) ?? snapshot.drivers[0],
    [snapshot.drivers, driverSession.driverId]
  );

  const headway = useMemo(
    () => (driverUnit ? getHeadwayForUnit(driverUnit.vehicleId) : {}),
    [driverUnit, getHeadwayForUnit]
  );

  const unitMessages = useMemo(
    () => snapshot.messages.filter((m) => m.vehicleId === driverSession.vehicleId),
    [snapshot.messages, driverSession.vehicleId]
  );

  const unreadCentralCount = useMemo(
    () => unitMessages.filter((m) => m.from === 'CENTRAL' && !m.read).length,
    [unitMessages]
  );

  const delaySec = driverUnit?.delaySec ?? 0;
  const punctuality = classifyPunctuality(
    delaySec,
    currentRamal?.earlyToleranceSec ?? 60,
    currentRamal?.lateToleranceSec ?? 120
  );

  const nextStop = currentRamal?.stops[driverUnit?.nextStopIndex ?? 0];
  const nextControl = currentRamal?.stops[driverUnit?.nextControlPointIndex ?? 0];

  const nextControlScheduledEpoch = useMemo(() => {
    if (!driverUnit || !nextControl) return null;
    return driverUnit.departureEpochMs + nextControl.scheduledOffsetMin * 60000;
  }, [driverUnit, nextControl]);

  const gaugePct = useMemo(() => {
    // Map delaySec [-300s .. +300s] => [0% .. 100%]
    // Left = Adelantado (-), Center = 50% (00:00), Right = Atrasado (+)
    const clamped = Math.max(-300, Math.min(300, delaySec));
    return ((clamped + 300) / 600) * 100;
  }, [delaySec]);

  const handleTabSwitch = (tab: ConsoleTab) => {
    playKeyBeep(driverSession.beepsEnabled);
    setActiveTab(tab);
  };

  const handleToggleWakeLock = async () => {
    playKeyBeep(driverSession.beepsEnabled);
    const nav = navigator as Navigator & {
      wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
    };
    if (!nav.wakeLock) {
      setGpsStatusToast('Wake Lock no soportado en este navegador.');
      setTimeout(() => setGpsStatusToast(null), 3000);
      return;
    }
    if (wakeLockActive && wakeLockRef.current) {
      await wakeLockRef.current.release();
      wakeLockRef.current = null;
      setWakeLockActive(false);
    } else {
      try {
        wakeLockRef.current = await nav.wakeLock.request('screen');
        setWakeLockActive(true);
      } catch {
        setGpsStatusToast('No se pudo activar pantalla siempre encendida.');
        setTimeout(() => setGpsStatusToast(null), 3000);
      }
    }
  };

  const handleToggleFullscreen = async () => {
    playKeyBeep(driverSession.beepsEnabled);
    if (!document.fullscreenElement && consoleRootRef.current) {
      await consoleRootRef.current.requestFullscreen?.().catch(() => {});
      setIsFullscreen(true);
    } else if (document.fullscreenElement) {
      await document.exitFullscreen?.().catch(() => {});
      setIsFullscreen(false);
    }
  };

  const handleCallCentral = () => {
    playKeyBeep(driverSession.beepsEnabled);
    if ((driverUnit?.speedKmh ?? 0) > 3) {
      setCallBanner('BLOQUEO DE SEGURIDAD U+ PRO: Detenga el vehículo (0 km/h) para llamar a Central.');
      speakEfiAudio('Llamada bloqueada con vehículo en movimiento.', driverSession.efiAudioEnabled);
    } else {
      setCallBanner('Llamando a Central de Operaciones Smart Move Pro · Canal Voz VoIP activo...');
    }
    setTimeout(() => setCallBanner(null), 4500);
  };

  const handleAnnounceNextStop = () => {
    playKeyBeep(driverSession.beepsEnabled);
    const text = nextStop
      ? `Próxima parada: ${nextStop.name}, ${nextStop.intersection}. Línea ${currentLine?.code ?? ''}, ${
          currentRamal?.banderaLabel ?? ''
        }.`
      : `Línea ${currentLine?.code ?? ''} en servicio.`;
    speakEfiAudio(text, true);
  };

  const handlePanicClick = () => {
    if (!driverUnit) return;
    if (driverUnit.panicActive) {
      clearPanic(driverUnit.vehicleId);
      setPanicConfirmArmed(false);
      return;
    }
    if (!panicConfirmArmed) {
      setPanicConfirmArmed(true);
      setTimeout(() => setPanicConfirmArmed(false), 4000);
      return;
    }
    triggerPanic(driverUnit.vehicleId);
    setPanicConfirmArmed(false);
  };

  const handleSendDriverText = (e: React.FormEvent) => {
    e.preventDefault();
    if (!customMessage.trim()) return;
    playKeyBeep(driverSession.beepsEnabled);
    sendMessage({
      from: 'CONSOLA',
      vehicleId: driverSession.vehicleId,
      text: customMessage.trim(),
      priority: 'NORMAL',
    });
    setCustomMessage('');
  };

  const handleSendPreset = (code: string, label: string, priority: 'NORMAL' | 'ALTA' | 'URGENTE') => {
    playKeyBeep(driverSession.beepsEnabled);
    sendMessage({
      from: 'CONSOLA',
      vehicleId: driverSession.vehicleId,
      text: label,
      presetCode: code,
      priority,
    });
  };

  const handleSaveIram = () => {
    if (!currentVehicle || !currentDriver) return;
    playKeyBeep(driverSession.beepsEnabled);
    const passed = iramItems.every((i) => i.ok);
    submitIramChecklist({
      vehicleId: currentVehicle.id,
      interno: currentVehicle.interno,
      driverId: currentDriver.id,
      driverName: currentDriver.name,
      type: iramType,
      items: iramItems,
      passed,
      odometerKm: currentVehicle.odometerKm,
      fuelPct: Math.round(driverUnit?.fuelPct ?? currentVehicle.fuelPct),
    });
    setShowIramModal(false);
    setGpsStatusToast(`IRAM 3810 ${iramType} registrado y enviado a Smart Move Pro.`);
    setTimeout(() => setGpsStatusToast(null), 3500);
  };

  const handleCreateLocalRoute = async () => {
    playKeyBeep(driverSession.beepsEnabled);
    setGpsStatusToast('Obteniendo señal GPS del dispositivo...');
    const res = await createLocalGpsLineHere();
    setGpsStatusToast(res.message);
    setTimeout(() => setGpsStatusToast(null), 5000);
  };

  const availableRamalesForForm = useMemo(
    () => snapshot.ramales.filter((r) => r.lineId === formLineId),
    [snapshot.ramales, formLineId]
  );

  // Driver Login Gate (when service ended)
  const renderLoginScreen = () => (
    <div className="u-login-card">
      <div className="u-login-card__head">
        <div>
          <span className="eyebrow">COMPUTADORA DE ABORDO · {hardwareModel}</span>
          <h2>Inicio de Servicio · Identificación de Conductor</h2>
        </div>
        <div className="u-login-badge">NORMA IRAM 3810</div>
      </div>

      <div className="u-login-grid">
        <label className="field">
          <span>Interno / Coche</span>
          <select value={formVehicleId} onChange={(e) => setFormVehicleId(e.target.value)}>
            {snapshot.vehicles.map((v) => (
              <option key={v.id} value={v.id}>
                Interno #{v.interno} · {v.plate} ({v.terminalModel})
              </option>
            ))}
          </select>
        </label>

        <label className="field">
          <span>Chofer / Legajo</span>
          <select value={formDriverId} onChange={(e) => setFormDriverId(e.target.value)}>
            {snapshot.drivers.map((d) => (
              <option key={d.id} value={d.id}>
                Legajo {d.legajo} · {d.name}
              </option>
            ))}
          </select>
        </label>

        <label className="field">
          <span>Línea</span>
          <select
            value={formLineId}
            onChange={(e) => {
              const nextLine = e.target.value;
              setFormLineId(nextLine);
              const firstRamal = snapshot.ramales.find((r) => r.lineId === nextLine);
              if (firstRamal) setFormRamalId(firstRamal.id);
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
          <select value={formRamalId} onChange={(e) => setFormRamalId(e.target.value)}>
            {availableRamalesForForm.map((r) => (
              <option key={r.id} value={r.id}>
                {r.direction} · {r.banderaLabel} ({r.code})
              </option>
            ))}
          </select>
        </label>
      </div>

      <div className="u-login-actions">
        <button
          type="button"
          className="btn btn--secondary"
          onClick={() => {
            setIramType('CHECK_IN');
            setShowIramModal(true);
          }}
        >
          <ClipboardCheck size={18} />
          <span>Check-In IRAM 3810</span>
        </button>

        <button
          id="btn-start-driver-service"
          type="button"
          className="btn btn--primary"
          onClick={() => {
            playKeyBeep(driverSession.beepsEnabled);
            startDriverService({
              vehicleId: formVehicleId,
              driverId: formDriverId,
              lineId: formLineId,
              ramalId: formRamalId,
            });
            setActiveTab('operacion');
          }}
        >
          <Play size={18} />
          <span>Iniciar Vuelta / Despachar</span>
        </button>
      </div>
    </div>
  );

  // Core TFT / Touch Screen Content shared cleanly across U+ Touch & U+ Pro
  const renderScreenBody = () => {
    if (!driverSession.loggedIn) {
      return renderLoginScreen();
    }

    if (activeTab === 'mapa') {
      return (
        <div className="u-fullmap-stage">
          <MapView
            center={{
              lat: driverUnit?.lat ?? snapshot.centerLat,
              lng: driverUnit?.lng ?? snapshot.centerLng,
            }}
            zoom={15}
            styleId="dark"
            ramales={currentRamal ? [currentRamal] : []}
            lines={snapshot.lines}
            highlightedRamalId={currentRamal?.id}
            units={liveUnits.filter((u) => u.ramalId === currentRamal?.id)}
            selectedVehicleId={driverSession.vehicleId}
            followVehicleId={followBus ? driverSession.vehicleId : null}
            userGpsPoint={
              realGps.lat !== null && realGps.lng !== null ? { lat: realGps.lat, lng: realGps.lng } : null
            }
            userGpsAccuracyM={realGps.accuracyM}
            showGeofences={true}
            showHazards={true}
          />

          <div className="u-map-hud-top">
            <div className={`u-hud-pill u-hud-pill--${punctuality.toLowerCase()}`}>
              <span className="u-hud-pill__label">{getPunctualityLabel(punctuality)}</span>
              <strong className="mono">
                {delaySec > 0 ? '+' : delaySec < 0 ? '-' : ''}
                {formatDeviationMmSs(delaySec)}
              </strong>
            </div>

            <div className="u-hud-pill u-hud-pill--neutral">
              <Gauge size={16} />
              <strong className="mono">{driverUnit?.speedKmh ?? 0} km/h</strong>
              <span className="u-hud-pill__sub">/ {currentRamal?.speedLimitKmh ?? 50}</span>
            </div>

            <div className="u-hud-pill u-hud-pill--neutral">
              <Navigation size={15} />
              <span>
                {nextStop ? `${nextStop.name} (${formatDistance(driverUnit?.distanceToNextStopM ?? 0)})` : 'En cabecera'}
              </span>
            </div>
          </div>

          <div className="u-map-hud-bottom">
            <button
              type="button"
              className={`btn btn--sm ${followBus ? 'btn--primary' : 'btn--secondary'}`}
              onClick={() => setFollowBus((f) => !f)}
            >
              <Crosshair size={15} />
              <span>{followBus ? 'Siguiendo GPS' : 'Centrar unidad'}</span>
            </button>

            <button
              type="button"
              className="btn btn--sm btn--secondary"
              onClick={handleCreateLocalRoute}
            >
              <LocateFixed size={15} />
              <span>Crear ruta en mi GPS</span>
            </button>

            <button
              type="button"
              className="btn btn--sm btn--secondary"
              onClick={() => handleTabSwitch('operacion')}
            >
              <span>Volver a Cabina</span>
            </button>
          </div>
        </div>
      );
    }

    if (activeTab === 'controles') {
      return (
        <div className="u-subpanel">
          <div className="u-subpanel__header">
            <div>
              <h3>Puntos de Control y Paradas · {currentRamal?.code}</h3>
              <p>
                Recorrido {formatDistance(currentRamal?.totalDistanceM ?? 0)} · Duración diagrama{' '}
                {currentRamal?.totalDurationMin ?? 0} min · Progreso {driverUnit?.routeProgressPct ?? 0}%
              </p>
            </div>
            <div className="u-progress-chip mono">
              {driverUnit?.controlPointPasses.length ?? 0}/
              {currentRamal?.stops.filter((s) => s.isControlPoint).length ?? 0} PC
            </div>
          </div>

          <div className="u-table-wrap">
            <table className="u-table">
              <thead>
                <tr>
                  <th>Cód.</th>
                  <th>Parada / Control</th>
                  <th>Km</th>
                  <th>Teórico</th>
                  <th>Real</th>
                  <th>Dif.</th>
                  {driverSession.gpsMode === 'SIMULADOR' && <th>Sim</th>}
                </tr>
              </thead>
              <tbody>
                {currentRamal?.stops.map((stop, idx) => {
                  const pass = driverUnit?.controlPointPasses.find((p) => p.stopId === stop.id);
                  const schedEpoch = (driverUnit?.departureEpochMs ?? clockNowMs) + stop.scheduledOffsetMin * 60000;
                  const isNext = idx === driverUnit?.nextStopIndex;
                  const passed = (driverUnit?.routeDistanceM ?? 0) >= stop.distanceFromStartM;

                  return (
                    <tr
                      key={stop.id}
                      className={`${stop.isControlPoint ? 'u-row--control' : ''} ${isNext ? 'u-row--next' : ''} ${
                        passed ? 'u-row--passed' : ''
                      }`}
                    >
                      <td className="mono">
                        {stop.code}
                        {stop.isControlPoint && <span className="tag-pc">PC</span>}
                      </td>
                      <td>
                        <strong>{stop.name}</strong>
                        <div className="u-cell-sub">{stop.intersection}</div>
                      </td>
                      <td className="mono">{(stop.distanceFromStartM / 1000).toFixed(2)}</td>
                      <td className="mono">{formatClockHm(schedEpoch)}</td>
                      <td className="mono">{pass ? formatClockHms(pass.actualEpochMs) : passed ? 'Pasó' : '--:--'}</td>
                      <td className="mono">
                        {pass ? (
                          <span
                            className={`delta-badge delta-badge--${classifyPunctuality(
                              pass.delaySec,
                              currentRamal.earlyToleranceSec,
                              currentRamal.lateToleranceSec
                            ).toLowerCase()}`}
                          >
                            {pass.delaySec > 0 ? '+' : pass.delaySec < 0 ? '-' : ''}
                            {formatDeviationMmSs(pass.delaySec)}
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                      {driverSession.gpsMode === 'SIMULADOR' && (
                        <td>
                          <button
                            type="button"
                            className="btn-mini"
                            onClick={() => {
                              playKeyBeep(driverSession.beepsEnabled);
                              jumpDriverToStop(idx);
                            }}
                          >
                            Ir
                          </button>
                        </td>
                      )}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      );
    }

    if (activeTab === 'mensajes') {
      return (
        <div className="u-subpanel u-messages-layout">
          <div className="u-messages-feed">
            <div className="u-subpanel__header">
              <div>
                <h3>Mensajería Bidireccional · Central Smart Move Pro</h3>
                <p>Interno #{currentVehicle?.interno} · Canal GPRS/LTE encriptado</p>
              </div>
              <button type="button" className="btn btn--sm btn--secondary" onClick={handleCallCentral}>
                <PhoneCall size={14} />
                <span>Llamar Central</span>
              </button>
            </div>

            {callBanner && <div className="u-inline-alert">{callBanner}</div>}

            <div className="u-msg-list">
              {unitMessages.length === 0 ? (
                <div className="u-empty">Sin mensajes en este turno.</div>
              ) : (
                unitMessages.map((m) => (
                  <div
                    key={m.id}
                    className={`u-msg-item u-msg-item--${m.from.toLowerCase()} ${
                      m.priority === 'URGENTE' ? 'u-msg-item--urgent' : ''
                    }`}
                  >
                    <div className="u-msg-item__meta">
                      <strong>{m.from === 'CENTRAL' ? 'CENTRAL SMART MOVE' : `CONSOLA #${m.interno}`}</strong>
                      <span className="mono">{formatClockHms(m.timestampMs)}</span>
                    </div>
                    <p>{m.text}</p>
                    {m.from === 'CENTRAL' && !m.acknowledged && (
                      <button
                        type="button"
                        className="btn-mini btn-mini--accent"
                        onClick={() => {
                          playKeyBeep(driverSession.beepsEnabled);
                          acknowledgeMessage(m.id);
                        }}
                      >
                        <CheckCircle2 size={13} /> Confirmar Recibido (ACK)
                      </button>
                    )}
                    {m.acknowledged && <span className="u-msg-ack">✓ Confirmado</span>}
                  </div>
                ))
              )}
            </div>

            <form className="u-msg-composer" onSubmit={handleSendDriverText}>
              <input
                type="text"
                placeholder="Escribir mensaje libre a Central..."
                value={customMessage}
                onChange={(e) => setCustomMessage(e.target.value)}
              />
              <button type="submit" className="btn btn--primary">
                <Send size={16} />
                <span>Enviar</span>
              </button>
            </form>
          </div>

          <div className="u-presets-panel">
            <h4>Mensajes Predefinidos U+</h4>
            <div className="u-preset-grid">
              {U_PRESET_MESSAGES.map((p) => (
                <button
                  key={p.code}
                  type="button"
                  className={`u-preset-btn ${p.priority === 'URGENTE' ? 'u-preset-btn--urgent' : ''}`}
                  onClick={() => handleSendPreset(p.code, p.label, p.priority)}
                >
                  <span className="mono u-preset-code">{p.code}</span>
                  <span>{p.label}</span>
                </button>
              ))}
            </div>
          </div>
        </div>
      );
    }

    if (activeTab === 'pasajeros') {
      const cap = currentVehicle?.capacity ?? 44;
      const onBoard = driverUnit?.passengersOnBoard ?? 0;
      const loadPct = Math.min(100, Math.round((onBoard / Math.max(1, cap)) * 100));
      const fare = currentLine?.fareArs ?? 940;

      return (
        <div className="u-subpanel">
          <div className="u-subpanel__header">
            <div>
              <h3>Contador de Pasajeros & Validador MIFARE / SUBE</h3>
              <p>Integración EFISAT U+ con sensor de puertas y validador sin contacto</p>
            </div>
            <span className="mono u-progress-chip">
              Tarifa ${fare.toLocaleString('es-AR')}
            </span>
          </div>

          <div className="u-pax-grid">
            <div className="u-pax-card">
              <span className="u-metric-label">PASAJEROS A BORDO</span>
              <div className="u-pax-big mono">
                {onBoard} <small>/ {cap}</small>
              </div>
              <div className="u-load-bar">
                <div
                  className={`u-load-bar__fill ${
                    loadPct > 80 ? 'u-load-bar__fill--high' : loadPct > 50 ? 'u-load-bar__fill--med' : ''
                  }`}
                  style={{ width: `${loadPct}%` }}
                />
              </div>
              <div className="u-pax-controls">
                <button
                  type="button"
                  className="btn btn--primary"
                  onClick={() => adjustDriverPassengers(1, 0, true)}
                >
                  <CreditCard size={17} /> +1 Validar SUBE/MIFARE
                </button>
                <button
                  type="button"
                  className="btn btn--secondary"
                  onClick={() => adjustDriverPassengers(3, 0, true)}
                >
                  +3 Suben
                </button>
                <button
                  type="button"
                  className="btn btn--secondary"
                  onClick={() => adjustDriverPassengers(0, 1, false)}
                >
                  -1 Baja
                </button>
                <button
                  type="button"
                  className="btn btn--secondary"
                  onClick={() => adjustDriverPassengers(0, 5, false)}
                >
                  -5 Bajan
                </button>
              </div>
            </div>

            <div className="u-pax-stats">
              <div className="u-stat-box">
                <span>Subidas del turno</span>
                <strong className="mono">{driverUnit?.boardingsTotal ?? 0}</strong>
              </div>
              <div className="u-stat-box">
                <span>Bajadas del turno</span>
                <strong className="mono">{driverUnit?.alightingsTotal ?? 0}</strong>
              </div>
              <div className="u-stat-box">
                <span>Boletos validados</span>
                <strong className="mono">{driverUnit?.ticketsValidated ?? 0}</strong>
              </div>
              <div className="u-stat-box">
                <span>Recaudación estimada</span>
                <strong className="mono">
                  ${((driverUnit?.ticketsValidated ?? 0) * fare).toLocaleString('es-AR')}
                </strong>
              </div>
            </div>
          </div>
        </div>
      );
    }

    if (activeTab === 'servicio') {
      return (
        <div className="u-subpanel">
          <div className="u-subpanel__header">
            <div>
              <h3>Gestión de Servicio, Bandera, GPS & Norma IRAM 3810</h3>
              <p>Cambiar bandera/ramal en caliente, activar GPS real del celular o registrar checklist IRAM</p>
            </div>
          </div>

          <div className="u-service-grid">
            <div className="u-service-card">
              <h4>Cambiar Línea / Bandera / Coche</h4>
              <div className="u-login-grid">
                <label className="field">
                  <span>Interno</span>
                  <select value={formVehicleId} onChange={(e) => setFormVehicleId(e.target.value)}>
                    {snapshot.vehicles.map((v) => (
                      <option key={v.id} value={v.id}>
                        #{v.interno} · {v.plate}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span>Chofer</span>
                  <select value={formDriverId} onChange={(e) => setFormDriverId(e.target.value)}>
                    {snapshot.drivers.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.legajo} · {d.name}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="field">
                  <span>Línea</span>
                  <select
                    value={formLineId}
                    onChange={(e) => {
                      setFormLineId(e.target.value);
                      const first = snapshot.ramales.find((r) => r.lineId === e.target.value);
                      if (first) setFormRamalId(first.id);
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
                  <select value={formRamalId} onChange={(e) => setFormRamalId(e.target.value)}>
                    {availableRamalesForForm.map((r) => (
                      <option key={r.id} value={r.id}>
                        {r.direction} · {r.banderaLabel}
                      </option>
                    ))}
                  </select>
                </label>
              </div>
              <div className="u-service-actions">
                <button
                  type="button"
                  className="btn btn--primary"
                  onClick={() => {
                    playKeyBeep(driverSession.beepsEnabled);
                    startDriverService({
                      vehicleId: formVehicleId,
                      driverId: formDriverId,
                      lineId: formLineId,
                      ramalId: formRamalId,
                    });
                    setActiveTab('operacion');
                  }}
                >
                  Aplicar Bandera y Reiniciar Vuelta
                </button>
                <button type="button" className="btn btn--danger-outline" onClick={endDriverService}>
                  <LogOut size={16} /> Cerrar Turno
                </button>
              </div>
            </div>

            <div className="u-service-card">
              <h4>Navegación GPS del Celular & Hardware</h4>
              <div className="u-toggle-list">
                <button
                  type="button"
                  className={`u-toggle-row ${driverSession.gpsMode === 'GPS_REAL' ? 'u-toggle-row--on' : ''}`}
                  onClick={() => {
                    playKeyBeep(driverSession.beepsEnabled);
                    updateDriverSession({
                      gpsMode: driverSession.gpsMode === 'GPS_REAL' ? 'SIMULADOR' : 'GPS_REAL',
                    });
                  }}
                >
                  <LocateFixed size={18} />
                  <div>
                    <strong>
                      Fuente GPS: {driverSession.gpsMode === 'GPS_REAL' ? 'GPS Real del Celular' : 'Simulador en Ruta'}
                    </strong>
                    <span>
                      {driverSession.gpsMode === 'GPS_REAL'
                        ? realGps.permissionError ??
                          (realGps.lastFixMs
                            ? `Fix activo ±${realGps.accuracyM}m (${realGps.lat?.toFixed(4)}, ${realGps.lng?.toFixed(4)})`
                            : 'Buscando satélites GNSS...')
                        : 'Simulación fluida sobre traza real para pruebas'}
                    </span>
                  </div>
                </button>

                <button type="button" className="u-toggle-row" onClick={handleCreateLocalRoute}>
                  <Compass size={18} />
                  <div>
                    <strong>Crear circuito de prueba en MI ubicación GPS</strong>
                    <span>Genera una línea real alrededor de tu calle actual para probar navegación GPS</span>
                  </div>
                </button>

                <button
                  type="button"
                  className={`u-toggle-row ${wakeLockActive ? 'u-toggle-row--on' : ''}`}
                  onClick={handleToggleWakeLock}
                >
                  <Sun size={18} />
                  <div>
                    <strong>Pantalla siempre encendida (Wake Lock)</strong>
                    <span>{wakeLockActive ? 'Activo para tablero del vehículo' : 'Toque para evitar bloqueo'}</span>
                  </div>
                </button>

                <button
                  type="button"
                  className="u-toggle-row"
                  onClick={() => {
                    setIramType('CHECK_IN');
                    setShowIramModal(true);
                  }}
                >
                  <ClipboardCheck size={18} />
                  <div>
                    <strong>Formulario IRAM 3810 (Check-In / Check-Out)</strong>
                    <span>Auditoría de seguridad vial sincronizada con Smart Move Pro</span>
                  </div>
                </button>
              </div>
            </div>
          </div>
        </div>
      );
    }

    // PRIMARY DRIVING COCKPIT ('operacion')
    return (
      <div className="u-cockpit-grid">
        {/* Left/Top Primary Telemetry Column */}
        <div className="u-cockpit-primary">
          {/* Giant EFISAT Schedule Deviation Hero */}
          <section className={`u-deviation-hero u-deviation-hero--${punctuality.toLowerCase()}`}>
            <div className="u-deviation-hero__top">
              <div className="u-deviation-badge">{getPunctualityLabel(punctuality)}</div>
              <div className="u-deviation-sign">
                {delaySec > 0 ? 'ATRASO' : delaySec < 0 ? 'ADELANTO' : 'EXACTO'}
              </div>
              <div className="u-deviation-clock mono">{formatClockHms(clockNowMs)}</div>
            </div>

            <div className="u-deviation-hero__value-row">
              <span className="u-deviation-dir">
                {delaySec > 0 ? <ArrowDown size={34} /> : delaySec < 0 ? <ArrowUp size={34} /> : null}
              </span>
              <span id="driver-deviation-readout" className="u-deviation-value mono">
                {delaySec > 0 ? '+' : delaySec < 0 ? '-' : ''}
                {formatDeviationMmSs(delaySec)}
              </span>
              <span className="u-deviation-unit">min:seg</span>
            </div>

            {/* Horizontal Punctuality Balance Gauge */}
            <div className="u-deviation-gauge" aria-label="Medidor de adelanto y atraso">
              <div className="u-deviation-gauge__labels mono">
                <span>-05:00 ADEL</span>
                <span>00:00</span>
                <span>ATRASO +05:00</span>
              </div>
              <div className="u-deviation-gauge__track">
                <div className="u-deviation-gauge__zone-ok" />
                <div className="u-deviation-gauge__center" />
                <div className="u-deviation-gauge__needle" style={{ left: `${gaugePct}%` }} />
              </div>
            </div>

            <div className="u-deviation-advice">
              <span>{getPunctualityAdvice(delaySec, currentRamal?.earlyToleranceSec, currentRamal?.lateToleranceSec)}</span>
              {driverUnit?.status === 'DESVIO' && (
                <span className="u-offroute-chip">DESVÍO {driverUnit.offRouteMeters}m</span>
              )}
            </div>
          </section>

          {/* Next Control Point + Next Stop Strip */}
          <section className="u-next-strip">
            <div className="u-next-card">
              <div className="u-next-card__head">
                <span>PRÓXIMO CONTROL DE PASO</span>
                <strong className="mono">
                  {nextControlScheduledEpoch ? formatClockHm(nextControlScheduledEpoch) : '--:--'}
                </strong>
              </div>
              <div className="u-next-card__title">{nextControl?.name ?? 'Fin de vuelta'}</div>
              <div className="u-next-card__foot">
                <span className="mono">{nextControl?.code ?? 'PC'}</span>
                <span className="mono u-dist-pill">
                  {formatDistance(driverUnit?.distanceToNextControlM ?? 0)}
                </span>
              </div>
            </div>

            <div className="u-next-card">
              <div className="u-next-card__head">
                <span>PRÓXIMA PARADA</span>
                <button
                  type="button"
                  className="btn-icon-mini"
                  title="Anunciar por Efi Audio"
                  onClick={handleAnnounceNextStop}
                >
                  <Volume2 size={14} /> Efi Audio
                </button>
              </div>
              <div className="u-next-card__title">{nextStop?.name ?? 'Cabecera'}</div>
              <div className="u-next-card__foot">
                <span>{nextStop?.intersection ?? ''}</span>
                <span className="mono u-dist-pill">
                  {formatDistance(driverUnit?.distanceToNextStopM ?? 0)}
                </span>
              </div>
            </div>
          </section>

          {/* Headway Radar (Bus Ahead <-> Me <-> Bus Behind) */}
          <section className="u-headway-card">
            <div className="u-headway-card__title">
              <Radio size={14} />
              <span>ORGANIZADOR DE FRECUENCIA (HEADWAY)</span>
            </div>
            <div className="u-headway-row">
              <div className="u-headway-peer">
                <span className="u-headway-peer__dir">COCHE ATRÁS</span>
                {headway.behind ? (
                  <>
                    <strong className="mono">#{headway.behind.interno}</strong>
                    <span className="mono">
                      {headway.behind.gapMin} min · {formatDistance(headway.behind.distanceM)}
                    </span>
                  </>
                ) : (
                  <span className="u-headway-none">Sin unidad detrás</span>
                )}
              </div>

              <div className="u-headway-me">
                <span className="mono">MI COCHE</span>
                <strong className="mono">#{currentVehicle?.interno}</strong>
                <span className="mono">{driverUnit?.routeProgressPct ?? 0}% vuelta</span>
              </div>

              <div className="u-headway-peer u-headway-peer--right">
                <span className="u-headway-peer__dir">COCHE ADELANTE</span>
                {headway.ahead ? (
                  <>
                    <strong className="mono">#{headway.ahead.interno}</strong>
                    <span className="mono">
                      {headway.ahead.gapMin} min · {formatDistance(headway.ahead.distanceM)}
                    </span>
                  </>
                ) : (
                  <span className="u-headway-none">Puntero en línea</span>
                )}
              </div>
            </div>
          </section>

          {/* Telemetry Instrument Bar */}
          <section className="u-telemetry-strip">
            <div
              className={`u-instrument ${
                (driverUnit?.speedKmh ?? 0) > (currentRamal?.speedLimitKmh ?? 50) ? 'u-instrument--alert' : ''
              }`}
            >
              <Gauge size={16} />
              <div>
                <span className="u-instrument__lbl">VELOCIDAD</span>
                <strong className="mono">
                  {driverUnit?.speedKmh ?? 0} <small>km/h</small>
                </strong>
                <span className="u-instrument__sub">Máx {currentRamal?.speedLimitKmh ?? 50}</span>
              </div>
            </div>

            <div className="u-instrument">
              <Users size={16} />
              <div>
                <span className="u-instrument__lbl">PASAJEROS</span>
                <strong className="mono">
                  {driverUnit?.passengersOnBoard ?? 0}
                  <small>/{currentVehicle?.capacity ?? 44}</small>
                </strong>
                <span className="u-instrument__sub">SUBE {driverUnit?.ticketsValidated ?? 0}</span>
              </div>
            </div>

            <div className="u-instrument">
              <Activity size={16} />
              <div>
                <span className="u-instrument__lbl">ACELERÓMETRO</span>
                <strong className="mono">{driverUnit?.gForceLon.toFixed(2) ?? '0.00'} G</strong>
                <span className="u-instrument__sub">Lat {driverUnit?.gForceLat.toFixed(2) ?? '0.00'} G</span>
              </div>
            </div>

            <div className="u-instrument">
              <Fuel size={16} />
              <div>
                <span className="u-instrument__lbl">COMBUSTIBLE</span>
                <strong className="mono">{Math.round(driverUnit?.fuelPct ?? 80)}%</strong>
                <span className="u-instrument__sub">CAN-BUS OK</span>
              </div>
            </div>
          </section>
        </div>

        {/* Right Column: Live Split GPS Navigation Map + Simulator/GPS Controls */}
        <div className="u-cockpit-map-col">
          <div className="u-minimap-box">
            <MapView
              center={{
                lat: driverUnit?.lat ?? snapshot.centerLat,
                lng: driverUnit?.lng ?? snapshot.centerLng,
              }}
              zoom={14}
              styleId="dark"
              allowStyleSwitch={false}
              ramales={currentRamal ? [currentRamal] : []}
              lines={snapshot.lines}
              highlightedRamalId={currentRamal?.id}
              units={liveUnits.filter((u) => u.ramalId === currentRamal?.id)}
              selectedVehicleId={driverSession.vehicleId}
              followVehicleId={followBus ? driverSession.vehicleId : null}
              userGpsPoint={
                realGps.lat !== null && realGps.lng !== null ? { lat: realGps.lat, lng: realGps.lng } : null
              }
              showGeofences={true}
              showHazards={true}
            />
            <div className="u-minimap-overlay-top">
              <button
                type="button"
                className={`u-pill-toggle ${driverSession.gpsMode === 'GPS_REAL' ? 'u-pill-toggle--real' : ''}`}
                onClick={() => {
                  playKeyBeep(driverSession.beepsEnabled);
                  updateDriverSession({
                    gpsMode: driverSession.gpsMode === 'GPS_REAL' ? 'SIMULADOR' : 'GPS_REAL',
                  });
                }}
              >
                <LocateFixed size={13} />
                <span>{driverSession.gpsMode === 'GPS_REAL' ? 'GPS CELULAR ACTIVO' : 'MODO SIMULADOR'}</span>
              </button>
              <button
                type="button"
                className="u-pill-toggle"
                onClick={() => handleTabSwitch('mapa')}
              >
                <Maximize2 size={13} />
                <span>Mapa</span>
              </button>
            </div>
          </div>

          {/* Interactive GPS / Simulator Control Dock */}
          <div className="u-sim-dock">
            <div className="u-sim-dock__header">
              <div className="u-sim-dock__title">
                <Sliders size={14} />
                <span>
                  {driverSession.gpsMode === 'GPS_REAL'
                    ? 'Telemetría GPS Real del Dispositivo'
                    : 'Control de Simulación en Ruta'}
                </span>
              </div>
              {driverSession.gpsMode === 'SIMULADOR' && (
                <button
                  type="button"
                  className="btn-mini"
                  onClick={() => setShowSimDrawer((v) => !v)}
                >
                  {showSimDrawer ? 'Ocultar' : 'Pruebas U+'}
                </button>
              )}
            </div>

            {driverSession.gpsMode === 'GPS_REAL' ? (
              <div className="u-gps-real-info">
                {realGps.permissionError ? (
                  <p className="u-gps-error">{realGps.permissionError}</p>
                ) : (
                  <p className="mono">
                    {realGps.lastFixMs
                      ? `GNSS LOCK · ${realGps.lat?.toFixed(5)}, ${realGps.lng?.toFixed(5)} · ±${realGps.accuracyM}m`
                      : 'Esperando señal GPS del dispositivo...'}
                  </p>
                )}
                <div className="u-sim-btn-row">
                  <button type="button" className="btn-mini btn-mini--accent" onClick={handleCreateLocalRoute}>
                    <Compass size={13} /> Crear circuito en mi GPS
                  </button>
                  <button
                    type="button"
                    className="btn-mini"
                    onClick={() => updateDriverSession({ gpsMode: 'SIMULADOR' })}
                  >
                    Volver a Simulador
                  </button>
                </div>
              </div>
            ) : (
              <>
                <div className="u-sim-main-controls">
                  <button
                    type="button"
                    className={`btn-mini ${driverSession.simPaused ? 'btn-mini--accent' : ''}`}
                    onClick={() => updateDriverSession({ simPaused: !driverSession.simPaused })}
                  >
                    {driverSession.simPaused ? <Play size={13} /> : <Pause size={13} />}
                    {driverSession.simPaused ? 'Reanudar' : 'Pausar'}
                  </button>

                  <label className="u-sim-slider">
                    <span className="mono">{driverSession.simTargetSpeedKmh} km/h</span>
                    <input
                      type="range"
                      min={0}
                      max={68}
                      value={driverSession.simTargetSpeedKmh}
                      onChange={(e) => updateDriverSession({ simTargetSpeedKmh: Number(e.target.value) })}
                    />
                  </label>

                  <div className="u-speed-mult">
                    {[1, 2, 4].map((m) => (
                      <button
                        key={m}
                        type="button"
                        className={`btn-mini ${driverSession.simSpeedMultiplier === m ? 'btn-mini--accent' : ''}`}
                        onClick={() => updateDriverSession({ simSpeedMultiplier: m })}
                      >
                        {m}x
                      </button>
                    ))}
                  </div>
                </div>

                {showSimDrawer && (
                  <div className="u-sim-btn-row">
                    <button type="button" className="btn-mini" onClick={() => injectDriverDelaySec(-60)}>
                      -1m Adelanto
                    </button>
                    <button type="button" className="btn-mini" onClick={() => injectDriverDelaySec(60)}>
                      +1m Atraso
                    </button>
                    <button type="button" className="btn-mini" onClick={triggerHardBrakeDemo}>
                      Sim. Frenada
                    </button>
                    <button type="button" className="btn-mini" onClick={triggerOffRouteDemo}>
                      {driverUnit?.status === 'DESVIO' ? 'Volver a Ruta' : 'Sim. Desvío'}
                    </button>
                  </div>
                )}
              </>
            )}
          </div>
        </div>
      </div>
    );
  };

  // Top Terminal Status Strip + LED Signboard
  const renderTerminalHeader = () => (
    <div className="u-header">
      <div className="u-header__left">
        <LedSignboard
          lineCode={currentLine?.code ?? '--'}
          ledText={currentRamal?.ledText ?? 'FUERA DE SERVICIO'}
          color={hardwareModel === 'U+PRO' ? 'amber' : 'emerald'}
          compact={true}
          subLabel={`INT #${currentVehicle?.interno ?? '--'} · LEG ${currentDriver?.legajo ?? '----'} · ${
            currentDriver?.name ?? ''
          }`}
        />
      </div>

      <div className="u-header__actions">
        <button
          type="button"
          className={`u-icon-btn ${driverSession.efiAudioEnabled ? 'u-icon-btn--on' : ''}`}
          title="Activar/silenciar voz Efi Audio"
          onClick={() => {
            playKeyBeep(driverSession.beepsEnabled);
            updateDriverSession({ efiAudioEnabled: !driverSession.efiAudioEnabled });
          }}
        >
          {driverSession.efiAudioEnabled ? <Volume2 size={16} /> : <VolumeX size={16} />}
          <span>Efi Audio</span>
        </button>

        <button
          type="button"
          className="u-icon-btn"
          title="Pantalla Completa"
          onClick={handleToggleFullscreen}
        >
          {isFullscreen ? <Minimize2 size={16} /> : <Maximize2 size={16} />}
        </button>

        <button
          id="btn-sos-panic"
          type="button"
          className={`u-sos-btn ${driverUnit?.panicActive ? 'u-sos-btn--active' : ''} ${
            panicConfirmArmed ? 'u-sos-btn--armed' : ''
          }`}
          onClick={handlePanicClick}
        >
          <ShieldAlert size={16} />
          <span>
            {driverUnit?.panicActive ? 'SOS ACTIVO' : panicConfirmArmed ? 'CONFIRMAR SOS' : 'SOS'}
          </span>
        </button>
      </div>
    </div>
  );

  // IRAM 3810 Modal
  const renderIramModal = () =>
    showIramModal && (
      <div className="modal-backdrop" role="dialog" aria-modal="true">
        <div className="modal-card modal-card--wide">
          <div className="modal-card__head">
            <div>
              <span className="eyebrow">NORMA IRAM 3810 · SEGURIDAD VIAL</span>
              <h3>
                Formulario Digital {iramType === 'CHECK_IN' ? 'Check-In Pre-Servicio' : 'Check-Out Fin de Turno'}
              </h3>
            </div>
            <div className="u-iram-type-switch">
              <button
                type="button"
                className={`btn-mini ${iramType === 'CHECK_IN' ? 'btn-mini--accent' : ''}`}
                onClick={() => setIramType('CHECK_IN')}
              >
                Check-In
              </button>
              <button
                type="button"
                className={`btn-mini ${iramType === 'CHECK_OUT' ? 'btn-mini--accent' : ''}`}
                onClick={() => setIramType('CHECK_OUT')}
              >
                Check-Out
              </button>
            </div>
          </div>

          <div className="iram-checklist">
            {iramItems.map((item, idx) => (
              <label key={item.key} className={`iram-row ${!item.ok ? 'iram-row--fail' : ''}`}>
                <input
                  type="checkbox"
                  checked={item.ok}
                  onChange={() =>
                    setIramItems((prev) => prev.map((it, i) => (i === idx ? { ...it, ok: !it.ok } : it)))
                  }
                />
                <div>
                  <strong>{item.label}</strong>
                  <span className="iram-cat">{item.category}</span>
                </div>
                <span className={`iram-pill ${item.ok ? 'iram-pill--ok' : 'iram-pill--fail'}`}>
                  {item.ok ? 'APTO' : 'NOVEDAD'}
                </span>
              </label>
            ))}
          </div>

          <div className="modal-card__foot">
            <button type="button" className="btn btn--secondary" onClick={() => setShowIramModal(false)}>
              Cancelar
            </button>
            <button type="button" className="btn btn--primary" onClick={handleSaveIram}>
              <CheckCircle2 size={16} /> Registrar IRAM 3810
            </button>
          </div>
        </div>
      </div>
    );

  // HARDWARE SHELL A: EFISAT U+ PRO (Rugged industrial bezel + physical soft-keys F1..F6 + hardware LEDs)
  if (hardwareModel === 'U+PRO') {
    return (
      <div ref={consoleRootRef} className="upro-stage">
        <div className="upro-bezel">
          {/* Top Industrial Molding with Hardware Status LEDs */}
          <div className="upro-bezel__top">
            <div className="upro-brand">
              <span className="upro-brand__efisat">EFISAT</span>
              <span className="upro-brand__model">U+ PRO</span>
              <span className="upro-brand__sub">COMPUTADOR DE ABORDO · GPS/GPRS HD</span>
            </div>
            <div className="upro-leds" aria-label="Indicadores LED de hardware">
              <span className="hw-led hw-led--green">PWR</span>
              <span className={`hw-led ${driverSession.gpsMode === 'GPS_REAL' && !realGps.lastFixMs ? 'hw-led--amber' : 'hw-led--green'}`}>
                GPS
              </span>
              <span className="hw-led hw-led--cyan">GPRS</span>
              <span className={`hw-led ${unreadCentralCount > 0 ? 'hw-led--amber-blink' : 'hw-led--off'}`}>
                MSG
              </span>
              <span className={`hw-led ${driverUnit?.panicActive ? 'hw-led--red-blink' : 'hw-led--off'}`}>
                SOS
              </span>
            </div>
          </div>

          {/* Middle Section: Left Physical Soft-Keys + HD TFT Screen + Right Physical Soft-Keys */}
          <div className="upro-bezel__body">
            <div className="upro-sidekeys">
              <button
                type="button"
                className={`hw-key ${activeTab === 'operacion' ? 'hw-key--active' : ''}`}
                onClick={() => handleTabSwitch('operacion')}
              >
                <span className="hw-key__fn">F1</span>
                <span>CABINA</span>
              </button>
              <button
                type="button"
                className={`hw-key ${activeTab === 'mapa' ? 'hw-key--active' : ''}`}
                onClick={() => handleTabSwitch('mapa')}
              >
                <span className="hw-key__fn">F2</span>
                <span>MAPA</span>
              </button>
              <button
                type="button"
                className={`hw-key ${activeTab === 'controles' ? 'hw-key--active' : ''}`}
                onClick={() => handleTabSwitch('controles')}
              >
                <span className="hw-key__fn">F3</span>
                <span>PUNTOS</span>
              </button>
            </div>

            <div className="upro-tft-screen">
              {renderTerminalHeader()}
              {gpsStatusToast && <div className="u-toast">{gpsStatusToast}</div>}
              <div className="upro-tft-content">{renderScreenBody()}</div>
            </div>

            <div className="upro-sidekeys">
              <button
                type="button"
                className={`hw-key ${activeTab === 'mensajes' ? 'hw-key--active' : ''}`}
                onClick={() => handleTabSwitch('mensajes')}
              >
                <span className="hw-key__fn">F4</span>
                <span>MSJ {unreadCentralCount > 0 ? `(${unreadCentralCount})` : ''}</span>
              </button>
              <button
                type="button"
                className={`hw-key ${activeTab === 'pasajeros' ? 'hw-key--active' : ''}`}
                onClick={() => handleTabSwitch('pasajeros')}
              >
                <span className="hw-key__fn">F5</span>
                <span>SUBE/PAX</span>
              </button>
              <button
                type="button"
                className={`hw-key ${activeTab === 'servicio' ? 'hw-key--active' : ''}`}
                onClick={() => handleTabSwitch('servicio')}
              >
                <span className="hw-key__fn">F6</span>
                <span>SERVICIO</span>
              </button>
            </div>
          </div>

          {/* Bottom Physical Hardware Action Strip */}
          <div className="upro-bezel__bottom">
            <button type="button" className="hw-bottom-key" onClick={handleAnnounceNextStop}>
              <Volume2 size={14} /> EFI AUDIO
            </button>
            <button type="button" className="hw-bottom-key" onClick={handleCallCentral}>
              <PhoneCall size={14} /> VOZ CENTRAL
            </button>
            <button
              type="button"
              className="hw-bottom-key"
              onClick={() => {
                playKeyBeep(driverSession.beepsEnabled);
                setIramType('CHECK_IN');
                setShowIramModal(true);
              }}
            >
              <ClipboardCheck size={14} /> IRAM 3810
            </button>
            <button
              type="button"
              className="hw-bottom-key hw-bottom-key--sos"
              onClick={handlePanicClick}
            >
              <AlertOctagon size={14} /> {driverUnit?.panicActive ? 'CANCELAR SOS' : 'BOTÓN PÁNICO'}
            </button>
          </div>
        </div>
        {renderIramModal()}
      </div>
    );
  }

  // HARDWARE SHELL B: EFISAT U+ TOUCH (Sleek 7" Automotive Capacitive Cockpit)
  return (
    <div ref={consoleRootRef} className="utouch-shell">
      <div className="utouch-frame">
        {renderTerminalHeader()}
        {gpsStatusToast && <div className="u-toast">{gpsStatusToast}</div>}

        <div className="utouch-body">{renderScreenBody()}</div>

        {/* High-Visibility Touch Bottom Dock */}
        <nav className="utouch-dock" aria-label="Navegación U+ Touch">
          <button
            type="button"
            className={`utouch-dock__btn ${activeTab === 'operacion' ? 'utouch-dock__btn--active' : ''}`}
            onClick={() => handleTabSwitch('operacion')}
          >
            <Gauge size={19} />
            <span>Cabina</span>
          </button>
          <button
            type="button"
            className={`utouch-dock__btn ${activeTab === 'mapa' ? 'utouch-dock__btn--active' : ''}`}
            onClick={() => handleTabSwitch('mapa')}
          >
            <MapIcon size={19} />
            <span>Mapa GPS</span>
          </button>
          <button
            type="button"
            className={`utouch-dock__btn ${activeTab === 'controles' ? 'utouch-dock__btn--active' : ''}`}
            onClick={() => handleTabSwitch('controles')}
          >
            <Navigation size={19} />
            <span>Controles</span>
          </button>
          <button
            type="button"
            className={`utouch-dock__btn ${activeTab === 'mensajes' ? 'utouch-dock__btn--active' : ''}`}
            onClick={() => handleTabSwitch('mensajes')}
          >
            <MessageSquare size={19} />
            <span>Mensajes</span>
            {unreadCentralCount > 0 && <span className="dock-badge">{unreadCentralCount}</span>}
          </button>
          <button
            type="button"
            className={`utouch-dock__btn ${activeTab === 'pasajeros' ? 'utouch-dock__btn--active' : ''}`}
            onClick={() => handleTabSwitch('pasajeros')}
          >
            <Users size={19} />
            <span>Pasajeros</span>
          </button>
          <button
            type="button"
            className={`utouch-dock__btn ${activeTab === 'servicio' ? 'utouch-dock__btn--active' : ''}`}
            onClick={() => handleTabSwitch('servicio')}
          >
            <Bell size={19} />
            <span>Servicio</span>
          </button>
        </nav>
      </div>
      {renderIramModal()}
    </div>
  );
};
