import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import {
  buildLocalGpsRoute,
  createSeedData,
  generateSchedulesForRamal,
} from '../data/seedData';
import type {
  AlertEvent,
  AlertType,
  ArrivalAlarm,
  ArrivalPrediction,
  Driver,
  DriverSessionConfig,
  EcosystemSnapshot,
  Iram3810Record,
  Line,
  LiveUnitState,
  Ramal,
  RoutePoint,
  ScheduledService,
  Stop,
  TimetableDayType,
  TransitMessage,
  Vehicle,
} from '../types/transit';
import {
  playArrivalBell,
  playControlPointChime,
  playIncomingMessageBeep,
  playTicketValidBeep,
  playWarningAlarm,
  speakEfiAudio,
} from '../utils/audio';
import {
  computePolylineLengthM,
  getScheduledElapsedSecAtDistance,
  haversineDistanceM,
  interpolateAlongPolyline,
  projectPointOntoPolyline,
} from '../utils/geo';
import {
  clearSavedSnapshot,
  createSyncChannel,
  loadSnapshot,
  saveSnapshot,
} from '../utils/storage';
import { formatMinutesOfDay, getCurrentDayType, getNowMinutesOfDay } from '../utils/time';

export interface HeadwayInfo {
  ahead?: { interno: string; distanceM: number; gapMin: number; delaySec: number };
  behind?: { interno: string; distanceM: number; gapMin: number; delaySec: number };
}

export interface RealGpsStatus {
  supported: boolean;
  watching: boolean;
  permissionError: string | null;
  lastFixMs: number | null;
  lat: number | null;
  lng: number | null;
  accuracyM: number | null;
  speedKmh: number | null;
  heading: number | null;
}

interface TransitContextValue {
  snapshot: EcosystemSnapshot;
  liveUnits: LiveUnitState[];
  driverSession: DriverSessionConfig;
  driverUnit: LiveUnitState | undefined;
  realGps: RealGpsStatus;
  arrivalAlarms: ArrivalAlarm[];
  syncedTabsActive: boolean;
  clockNowMs: number;

  // Driver Session & Console Controls
  updateDriverSession: (patch: Partial<DriverSessionConfig>) => void;
  startDriverService: (params: {
    vehicleId: string;
    driverId: string;
    lineId: string;
    ramalId: string;
    serviceId?: string;
    gpsMode?: 'GPS_REAL' | 'SIMULADOR';
  }) => void;
  endDriverService: () => void;
  injectDriverDelaySec: (deltaSec: number) => void;
  jumpDriverToStop: (stopIndex: number) => void;
  triggerHardBrakeDemo: () => void;
  triggerOffRouteDemo: () => void;
  adjustDriverPassengers: (boardings: number, alightings: number, validateTicket?: boolean) => void;

  // Headway & Arrivals
  getHeadwayForUnit: (vehicleId: string) => HeadwayInfo;
  getArrivalsForStop: (stopId: string, lineIdFilter?: string) => ArrivalPrediction[];
  requestSingleUserGps: () => Promise<RoutePoint | null>;

  // Smart Move Pro Dispatch & Live Fleet
  dispatchVehicle: (params: {
    vehicleId: string;
    driverId: string;
    lineId: string;
    ramalId: string;
    serviceId?: string;
    initialProgressPct?: number;
    delaySecOffset?: number;
  }) => void;
  removeVehicleFromService: (vehicleId: string) => void;

  // Messaging & Alerts
  sendMessage: (params: {
    from: 'CENTRAL' | 'CONSOLA';
    vehicleId: string;
    text: string;
    presetCode?: string;
    priority?: 'NORMAL' | 'ALTA' | 'URGENTE';
  }) => void;
  markMessagesRead: (vehicleId?: string) => void;
  acknowledgeMessage: (messageId: string) => void;
  triggerPanic: (vehicleId: string) => void;
  clearPanic: (vehicleId: string) => void;
  acknowledgeAlert: (alertId: string) => void;
  clearAcknowledgedAlerts: () => void;

  // IRAM 3810
  submitIramChecklist: (record: Omit<Iram3810Record, 'id' | 'timestampMs'>) => void;

  // CRUD: Lines, Ramales, Schedules, Fleet, Drivers
  saveLine: (line: Line) => void;
  deleteLine: (lineId: string) => void;
  saveRamal: (ramal: Ramal) => void;
  deleteRamal: (ramalId: string) => void;
  saveSchedule: (schedule: ScheduledService) => void;
  deleteSchedule: (scheduleId: string) => void;
  bulkGenerateSchedules: (params: {
    lineId: string;
    ramalId: string;
    dayType: TimetableDayType;
    startMin: number;
    endMin: number;
    frequencyMin: number;
    prefix: string;
    replaceExisting: boolean;
  }) => void;
  saveVehicle: (vehicle: Vehicle) => void;
  deleteVehicle: (vehicleId: string) => void;
  saveDriver: (driver: Driver) => void;
  deleteDriver: (driverId: string) => void;

  // Passenger Favorites & Arrival Alarms
  toggleFavoriteStop: (stopId: string, ramalId: string, lineId: string, alias: string) => void;
  toggleArrivalAlarm: (stopId: string, lineId: string, stopName: string, lineCode: string, thresholdMin?: number) => void;
  dismissArrivalAlarm: (stopId: string, lineId: string) => void;

  // System / Backup / Local GPS Generator
  createLocalGpsLineHere: () => Promise<{ ok: boolean; message: string; ramalId?: string }>;
  importSnapshotJson: (jsonText: string) => { ok: boolean; error?: string };
  resetToFactoryData: () => void;
}

const TransitContext = createContext<TransitContextValue | null>(null);

function buildInitialLiveUnits(snapshot: EcosystemSnapshot): LiveUnitState[] {
  const now = Date.now();
  const assignments: Array<{
    vehicleId: string;
    driverId: string;
    ramalId: string;
    progressPct: number;
    delayOffsetSec: number;
    gpsSource: 'SIMULADOR' | 'FLOTA_AUTO';
    passengers: number;
  }> = [
    // Driver's active bus (Interno 201 on Line 115 IDA)
    { vehicleId: 'veh-201', driverId: 'drv-1', ramalId: 'ram-115-ida', progressPct: 26, delayOffsetSec: 28, gpsSource: 'SIMULADOR', passengers: 21 },
    // Bus ahead on Line 115 IDA
    { vehicleId: 'veh-202', driverId: 'drv-2', ramalId: 'ram-115-ida', progressPct: 68, delayOffsetSec: -75, gpsSource: 'FLOTA_AUTO', passengers: 34 },
    // Bus behind on Line 115 IDA
    { vehicleId: 'veh-203', driverId: 'drv-3', ramalId: 'ram-115-ida', progressPct: 6, delayOffsetSec: 165, gpsSource: 'FLOTA_AUTO', passengers: 14 },
    // Line 115 VUELTA
    { vehicleId: 'veh-204', driverId: 'drv-4', ramalId: 'ram-115-vta', progressPct: 44, delayOffsetSec: 15, gpsSource: 'FLOTA_AUTO', passengers: 27 },
    { vehicleId: 'veh-205', driverId: 'drv-5', ramalId: 'ram-115-vta', progressPct: 81, delayOffsetSec: -35, gpsSource: 'FLOTA_AUTO', passengers: 18 },
    // Line 122 IDA
    { vehicleId: 'veh-206', driverId: 'drv-6', ramalId: 'ram-122-ida', progressPct: 35, delayOffsetSec: 95, gpsSource: 'FLOTA_AUTO', passengers: 31 },
    { vehicleId: 'veh-207', driverId: 'drv-7', ramalId: 'ram-122-ida', progressPct: 76, delayOffsetSec: -18, gpsSource: 'FLOTA_AUTO', passengers: 22 },
    // Line K Electric
    { vehicleId: 'veh-301', driverId: 'drv-2', ramalId: 'ram-k-ida', progressPct: 29, delayOffsetSec: -12, gpsSource: 'FLOTA_AUTO', passengers: 29 },
    { vehicleId: 'veh-302', driverId: 'drv-4', ramalId: 'ram-k-ida', progressPct: 72, delayOffsetSec: 142, gpsSource: 'FLOTA_AUTO', passengers: 41 },
  ];

  const units: LiveUnitState[] = [];

  for (const a of assignments) {
    const vehicle = snapshot.vehicles.find((v) => v.id === a.vehicleId);
    const ramal = snapshot.ramales.find((r) => r.id === a.ramalId);
    if (!vehicle || !ramal || ramal.path.length < 2) continue;

    const routeDistanceM = Math.round((ramal.totalDistanceM * a.progressPct) / 100);
    const pos = interpolateAlongPolyline(ramal.path, routeDistanceM);
    const scheduledElapsedSec = getScheduledElapsedSecAtDistance(
      ramal.stops,
      routeDistanceM,
      ramal.totalDistanceM,
      ramal.totalDurationMin
    );
    const departureEpochMs = now - (scheduledElapsedSec + a.delayOffsetSec) * 1000;

    // Pre-populate passed control points so Marey Diagram & Control Point table look authentic immediately!
    const passedControls = ramal.stops
      .filter((s) => s.isControlPoint && s.distanceFromStartM <= routeDistanceM)
      .map((s) => {
        const schedEpoch = departureEpochMs + s.scheduledOffsetMin * 60000;
        const partialDelay = Math.round(
          a.delayOffsetSec * (s.distanceFromStartM / Math.max(1, routeDistanceM))
        );
        return {
          stopId: s.id,
          stopName: s.name,
          distanceFromStartM: s.distanceFromStartM,
          scheduledOffsetMin: s.scheduledOffsetMin,
          scheduledEpochMs: schedEpoch,
          actualEpochMs: schedEpoch + partialDelay * 1000,
          delaySec: partialDelay,
        };
      });

    const nextStopIdx = Math.max(
      0,
      ramal.stops.findIndex((s) => s.distanceFromStartM > routeDistanceM)
    );
    const nextCtrlIdx = Math.max(
      0,
      ramal.stops.findIndex((s) => s.isControlPoint && s.distanceFromStartM > routeDistanceM)
    );

    const nextStop = ramal.stops[nextStopIdx] ?? ramal.stops[ramal.stops.length - 1];
    const nextCtrl = ramal.stops[nextCtrlIdx] ?? ramal.stops[ramal.stops.length - 1];

    // Pre-seed breadcrumb history along already-covered route
    const trackHistory: LiveUnitState['trackHistory'] = [];
    const steps = 10;
    for (let k = 0; k <= steps; k++) {
      const dist = (routeDistanceM * k) / steps;
      const interp = interpolateAlongPolyline(ramal.path, dist);
      const schedAtK = getScheduledElapsedSecAtDistance(
        ramal.stops,
        dist,
        ramal.totalDistanceM,
        ramal.totalDurationMin
      );
      const delayAtK = Math.round(a.delayOffsetSec * (k / steps));
      trackHistory.push({
        lat: interp.lat,
        lng: interp.lng,
        timestampMs: departureEpochMs + (schedAtK + delayAtK) * 1000,
        routeDistanceM: Math.round(dist),
        delaySec: delayAtK,
        speedKmh: ramal.commercialSpeedKmh,
      });
    }

    units.push({
      vehicleId: vehicle.id,
      interno: vehicle.interno,
      driverId: a.driverId,
      lineId: ramal.lineId,
      ramalId: ramal.id,
      status: 'EN_SERVICIO',
      lat: pos.lat,
      lng: pos.lng,
      heading: pos.heading,
      speedKmh: Math.round(ramal.commercialSpeedKmh + (Math.random() * 8 - 3)),
      accuracyM: a.gpsSource === 'SIMULADOR' ? 4 : 6,
      gpsSource: a.gpsSource,
      routeDistanceM,
      routeProgressPct: a.progressPct,
      offRouteMeters: 0,
      delaySec: a.delayOffsetSec,
      departureEpochMs,
      nextStopIndex: nextStopIdx,
      nextControlPointIndex: nextCtrlIdx,
      distanceToNextStopM: Math.max(0, (nextStop?.distanceFromStartM ?? routeDistanceM) - routeDistanceM),
      distanceToNextControlM: Math.max(0, (nextCtrl?.distanceFromStartM ?? routeDistanceM) - routeDistanceM),
      passengersOnBoard: a.passengers,
      boardingsTotal: a.passengers + 12,
      alightingsTotal: 12,
      ticketsValidated: a.passengers + 11,
      fuelPct: vehicle.fuelPct,
      gForceLon: 0,
      gForceLat: 0,
      dwellRemainingSec: 0,
      controlPointPasses: passedControls,
      trackHistory,
      panicActive: false,
      lastUpdatedMs: now,
    });
  }

  return units;
}

function normalizeRamalMetrics(ramal: Ramal): Ramal {
  const totalDistanceM = Math.round(computePolylineLengthM(ramal.path));
  const speedMPerMin = Math.max(80, (ramal.commercialSpeedKmh * 1000) / 60);

  const stops: Stop[] = ramal.stops
    .map((s) => {
      if (ramal.path.length < 2) return s;
      const proj = projectPointOntoPolyline({ lat: s.lat, lng: s.lng }, ramal.path);
      const dist = Math.round(proj.distanceAlongM);
      return {
        ...s,
        distanceFromStartM: dist,
        scheduledOffsetMin:
          s.scheduledOffsetMin > 0 || dist === 0
            ? Math.round(s.scheduledOffsetMin * 10) / 10
            : Math.round((dist / speedMPerMin) * 10) / 10,
      };
    })
    .sort((a, b) => a.distanceFromStartM - b.distanceFromStartM);

  if (stops.length > 0 && ramal.path.length >= 2) {
    stops[0].distanceFromStartM = 0;
    stops[0].scheduledOffsetMin = 0;
  }

  const maxStopMin = stops.reduce((acc, s) => Math.max(acc, s.scheduledOffsetMin), 0);
  const totalDurationMin = Math.max(10, Math.round(maxStopMin || totalDistanceM / speedMPerMin));

  return {
    ...ramal,
    totalDistanceM,
    totalDurationMin,
    stops,
  };
}

export const TransitProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const tabIdRef = useRef(`tab-${Math.random().toString(36).slice(2, 9)}`);

  const [snapshot, setSnapshot] = useState<EcosystemSnapshot>(() => loadSnapshot() ?? createSeedData());
  const [liveUnits, setLiveUnits] = useState<LiveUnitState[]>(() => buildInitialLiveUnits(loadSnapshot() ?? createSeedData()));
  const [clockNowMs, setClockNowMs] = useState<number>(() => Date.now());
  const [syncedTabsActive, setSyncedTabsActive] = useState(false);

  const [driverSession, setDriverSession] = useState<DriverSessionConfig>({
    loggedIn: true,
    vehicleId: 'veh-201',
    driverId: 'drv-1',
    lineId: 'line-115',
    ramalId: 'ram-115-ida',
    gpsMode: 'SIMULADOR',
    simPaused: false,
    simSpeedMultiplier: 1.5,
    simTargetSpeedKmh: 28,
    efiAudioEnabled: true,
    beepsEnabled: true,
    iramCompleted: true,
    activeTerminalModel: 'U+TOUCH',
  });

  const [realGps, setRealGps] = useState<RealGpsStatus>({
    supported: typeof navigator !== 'undefined' && 'geolocation' in navigator,
    watching: false,
    permissionError: null,
    lastFixMs: null,
    lat: null,
    lng: null,
    accuracyM: null,
    speedKmh: null,
    heading: null,
  });

  const [arrivalAlarms, setArrivalAlarms] = useState<ArrivalAlarm[]>([]);

  const snapshotRef = useRef(snapshot);
  snapshotRef.current = snapshot;
  const driverSessionRef = useRef(driverSession);
  driverSessionRef.current = driverSession;
  const liveUnitsRef = useRef(liveUnits);
  liveUnitsRef.current = liveUnits;

  const triggeredHazardsRef = useRef<Set<string>>(new Set());
  const lastSpeedAlertMsRef = useRef<number>(0);
  const lastOffRouteAlertMsRef = useRef<number>(0);
  const lastBrakeAlertMsRef = useRef<number>(0);
  const syncChannelRef = useRef<ReturnType<typeof createSyncChannel> | null>(null);

  // Persist snapshot & broadcast to peer tabs
  const commitSnapshot = useCallback((updater: (prev: EcosystemSnapshot) => EcosystemSnapshot) => {
    setSnapshot((prev) => {
      const next = updater(prev);
      saveSnapshot(next);
      syncChannelRef.current?.post({
        type: 'SNAPSHOT_UPDATED',
        senderId: tabIdRef.current,
        snapshot: next,
      });
      return next;
    });
  }, []);

  // Multi-tab live sync setup
  useEffect(() => {
    const channel = createSyncChannel((packet) => {
      if (packet.senderId === tabIdRef.current) return;
      setSyncedTabsActive(true);
      if (packet.type === 'SNAPSHOT_UPDATED') {
        setSnapshot(packet.snapshot);
      } else if (packet.type === 'LIVE_UNITS_SYNC') {
        setLiveUnits(packet.units);
      }
    });
    syncChannelRef.current = channel;
    return () => channel.close();
  }, []);

  const pushAlert = useCallback(
    (params: {
      type: AlertType;
      severity: 'INFO' | 'WARN' | 'CRITICAL';
      vehicleId: string;
      interno: string;
      lineCode: string;
      message: string;
      lat: number;
      lng: number;
    }) => {
      const ev: AlertEvent = {
        id: `al-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        timestampMs: Date.now(),
        acknowledged: false,
        ...params,
      };
      commitSnapshot((prev) => ({
        ...prev,
        alerts: [ev, ...prev.alerts].slice(0, 80),
      }));
    },
    [commitSnapshot]
  );

  // Process a real GPS fix for the driver's active vehicle
  const applyRealGpsFix = useCallback(
    (lat: number, lng: number, accuracyM: number, speedMps: number | null, headingDeg: number | null) => {
      const session = driverSessionRef.current;
      if (!session.loggedIn || session.gpsMode !== 'GPS_REAL') return;

      const snap = snapshotRef.current;
      const ramal = snap.ramales.find((r) => r.id === session.ramalId);
      const line = snap.lines.find((l) => l.id === session.lineId);
      if (!ramal || ramal.path.length < 2) return;

      const now = Date.now();
      const proj = projectPointOntoPolyline({ lat, lng }, ramal.path);
      const routeDist = Math.round(proj.distanceAlongM);
      const offRoute = Math.round(proj.crossTrackErrorM);

      setLiveUnits((prev) =>
        prev.map((u) => {
          if (u.vehicleId !== session.vehicleId) return u;

          let speedKmh = speedMps !== null && Number.isFinite(speedMps) ? Math.round(speedMps * 3.6) : u.speedKmh;
          if (speedMps === null && u.lastUpdatedMs > 0) {
            const dtSec = Math.max(0.5, (now - u.lastUpdatedMs) / 1000);
            const movedM = haversineDistanceM({ lat: u.lat, lng: u.lng }, { lat, lng });
            speedKmh = movedM > 2 ? Math.min(110, Math.round((movedM / dtSec) * 3.6)) : 0;
          }

          const scheduledElapsedSec = getScheduledElapsedSecAtDistance(
            ramal.stops,
            routeDist,
            ramal.totalDistanceM,
            ramal.totalDurationMin
          );
          const actualElapsedSec = (now - u.departureEpochMs) / 1000;
          const delaySec = Math.round(actualElapsedSec - scheduledElapsedSec);

          const isOffRoute = offRoute > 125;
          if (isOffRoute && now - lastOffRouteAlertMsRef.current > 25000) {
            lastOffRouteAlertMsRef.current = now;
            playWarningAlarm(session.beepsEnabled);
            speakEfiAudio('Atención. Desvío de recorrido detectado.', session.efiAudioEnabled);
            pushAlert({
              type: 'DESVIO',
              severity: 'WARN',
              vehicleId: u.vehicleId,
              interno: u.interno,
              lineCode: line?.code ?? '?',
              message: `Desvío de ${offRoute} m fuera de traza en ${ramal.code}`,
              lat,
              lng,
            });
          }

          if (speedKmh > ramal.speedLimitKmh + 5 && now - lastSpeedAlertMsRef.current > 15000) {
            lastSpeedAlertMsRef.current = now;
            playWarningAlarm(session.beepsEnabled);
            speakEfiAudio(
              `Atención. Exceso de velocidad. Máxima ${ramal.speedLimitKmh} kilómetros por hora.`,
              session.efiAudioEnabled
            );
            pushAlert({
              type: 'EXCESO_VELOCIDAD',
              severity: 'WARN',
              vehicleId: u.vehicleId,
              interno: u.interno,
              lineCode: line?.code ?? '?',
              message: `Velocidad ${speedKmh} km/h (máx. ${ramal.speedLimitKmh} km/h)`,
              lat,
              lng,
            });
          }

          // Check control point geofence passage
          const passes = [...u.controlPointPasses];
          for (const stop of ramal.stops) {
            if (!stop.isControlPoint) continue;
            const alreadyLogged = passes.some((p) => p.stopId === stop.id);
            if (!alreadyLogged && haversineDistanceM({ lat, lng }, stop) <= stop.geofenceRadiusM) {
              const schedEpoch = u.departureEpochMs + stop.scheduledOffsetMin * 60000;
              passes.push({
                stopId: stop.id,
                stopName: stop.name,
                distanceFromStartM: stop.distanceFromStartM,
                scheduledOffsetMin: stop.scheduledOffsetMin,
                scheduledEpochMs: schedEpoch,
                actualEpochMs: now,
                delaySec: Math.round((now - schedEpoch) / 1000),
              });
              playControlPointChime(session.beepsEnabled);
              speakEfiAudio(`Control de paso registrado: ${stop.name}.`, session.efiAudioEnabled);
            }
          }

          // Check hazard POIs
          for (const haz of ramal.hazards) {
            const distHaz = haversineDistanceM({ lat, lng }, haz);
            const key = `${u.vehicleId}-${haz.id}`;
            if (distHaz <= haz.alertRadiusM && !triggeredHazardsRef.current.has(key)) {
              triggeredHazardsRef.current.add(key);
              playWarningAlarm(session.beepsEnabled);
              speakEfiAudio(haz.announcement, session.efiAudioEnabled);
              pushAlert({
                type: 'PELIGRO_VIAL',
                severity: 'INFO',
                vehicleId: u.vehicleId,
                interno: u.interno,
                lineCode: line?.code ?? '?',
                message: `${haz.name} (${Math.round(distHaz)} m)`,
                lat,
                lng,
              });
            }
          }

          const nextStopIdx = Math.max(
            0,
            ramal.stops.findIndex((s) => s.distanceFromStartM > routeDist)
          );
          const nextCtrlIdx = Math.max(
            0,
            ramal.stops.findIndex((s) => s.isControlPoint && s.distanceFromStartM > routeDist)
          );
          const nextStop = ramal.stops[nextStopIdx] ?? ramal.stops[ramal.stops.length - 1];
          const nextCtrl = ramal.stops[nextCtrlIdx] ?? ramal.stops[ramal.stops.length - 1];

          const trackHistory = [
            ...u.trackHistory,
            {
              lat,
              lng,
              timestampMs: now,
              routeDistanceM: routeDist,
              delaySec,
              speedKmh,
            },
          ].slice(-90);

          return {
            ...u,
            lat,
            lng,
            heading: headingDeg !== null && Number.isFinite(headingDeg) ? headingDeg : proj.heading,
            speedKmh,
            accuracyM: Math.round(accuracyM),
            gpsSource: 'GPS_REAL',
            routeDistanceM: routeDist,
            routeProgressPct:
              ramal.totalDistanceM > 0 ? Math.min(100, Math.round((routeDist / ramal.totalDistanceM) * 100)) : 0,
            offRouteMeters: offRoute,
            status: u.panicActive ? 'PANICO' : isOffRoute ? 'DESVIO' : 'EN_SERVICIO',
            delaySec,
            nextStopIndex: nextStopIdx,
            nextControlPointIndex: nextCtrlIdx,
            distanceToNextStopM: Math.max(0, (nextStop?.distanceFromStartM ?? routeDist) - routeDist),
            distanceToNextControlM: Math.max(0, (nextCtrl?.distanceFromStartM ?? routeDist) - routeDist),
            controlPointPasses: passes,
            trackHistory,
            lastUpdatedMs: now,
          };
        })
      );
    },
    [pushAlert]
  );

  // Watch Real Cellular GPS when driverSession.gpsMode === 'GPS_REAL'
  useEffect(() => {
    if (!driverSession.loggedIn || driverSession.gpsMode !== 'GPS_REAL') {
      setRealGps((prev) => ({ ...prev, watching: false }));
      return;
    }

    if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
      setRealGps((prev) => ({
        ...prev,
        supported: false,
        watching: false,
        permissionError: 'Este navegador no soporta Geolocation GPS.',
      }));
      return;
    }

    setRealGps((prev) => ({ ...prev, watching: true, permissionError: null }));

    const watchId = navigator.geolocation.watchPosition(
      (pos) => {
        const { latitude, longitude, accuracy, speed, heading } = pos.coords;
        setRealGps({
          supported: true,
          watching: true,
          permissionError: null,
          lastFixMs: Date.now(),
          lat: latitude,
          lng: longitude,
          accuracyM: Math.round(accuracy),
          speedKmh: speed !== null && Number.isFinite(speed) ? Math.round(speed * 3.6) : null,
          heading: heading !== null && Number.isFinite(heading) ? Math.round(heading) : null,
        });
        applyRealGpsFix(latitude, longitude, accuracy, speed, heading);
      },
      (err) => {
        let msg = 'Error de señal GPS.';
        if (err.code === err.PERMISSION_DENIED) msg = 'Permiso GPS denegado. Habilitá ubicación o usá Simulador.';
        if (err.code === err.POSITION_UNAVAILABLE) msg = 'Señal GPS no disponible en este momento.';
        if (err.code === err.TIMEOUT) msg = 'Tiempo de espera GPS agotado. Buscando satélites...';
        setRealGps((prev) => ({ ...prev, permissionError: msg }));
      },
      {
        enableHighAccuracy: true,
        maximumAge: 1500,
        timeout: 12000,
      }
    );

    return () => {
      navigator.geolocation.clearWatch(watchId);
    };
  }, [driverSession.loggedIn, driverSession.gpsMode, applyRealGpsFix]);

  // Real Mobile Accelerometer (3-axis harsh braking / sharp turn detection)
  useEffect(() => {
    if (!driverSession.loggedIn || driverSession.gpsMode !== 'GPS_REAL') return;
    if (typeof window === 'undefined' || !('DeviceMotionEvent' in window)) return;

    const handleMotion = (e: DeviceMotionEvent) => {
      const acc = e.acceleration;
      if (!acc || acc.x === null || acc.y === null) return;
      const gLon = +(acc.y / 9.81).toFixed(2);
      const gLat = +(acc.x / 9.81).toFixed(2);

      const now = Date.now();
      setLiveUnits((prev) =>
        prev.map((u) =>
          u.vehicleId === driverSessionRef.current.vehicleId ? { ...u, gForceLon: gLon, gForceLat: gLat } : u
        )
      );

      if ((Math.abs(gLon) > 0.48 || Math.abs(gLat) > 0.45) && now - lastBrakeAlertMsRef.current > 15000) {
        lastBrakeAlertMsRef.current = now;
        const unit = liveUnitsRef.current.find((u) => u.vehicleId === driverSessionRef.current.vehicleId);
        const line = snapshotRef.current.lines.find((l) => l.id === driverSessionRef.current.lineId);
        if (unit) {
          playWarningAlarm(driverSessionRef.current.beepsEnabled);
          pushAlert({
            type: 'FRENADA_BRUSCA',
            severity: 'WARN',
            vehicleId: unit.vehicleId,
            interno: unit.interno,
            lineCode: line?.code ?? '?',
            message: `Evento acelerómetro 3D (${Math.abs(gLon) > 0.48 ? 'Frenada brusca' : 'Giro brusco'} ${gLon}G / ${gLat}G)`,
            lat: unit.lat,
            lng: unit.lng,
          });
        }
      }
    };

    window.addEventListener('devicemotion', handleMotion);
    return () => window.removeEventListener('devicemotion', handleMotion);
  }, [driverSession.loggedIn, driverSession.gpsMode, pushAlert]);

  // 1Hz AVL Telemetry & Fleet Simulation Engine
  useEffect(() => {
    const timer = window.setInterval(() => {
      const now = Date.now();
      setClockNowMs(now);

      const snap = snapshotRef.current;
      const session = driverSessionRef.current;

      setLiveUnits((prevUnits) => {
        const nextUnits: LiveUnitState[] = prevUnits.map((unit): LiveUnitState => {
          const isDriverUnit = session.loggedIn && unit.vehicleId === session.vehicleId;
          // If driver is using real cellular GPS, only update delay ticking — position comes from watchPosition
          if (isDriverUnit && session.gpsMode === 'GPS_REAL') {
            const ramal = snap.ramales.find((r) => r.id === unit.ramalId);
            if (!ramal) return unit;
            const schedSec = getScheduledElapsedSecAtDistance(
              ramal.stops,
              unit.routeDistanceM,
              ramal.totalDistanceM,
              ramal.totalDurationMin
            );
            const delaySec = Math.round((now - unit.departureEpochMs) / 1000 - schedSec);
            return { ...unit, delaySec };
          }

          if (isDriverUnit && session.simPaused) {
            const ramal = snap.ramales.find((r) => r.id === unit.ramalId);
            if (!ramal) return { ...unit, speedKmh: 0 };
            const schedSec = getScheduledElapsedSecAtDistance(
              ramal.stops,
              unit.routeDistanceM,
              ramal.totalDistanceM,
              ramal.totalDurationMin
            );
            const delaySec = Math.round((now - unit.departureEpochMs) / 1000 - schedSec);
            return { ...unit, speedKmh: 0, delaySec, gForceLon: 0, gForceLat: 0 };
          }

          const ramal = snap.ramales.find((r) => r.id === unit.ramalId);
          const line = snap.lines.find((l) => l.id === unit.lineId);
          if (!ramal || ramal.path.length < 2 || ramal.totalDistanceM <= 0) return unit;

          // Handle stop dwell
          if (unit.dwellRemainingSec > 0) {
            const schedSec = getScheduledElapsedSecAtDistance(
              ramal.stops,
              unit.routeDistanceM,
              ramal.totalDistanceM,
              ramal.totalDurationMin
            );
            const delaySec = Math.round((now - unit.departureEpochMs) / 1000 - schedSec);
            return {
              ...unit,
              speedKmh: 0,
              dwellRemainingSec: unit.dwellRemainingSec - 1,
              delaySec,
              gForceLon: 0,
              gForceLat: 0,
              lastUpdatedMs: now,
            };
          }

          // Compute simulation speed
          const targetSpeed = isDriverUnit
            ? session.simTargetSpeedKmh
            : Math.max(14, Math.min(ramal.speedLimitKmh - 4, ramal.commercialSpeedKmh + (Math.sin(now / 9000 + Number(unit.interno)) * 7)));

          const multiplier = isDriverUnit ? session.simSpeedMultiplier : 1.0;
          const stepMeters = (targetSpeed / 3.6) * multiplier;
          let nextDist = unit.routeDistanceM + stepMeters;
          let departureEpochMs = unit.departureEpochMs;
          let controlPointPasses = [...unit.controlPointPasses];
          let trackHistory = [...unit.trackHistory];
          let passengersOnBoard = unit.passengersOnBoard;
          let boardingsTotal = unit.boardingsTotal;
          let alightingsTotal = unit.alightingsTotal;
          let ticketsValidated = unit.ticketsValidated;
          let dwellRemainingSec = 0;

          // Check if we crossed any stops during this tick
          for (const stop of ramal.stops) {
            if (stop.distanceFromStartM > unit.routeDistanceM && stop.distanceFromStartM <= nextDist) {
              // Dwell briefly at stop (shorter for driver sim when accelerated)
              dwellRemainingSec = isDriverUnit ? (multiplier > 2 ? 1 : 3) : 4;
              const board = Math.floor(Math.random() * 4);
              const alight = Math.min(passengersOnBoard, Math.floor(Math.random() * 3));
              const vehicle = snap.vehicles.find((v) => v.id === unit.vehicleId);
              const cap = vehicle?.capacity ?? 44;
              passengersOnBoard = Math.max(0, Math.min(cap, passengersOnBoard + board - alight));
              boardingsTotal += board;
              alightingsTotal += alight;
              ticketsValidated += board;

              if (stop.isControlPoint) {
                const already = controlPointPasses.some((p) => p.stopId === stop.id);
                if (!already) {
                  const schedEpoch = departureEpochMs + stop.scheduledOffsetMin * 60000;
                  const passDelay = Math.round((now - schedEpoch) / 1000);
                  controlPointPasses.push({
                    stopId: stop.id,
                    stopName: stop.name,
                    distanceFromStartM: stop.distanceFromStartM,
                    scheduledOffsetMin: stop.scheduledOffsetMin,
                    scheduledEpochMs: schedEpoch,
                    actualEpochMs: now,
                    delaySec: passDelay,
                  });
                  if (isDriverUnit) {
                    playControlPointChime(session.beepsEnabled);
                    speakEfiAudio(
                      `Control de paso: ${stop.name}.`,
                      session.efiAudioEnabled
                    );
                  }
                }
              } else if (isDriverUnit) {
                speakEfiAudio(`Parada ${stop.name}.`, session.efiAudioEnabled);
              }
            }
          }

          // Check hazard proximity for driver unit
          if (isDriverUnit) {
            for (const haz of ramal.hazards) {
              const posNow = interpolateAlongPolyline(ramal.path, nextDist);
              const dHaz = haversineDistanceM(posNow, haz);
              const key = `${unit.vehicleId}-${haz.id}`;
              if (dHaz <= haz.alertRadiusM && !triggeredHazardsRef.current.has(key)) {
                triggeredHazardsRef.current.add(key);
                playWarningAlarm(session.beepsEnabled);
                speakEfiAudio(haz.announcement, session.efiAudioEnabled);
                pushAlert({
                  type: 'PELIGRO_VIAL',
                  severity: 'INFO',
                  vehicleId: unit.vehicleId,
                  interno: unit.interno,
                  lineCode: line?.code ?? '?',
                  message: `${haz.name} (${Math.round(dHaz)} m)`,
                  lat: posNow.lat,
                  lng: posNow.lng,
                });
              }
            }

            if (targetSpeed > ramal.speedLimitKmh + 4 && now - lastSpeedAlertMsRef.current > 18000) {
              lastSpeedAlertMsRef.current = now;
              playWarningAlarm(session.beepsEnabled);
              speakEfiAudio(
                `Atención. Exceso de velocidad. Máxima ${ramal.speedLimitKmh} kilómetros por hora.`,
                session.efiAudioEnabled
              );
              pushAlert({
                type: 'EXCESO_VELOCIDAD',
                severity: 'WARN',
                vehicleId: unit.vehicleId,
                interno: unit.interno,
                lineCode: line?.code ?? '?',
                message: `Velocidad ${Math.round(targetSpeed)} km/h (máx. ${ramal.speedLimitKmh} km/h)`,
                lat: unit.lat,
                lng: unit.lng,
              });
            }
          }

          // Reached end of ramal -> start fresh turnaround trip
          if (nextDist >= ramal.totalDistanceM) {
            nextDist = 0;
            departureEpochMs = now;
            controlPointPasses = [];
            trackHistory = [];
            passengersOnBoard = Math.floor(Math.random() * 8) + 2;
            dwellRemainingSec = 5;
            if (isDriverUnit) {
              triggeredHazardsRef.current.clear();
              playControlPointChime(session.beepsEnabled);
              speakEfiAudio(
                `Cabecera alcanzada. Iniciando nueva vuelta en ${ramal.banderaLabel}.`,
                session.efiAudioEnabled
              );
            }
          }

          const pos = interpolateAlongPolyline(ramal.path, nextDist);
          const schedElapsedSec = getScheduledElapsedSecAtDistance(
            ramal.stops,
            nextDist,
            ramal.totalDistanceM,
            ramal.totalDurationMin
          );
          const actualElapsedSec = (now - departureEpochMs) / 1000;
          const delaySec = Math.round(actualElapsedSec - schedElapsedSec);

          const nextStopIdx = Math.max(
            0,
            ramal.stops.findIndex((s) => s.distanceFromStartM > nextDist)
          );
          const nextCtrlIdx = Math.max(
            0,
            ramal.stops.findIndex((s) => s.isControlPoint && s.distanceFromStartM > nextDist)
          );
          const nextStop = ramal.stops[nextStopIdx] ?? ramal.stops[ramal.stops.length - 1];
          const nextCtrl = ramal.stops[nextCtrlIdx] ?? ramal.stops[ramal.stops.length - 1];

          const lastTrack = trackHistory[trackHistory.length - 1];
          if (!lastTrack || now - lastTrack.timestampMs >= 8000) {
            trackHistory = [
              ...trackHistory,
              {
                lat: pos.lat,
                lng: pos.lng,
                timestampMs: now,
                routeDistanceM: Math.round(nextDist),
                delaySec,
                speedKmh: Math.round(targetSpeed),
              },
            ].slice(-90);
          }

          return {
            ...unit,
            lat: pos.lat,
            lng: pos.lng,
            heading: pos.heading,
            speedKmh: Math.round(targetSpeed),
            routeDistanceM: Math.round(nextDist),
            routeProgressPct: Math.min(100, Math.round((nextDist / ramal.totalDistanceM) * 100)),
            offRouteMeters: unit.status === 'DESVIO' ? unit.offRouteMeters : 0,
            status: unit.panicActive ? 'PANICO' : unit.status === 'DESVIO' ? 'DESVIO' : 'EN_SERVICIO',
            delaySec,
            departureEpochMs,
            nextStopIndex: nextStopIdx,
            nextControlPointIndex: nextCtrlIdx,
            distanceToNextStopM: Math.max(0, (nextStop?.distanceFromStartM ?? nextDist) - nextDist),
            distanceToNextControlM: Math.max(0, (nextCtrl?.distanceFromStartM ?? nextDist) - nextDist),
            passengersOnBoard,
            boardingsTotal,
            alightingsTotal,
            ticketsValidated,
            fuelPct: Math.max(5, +(unit.fuelPct - 0.002).toFixed(2)),
            gForceLon: +((Math.random() - 0.5) * 0.14).toFixed(2),
            gForceLat: +((Math.random() - 0.5) * 0.12).toFixed(2),
            dwellRemainingSec,
            controlPointPasses,
            trackHistory,
            lastUpdatedMs: now,
          };
        });

        // Periodically broadcast live unit positions across tabs (every 2 seconds)
        if (Math.floor(now / 1000) % 2 === 0) {
          syncChannelRef.current?.post({
            type: 'LIVE_UNITS_SYNC',
            senderId: tabIdRef.current,
            units: nextUnits,
          });
        }

        return nextUnits;
      });
    }, 1000);

    return () => window.clearInterval(timer);
  }, [pushAlert]);

  const driverUnit = useMemo(
    () => liveUnits.find((u) => u.vehicleId === driverSession.vehicleId),
    [liveUnits, driverSession.vehicleId]
  );

  // Headway radar calculation for a given unit
  const getHeadwayForUnit = useCallback(
    (vehicleId: string): HeadwayInfo => {
      const me = liveUnits.find((u) => u.vehicleId === vehicleId);
      if (!me) return {};
      const ramal = snapshot.ramales.find((r) => r.id === me.ramalId);
      const speedMPerMin = Math.max(140, ((ramal?.commercialSpeedKmh ?? 22) * 1000) / 60);

      const peers = liveUnits.filter((u) => u.ramalId === me.ramalId && u.vehicleId !== me.vehicleId);
      let ahead: HeadwayInfo['ahead'];
      let behind: HeadwayInfo['behind'];

      for (const peer of peers) {
        const diffM = peer.routeDistanceM - me.routeDistanceM;
        if (diffM > 0) {
          if (!ahead || diffM < ahead.distanceM) {
            ahead = {
              interno: peer.interno,
              distanceM: Math.round(diffM),
              gapMin: Math.max(1, Math.round(diffM / speedMPerMin)),
              delaySec: peer.delaySec,
            };
          }
        } else if (diffM < 0) {
          const absM = Math.abs(diffM);
          if (!behind || absM < behind.distanceM) {
            behind = {
              interno: peer.interno,
              distanceM: Math.round(absM),
              gapMin: Math.max(1, Math.round(absM / speedMPerMin)),
              delaySec: peer.delaySec,
            };
          }
        }
      }

      return { ahead, behind };
    },
    [liveUnits, snapshot.ramales]
  );

  // Live Arrival Predictions for "¿Cuándo Llega?" / "¿Cuándo Pasa?"
  const getArrivalsForStop = useCallback(
    (stopId: string, lineIdFilter?: string): ArrivalPrediction[] => {
      const predictions: ArrivalPrediction[] = [];
      const matchingRamales = snapshot.ramales.filter((r) => {
        if (lineIdFilter && r.lineId !== lineIdFilter) return false;
        return r.stops.some((s) => s.id === stopId);
      });

      const nowMin = getNowMinutesOfDay();
      const todayType = getCurrentDayType();

      for (const ramal of matchingRamales) {
        const line = snapshot.lines.find((l) => l.id === ramal.lineId);
        const stop = ramal.stops.find((s) => s.id === stopId);
        if (!line || !stop) continue;

        const speedMPerMin = Math.max(140, (ramal.commercialSpeedKmh * 1000) / 60);

        // 1) Live GPS vehicles approaching this stop
        const approachingUnits = liveUnits
          .filter((u) => u.ramalId === ramal.id && u.routeDistanceM <= stop.distanceFromStartM + 50)
          .sort((a, b) => b.routeDistanceM - a.routeDistanceM);

        for (const u of approachingUnits) {
          const vehicle = snapshot.vehicles.find((v) => v.id === u.vehicleId);
          const remainingM = Math.max(0, stop.distanceFromStartM - u.routeDistanceM);
          const effectiveSpeedMPerMin =
            u.speedKmh > 8 ? (u.speedKmh * 0.45 + ramal.commercialSpeedKmh * 0.55) * (1000 / 60) : speedMPerMin;
          const etaMinutes = Math.max(0, Math.round(remainingM / Math.max(120, effectiveSpeedMPerMin)));

          const cap = vehicle?.capacity ?? 44;
          const loadRatio = u.passengersOnBoard / Math.max(1, cap);
          const occupancyLevel: 'BAJA' | 'MEDIA' | 'ALTA' =
            loadRatio > 0.78 ? 'ALTA' : loadRatio > 0.42 ? 'MEDIA' : 'BAJA';

          predictions.push({
            unitVehicleId: u.vehicleId,
            interno: u.interno,
            lineId: line.id,
            lineCode: line.code,
            lineColor: line.color,
            ramalId: ramal.id,
            banderaLabel: ramal.banderaLabel,
            ledText: ramal.ledText,
            stopId: stop.id,
            etaMinutes,
            distanceMeters: Math.round(remainingM),
            isLiveGps: true,
            lowFloor: vehicle?.lowFloor ?? true,
            airConditioning: vehicle?.airConditioning ?? true,
            occupancyLevel,
            passengersOnBoard: u.passengersOnBoard,
            capacity: cap,
            delaySec: u.delaySec,
          });
        }

        // 2) Upcoming scheduled departures (when < 3 live arrivals)
        if (approachingUnits.length < 3) {
          const upcomingSchedules = snapshot.schedules
            .filter(
              (s) =>
                s.ramalId === ramal.id &&
                s.dayType === todayType &&
                s.active &&
                s.departureMin + stop.scheduledOffsetMin > nowMin + 2
            )
            .sort((a, b) => a.departureMin - b.departureMin)
            .slice(0, 3 - approachingUnits.length);

          for (const sch of upcomingSchedules) {
            const arrivalMinOfDay = sch.departureMin + stop.scheduledOffsetMin;
            const etaMinutes = Math.max(1, Math.round(arrivalMinOfDay - nowMin));
            predictions.push({
              lineId: line.id,
              lineCode: line.code,
              lineColor: line.color,
              ramalId: ramal.id,
              banderaLabel: ramal.banderaLabel,
              ledText: ramal.ledText,
              stopId: stop.id,
              etaMinutes,
              distanceMeters: Math.round(stop.distanceFromStartM),
              isLiveGps: false,
              lowFloor: true,
              airConditioning: true,
              occupancyLevel: 'BAJA',
              scheduledTimeLabel: formatMinutesOfDay(arrivalMinOfDay),
            });
          }
        }
      }

      return predictions.sort((a, b) => a.etaMinutes - b.etaMinutes);
    },
    [liveUnits, snapshot.lines, snapshot.ramales, snapshot.schedules, snapshot.vehicles]
  );

  // Check passenger arrival alarms every tick
  useEffect(() => {
    if (arrivalAlarms.length === 0) return;
    setArrivalAlarms((prev) =>
      prev.map((alarm) => {
        if (!alarm.active || alarm.triggered) return alarm;
        const preds = getArrivalsForStop(alarm.stopId, alarm.lineId);
        const soonest = preds[0];
        if (soonest && soonest.etaMinutes <= alarm.thresholdMin) {
          playArrivalBell(true);
          if (typeof navigator !== 'undefined' && 'vibrate' in navigator) {
            navigator.vibrate?.([220, 120, 220]);
          }
          speakEfiAudio(
            `Atención pasajero. La línea ${alarm.lineCode} está arribando a ${alarm.stopName} en ${
              soonest.etaMinutes <= 1 ? 'menos de un minuto' : `${soonest.etaMinutes} minutos`
            }.`,
            true
          );
          return { ...alarm, triggered: true };
        }
        return alarm;
      })
    );
  }, [clockNowMs, arrivalAlarms.length, getArrivalsForStop]);

  const requestSingleUserGps = useCallback((): Promise<RoutePoint | null> => {
    return new Promise((resolve) => {
      if (typeof navigator === 'undefined' || !('geolocation' in navigator)) {
        resolve(null);
        return;
      }
      navigator.geolocation.getCurrentPosition(
        (pos) => {
          const pt = { lat: pos.coords.latitude, lng: pos.coords.longitude };
          setRealGps((prev) => ({
            ...prev,
            lastFixMs: Date.now(),
            lat: pt.lat,
            lng: pt.lng,
            accuracyM: Math.round(pos.coords.accuracy),
            permissionError: null,
          }));
          resolve(pt);
        },
        () => resolve(null),
        { enableHighAccuracy: true, timeout: 10000 }
      );
    });
  }, []);

  const updateDriverSession = useCallback((patch: Partial<DriverSessionConfig>) => {
    setDriverSession((prev) => ({ ...prev, ...patch }));
  }, []);

  const dispatchVehicle = useCallback(
    (params: {
      vehicleId: string;
      driverId: string;
      lineId: string;
      ramalId: string;
      serviceId?: string;
      initialProgressPct?: number;
      delaySecOffset?: number;
    }) => {
      const snap = snapshotRef.current;
      const vehicle = snap.vehicles.find((v) => v.id === params.vehicleId);
      const ramal = snap.ramales.find((r) => r.id === params.ramalId);
      const line = snap.lines.find((l) => l.id === params.lineId);
      if (!vehicle || !ramal || ramal.path.length < 2) return;

      const now = Date.now();
      const pct = Math.max(0, Math.min(95, params.initialProgressPct ?? 0));
      const dist = Math.round((ramal.totalDistanceM * pct) / 100);
      const pos = interpolateAlongPolyline(ramal.path, dist);
      const schedSec = getScheduledElapsedSecAtDistance(
        ramal.stops,
        dist,
        ramal.totalDistanceM,
        ramal.totalDurationMin
      );
      const delayOffset = params.delaySecOffset ?? 0;
      const departureEpochMs = now - (schedSec + delayOffset) * 1000;

      const isDriverBus = params.vehicleId === driverSessionRef.current.vehicleId;
      const newUnit: LiveUnitState = {
        vehicleId: vehicle.id,
        interno: vehicle.interno,
        driverId: params.driverId,
        lineId: ramal.lineId,
        ramalId: ramal.id,
        serviceId: params.serviceId,
        status: 'EN_SERVICIO',
        lat: pos.lat,
        lng: pos.lng,
        heading: pos.heading,
        speedKmh: 0,
        accuracyM: 4,
        gpsSource: isDriverBus ? driverSessionRef.current.gpsMode : 'FLOTA_AUTO',
        routeDistanceM: dist,
        routeProgressPct: pct,
        offRouteMeters: 0,
        delaySec: delayOffset,
        departureEpochMs,
        nextStopIndex: 0,
        nextControlPointIndex: 0,
        distanceToNextStopM: ramal.stops[0]?.distanceFromStartM ?? 0,
        distanceToNextControlM: ramal.stops.find((s) => s.isControlPoint)?.distanceFromStartM ?? 0,
        passengersOnBoard: 4,
        boardingsTotal: 4,
        alightingsTotal: 0,
        ticketsValidated: 4,
        fuelPct: vehicle.fuelPct,
        gForceLon: 0,
        gForceLat: 0,
        dwellRemainingSec: 0,
        controlPointPasses: [],
        trackHistory: [
          {
            lat: pos.lat,
            lng: pos.lng,
            timestampMs: now,
            routeDistanceM: dist,
            delaySec: delayOffset,
            speedKmh: 0,
          },
        ],
        panicActive: false,
        lastUpdatedMs: now,
      };

      setLiveUnits((prev) => {
        const filtered = prev.filter((u) => u.vehicleId !== vehicle.id);
        return [newUnit, ...filtered];
      });

      if (isDriverBus) {
        triggeredHazardsRef.current.clear();
        setDriverSession((prev) => ({
          ...prev,
          loggedIn: true,
          driverId: params.driverId,
          lineId: ramal.lineId,
          ramalId: ramal.id,
          serviceId: params.serviceId,
        }));
        playIncomingMessageBeep(driverSessionRef.current.beepsEnabled);
        speakEfiAudio(
          `Nuevo despacho recibido. Línea ${line?.code ?? ''}, ${ramal.banderaLabel}.`,
          driverSessionRef.current.efiAudioEnabled
        );
      }
    },
    []
  );

  const startDriverService = useCallback(
    (params: {
      vehicleId: string;
      driverId: string;
      lineId: string;
      ramalId: string;
      serviceId?: string;
      gpsMode?: 'GPS_REAL' | 'SIMULADOR';
    }) => {
      const gpsMode = params.gpsMode ?? driverSessionRef.current.gpsMode;
      setDriverSession((prev) => ({
        ...prev,
        loggedIn: true,
        vehicleId: params.vehicleId,
        driverId: params.driverId,
        lineId: params.lineId,
        ramalId: params.ramalId,
        serviceId: params.serviceId,
        gpsMode,
        simPaused: false,
      }));
      dispatchVehicle({
        vehicleId: params.vehicleId,
        driverId: params.driverId,
        lineId: params.lineId,
        ramalId: params.ramalId,
        serviceId: params.serviceId,
        initialProgressPct: 0,
        delaySecOffset: 0,
      });
    },
    [dispatchVehicle]
  );

  const endDriverService = useCallback(() => {
    setDriverSession((prev) => ({ ...prev, loggedIn: false }));
  }, []);

  const injectDriverDelaySec = useCallback((deltaSec: number) => {
    // Increasing delay means shifting departureEpochMs earlier!
    setLiveUnits((prev) =>
      prev.map((u) =>
        u.vehicleId === driverSessionRef.current.vehicleId
          ? {
              ...u,
              departureEpochMs: u.departureEpochMs - deltaSec * 1000,
              delaySec: u.delaySec + deltaSec,
            }
          : u
      )
    );
  }, []);

  const jumpDriverToStop = useCallback((stopIndex: number) => {
    const session = driverSessionRef.current;
    const ramal = snapshotRef.current.ramales.find((r) => r.id === session.ramalId);
    if (!ramal || !ramal.stops[stopIndex]) return;
    const stop = ramal.stops[stopIndex];
    const dist = Math.max(0, stop.distanceFromStartM - 15);
    const pos = interpolateAlongPolyline(ramal.path, dist);
    setLiveUnits((prev) =>
      prev.map((u) =>
        u.vehicleId === session.vehicleId
          ? {
              ...u,
              lat: pos.lat,
              lng: pos.lng,
              heading: pos.heading,
              routeDistanceM: dist,
              routeProgressPct: ramal.totalDistanceM > 0 ? Math.round((dist / ramal.totalDistanceM) * 100) : 0,
              dwellRemainingSec: 0,
              offRouteMeters: 0,
              status: u.panicActive ? 'PANICO' : 'EN_SERVICIO',
            }
          : u
      )
    );
  }, []);

  const triggerHardBrakeDemo = useCallback(() => {
    const session = driverSessionRef.current;
    const unit = liveUnitsRef.current.find((u) => u.vehicleId === session.vehicleId);
    const line = snapshotRef.current.lines.find((l) => l.id === session.lineId);
    if (!unit) return;
    playWarningAlarm(session.beepsEnabled);
    speakEfiAudio('Alerta de seguridad vial. Frenada brusca registrada.', session.efiAudioEnabled);
    setLiveUnits((prev) =>
      prev.map((u) => (u.vehicleId === session.vehicleId ? { ...u, gForceLon: -0.68, speedKmh: 8 } : u))
    );
    pushAlert({
      type: 'FRENADA_BRUSCA',
      severity: 'WARN',
      vehicleId: unit.vehicleId,
      interno: unit.interno,
      lineCode: line?.code ?? '?',
      message: 'Frenada brusca detectada (-0.68 G · Acelerómetro 3 ejes U+)',
      lat: unit.lat,
      lng: unit.lng,
    });
  }, [pushAlert]);

  const triggerOffRouteDemo = useCallback(() => {
    const session = driverSessionRef.current;
    const unit = liveUnitsRef.current.find((u) => u.vehicleId === session.vehicleId);
    const line = snapshotRef.current.lines.find((l) => l.id === session.lineId);
    if (!unit) return;
    const togglingBack = unit.status === 'DESVIO';
    setLiveUnits((prev) =>
      prev.map((u) =>
        u.vehicleId === session.vehicleId
          ? {
              ...u,
              lat: togglingBack ? u.lat - 0.0022 : u.lat + 0.0022,
              offRouteMeters: togglingBack ? 0 : 245,
              status: u.panicActive ? 'PANICO' : togglingBack ? 'EN_SERVICIO' : 'DESVIO',
            }
          : u
      )
    );
    if (!togglingBack) {
      playWarningAlarm(session.beepsEnabled);
      speakEfiAudio('Atención. Unidad fuera de recorrido autorizado.', session.efiAudioEnabled);
      pushAlert({
        type: 'DESVIO',
        severity: 'WARN',
        vehicleId: unit.vehicleId,
        interno: unit.interno,
        lineCode: line?.code ?? '?',
        message: 'Unidad desviada 245 m fuera de corredor autorizado',
        lat: unit.lat + 0.0022,
        lng: unit.lng,
      });
    }
  }, [pushAlert]);

  const adjustDriverPassengers = useCallback((boardings: number, alightings: number, validateTicket = false) => {
    const session = driverSessionRef.current;
    const vehicle = snapshotRef.current.vehicles.find((v) => v.id === session.vehicleId);
    const cap = vehicle?.capacity ?? 44;
    if (validateTicket) {
      playTicketValidBeep(session.beepsEnabled);
    }
    setLiveUnits((prev) =>
      prev.map((u) => {
        if (u.vehicleId !== session.vehicleId) return u;
        const nextOnBoard = Math.max(0, Math.min(cap, u.passengersOnBoard + boardings - alightings));
        return {
          ...u,
          passengersOnBoard: nextOnBoard,
          boardingsTotal: u.boardingsTotal + Math.max(0, boardings),
          alightingsTotal: u.alightingsTotal + Math.max(0, alightings),
          ticketsValidated: u.ticketsValidated + (validateTicket ? Math.max(1, boardings) : 0),
        };
      })
    );
  }, []);

  const removeVehicleFromService = useCallback((vehicleId: string) => {
    setLiveUnits((prev) => prev.filter((u) => u.vehicleId !== vehicleId));
  }, []);

  const sendMessage = useCallback(
    (params: {
      from: 'CENTRAL' | 'CONSOLA';
      vehicleId: string;
      text: string;
      presetCode?: string;
      priority?: 'NORMAL' | 'ALTA' | 'URGENTE';
    }) => {
      const snap = snapshotRef.current;
      const veh = snap.vehicles.find((v) => v.id === params.vehicleId);
      const unit = liveUnitsRef.current.find((u) => u.vehicleId === params.vehicleId);
      const drv = snap.drivers.find((d) => d.id === (unit?.driverId ?? driverSessionRef.current.driverId));

      const msg: TransitMessage = {
        id: `msg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        timestampMs: Date.now(),
        from: params.from,
        vehicleId: params.vehicleId,
        interno: veh?.interno ?? '?',
        driverName: drv?.name ?? 'Sin asignar',
        text: params.text,
        presetCode: params.presetCode,
        priority: params.priority ?? 'NORMAL',
        read: false,
        acknowledged: false,
      };

      commitSnapshot((prev) => ({
        ...prev,
        messages: [msg, ...prev.messages].slice(0, 120),
      }));

      if (params.from === 'CENTRAL' && params.vehicleId === driverSessionRef.current.vehicleId) {
        playIncomingMessageBeep(driverSessionRef.current.beepsEnabled);
        speakEfiAudio(`Mensaje de Central: ${params.text}`, driverSessionRef.current.efiAudioEnabled);
      }
    },
    [commitSnapshot]
  );

  const markMessagesRead = useCallback(
    (vehicleId?: string) => {
      commitSnapshot((prev) => ({
        ...prev,
        messages: prev.messages.map((m) =>
          !vehicleId || m.vehicleId === vehicleId ? { ...m, read: true } : m
        ),
      }));
    },
    [commitSnapshot]
  );

  const acknowledgeMessage = useCallback(
    (messageId: string) => {
      commitSnapshot((prev) => ({
        ...prev,
        messages: prev.messages.map((m) =>
          m.id === messageId ? { ...m, read: true, acknowledged: true } : m
        ),
      }));
    },
    [commitSnapshot]
  );

  const triggerPanic = useCallback(
    (vehicleId: string) => {
      const unit = liveUnitsRef.current.find((u) => u.vehicleId === vehicleId);
      const line = snapshotRef.current.lines.find((l) => l.id === unit?.lineId);
      setLiveUnits((prev) =>
        prev.map((u) => (u.vehicleId === vehicleId ? { ...u, panicActive: true, status: 'PANICO' } : u))
      );
      if (unit) {
        pushAlert({
          type: 'PANICO',
          severity: 'CRITICAL',
          vehicleId,
          interno: unit.interno,
          lineCode: line?.code ?? '?',
          message: `¡ALERTA SOS PÁNICO SILENCIOSO! Interno ${unit.interno} · Lat ${unit.lat.toFixed(5)}, Lng ${unit.lng.toFixed(5)}`,
          lat: unit.lat,
          lng: unit.lng,
        });
      }
    },
    [pushAlert]
  );

  const clearPanic = useCallback((vehicleId: string) => {
    setLiveUnits((prev) =>
      prev.map((u) => (u.vehicleId === vehicleId ? { ...u, panicActive: false, status: 'EN_SERVICIO' } : u))
    );
  }, []);

  const acknowledgeAlert = useCallback(
    (alertId: string) => {
      commitSnapshot((prev) => ({
        ...prev,
        alerts: prev.alerts.map((a) => (a.id === alertId ? { ...a, acknowledged: true } : a)),
      }));
    },
    [commitSnapshot]
  );

  const clearAcknowledgedAlerts = useCallback(() => {
    commitSnapshot((prev) => ({
      ...prev,
      alerts: prev.alerts.filter((a) => !a.acknowledged),
    }));
  }, [commitSnapshot]);

  const submitIramChecklist = useCallback(
    (record: Omit<Iram3810Record, 'id' | 'timestampMs'>) => {
      const full: Iram3810Record = {
        ...record,
        id: `iram-${Date.now()}`,
        timestampMs: Date.now(),
      };
      commitSnapshot((prev) => ({
        ...prev,
        iramRecords: [full, ...prev.iramRecords].slice(0, 100),
      }));
      if (record.vehicleId === driverSessionRef.current.vehicleId) {
        setDriverSession((prev) => ({ ...prev, iramCompleted: true }));
      }
      if (!record.passed) {
        const unit = liveUnitsRef.current.find((u) => u.vehicleId === record.vehicleId);
        pushAlert({
          type: 'IRAM_FALLA',
          severity: 'WARN',
          vehicleId: record.vehicleId,
          interno: record.interno,
          lineCode: '-',
          message: `Checklist IRAM 3810 ${record.type} con novedades reportadas por ${record.driverName}`,
          lat: unit?.lat ?? snapshotRef.current.centerLat,
          lng: unit?.lng ?? snapshotRef.current.centerLng,
        });
      }
    },
    [commitSnapshot, pushAlert]
  );

  // CRUD methods
  const saveLine = useCallback(
    (line: Line) => {
      commitSnapshot((prev) => {
        const exists = prev.lines.some((l) => l.id === line.id);
        return {
          ...prev,
          lines: exists ? prev.lines.map((l) => (l.id === line.id ? line : l)) : [...prev.lines, line],
        };
      });
    },
    [commitSnapshot]
  );

  const deleteLine = useCallback(
    (lineId: string) => {
      commitSnapshot((prev) => ({
        ...prev,
        lines: prev.lines.filter((l) => l.id !== lineId),
        ramales: prev.ramales.filter((r) => r.lineId !== lineId),
        schedules: prev.schedules.filter((s) => s.lineId !== lineId),
      }));
    },
    [commitSnapshot]
  );

  const saveRamal = useCallback(
    (ramal: Ramal) => {
      const normalized = normalizeRamalMetrics(ramal);
      commitSnapshot((prev) => {
        const exists = prev.ramales.some((r) => r.id === normalized.id);
        return {
          ...prev,
          ramales: exists
            ? prev.ramales.map((r) => (r.id === normalized.id ? normalized : r))
            : [...prev.ramales, normalized],
        };
      });
    },
    [commitSnapshot]
  );

  const deleteRamal = useCallback(
    (ramalId: string) => {
      commitSnapshot((prev) => ({
        ...prev,
        ramales: prev.ramales.filter((r) => r.id !== ramalId),
        schedules: prev.schedules.filter((s) => s.ramalId !== ramalId),
      }));
    },
    [commitSnapshot]
  );

  const saveSchedule = useCallback(
    (schedule: ScheduledService) => {
      commitSnapshot((prev) => {
        const exists = prev.schedules.some((s) => s.id === schedule.id);
        const list = exists
          ? prev.schedules.map((s) => (s.id === schedule.id ? schedule : s))
          : [...prev.schedules, schedule];
        return {
          ...prev,
          schedules: list.sort((a, b) => a.departureMin - b.departureMin),
        };
      });
    },
    [commitSnapshot]
  );

  const deleteSchedule = useCallback(
    (scheduleId: string) => {
      commitSnapshot((prev) => ({
        ...prev,
        schedules: prev.schedules.filter((s) => s.id !== scheduleId),
      }));
    },
    [commitSnapshot]
  );

  const bulkGenerateSchedules = useCallback(
    (params: {
      lineId: string;
      ramalId: string;
      dayType: TimetableDayType;
      startMin: number;
      endMin: number;
      frequencyMin: number;
      prefix: string;
      replaceExisting: boolean;
    }) => {
      commitSnapshot((prev) => {
        const generated = generateSchedulesForRamal(
          params.lineId,
          params.ramalId,
          params.dayType,
          params.startMin,
          params.endMin,
          Math.max(2, params.frequencyMin),
          params.prefix,
          prev.vehicles.filter((v) => v.active).map((v) => v.id),
          prev.drivers.filter((d) => d.active).map((d) => d.id)
        );
        const retained = params.replaceExisting
          ? prev.schedules.filter((s) => !(s.ramalId === params.ramalId && s.dayType === params.dayType))
          : prev.schedules;
        return {
          ...prev,
          schedules: [...retained, ...generated].sort((a, b) => a.departureMin - b.departureMin),
        };
      });
    },
    [commitSnapshot]
  );

  const saveVehicle = useCallback(
    (vehicle: Vehicle) => {
      commitSnapshot((prev) => {
        const exists = prev.vehicles.some((v) => v.id === vehicle.id);
        return {
          ...prev,
          vehicles: exists ? prev.vehicles.map((v) => (v.id === vehicle.id ? vehicle : v)) : [...prev.vehicles, vehicle],
        };
      });
    },
    [commitSnapshot]
  );

  const deleteVehicle = useCallback(
    (vehicleId: string) => {
      commitSnapshot((prev) => ({
        ...prev,
        vehicles: prev.vehicles.filter((v) => v.id !== vehicleId),
      }));
      setLiveUnits((prev) => prev.filter((u) => u.vehicleId !== vehicleId));
    },
    [commitSnapshot]
  );

  const saveDriver = useCallback(
    (driver: Driver) => {
      commitSnapshot((prev) => {
        const exists = prev.drivers.some((d) => d.id === driver.id);
        return {
          ...prev,
          drivers: exists ? prev.drivers.map((d) => (d.id === driver.id ? driver : d)) : [...prev.drivers, driver],
        };
      });
    },
    [commitSnapshot]
  );

  const deleteDriver = useCallback(
    (driverId: string) => {
      commitSnapshot((prev) => ({
        ...prev,
        drivers: prev.drivers.filter((d) => d.id !== driverId),
      }));
    },
    [commitSnapshot]
  );

  // Passenger favorites & arrival alarms
  const toggleFavoriteStop = useCallback(
    (stopId: string, ramalId: string, lineId: string, alias: string) => {
      commitSnapshot((prev) => {
        const exists = prev.favorites.some((f) => f.stopId === stopId);
        return {
          ...prev,
          favorites: exists
            ? prev.favorites.filter((f) => f.stopId !== stopId)
            : [{ stopId, ramalId, lineId, alias, createdAtMs: Date.now() }, ...prev.favorites],
        };
      });
    },
    [commitSnapshot]
  );

  const toggleArrivalAlarm = useCallback(
    (stopId: string, lineId: string, stopName: string, lineCode: string, thresholdMin = 2) => {
      setArrivalAlarms((prev) => {
        const exists = prev.some((a) => a.stopId === stopId && a.lineId === lineId);
        if (exists) {
          return prev.filter((a) => !(a.stopId === stopId && a.lineId === lineId));
        }
        return [
          ...prev,
          { stopId, lineId, stopName, lineCode, thresholdMin, active: true, triggered: false },
        ];
      });
    },
    []
  );

  const dismissArrivalAlarm = useCallback((stopId: string, lineId: string) => {
    setArrivalAlarms((prev) => prev.filter((a) => !(a.stopId === stopId && a.lineId === lineId)));
  }, []);

  const createLocalGpsLineHere = useCallback(async () => {
    const pos = await requestSingleUserGps();
    if (!pos) {
      return {
        ok: false,
        message: 'No se pudo obtener tu ubicación GPS. Verificá los permisos de ubicación del navegador.',
      };
    }
    const { line, ramal } = buildLocalGpsRoute(pos.lat, pos.lng);
    commitSnapshot((prev) => {
      const sch = generateSchedulesForRamal(
        line.id,
        ramal.id,
        getCurrentDayType(),
        360,
        1380,
        10,
        'GPS',
        prev.vehicles.slice(0, 2).map((v) => v.id),
        prev.drivers.slice(0, 2).map((d) => d.id)
      );
      return {
        ...prev,
        cityName: 'Mi Zona · Circuito GPS Real',
        centerLat: pos.lat,
        centerLng: pos.lng,
        lines: [line, ...prev.lines],
        ramales: [ramal, ...prev.ramales],
        schedules: [...sch, ...prev.schedules],
      };
    });

    // Immediately dispatch driver bus onto this local GPS route
    setTimeout(() => {
      startDriverService({
        vehicleId: driverSessionRef.current.vehicleId,
        driverId: driverSessionRef.current.driverId,
        lineId: line.id,
        ramalId: ramal.id,
        gpsMode: 'GPS_REAL',
      });
    }, 100);

    return {
      ok: true,
      message: `Línea GPS creada en (${pos.lat.toFixed(4)}, ${pos.lng.toFixed(4)}) y cargada en U+ Touch/Pro.`,
      ramalId: ramal.id,
    };
  }, [commitSnapshot, requestSingleUserGps, startDriverService]);

  const importSnapshotJson = useCallback(
    (jsonText: string): { ok: boolean; error?: string } => {
      try {
        const parsed = JSON.parse(jsonText) as EcosystemSnapshot;
        if (!parsed || !Array.isArray(parsed.lines) || !Array.isArray(parsed.ramales)) {
          return { ok: false, error: 'El archivo JSON no tiene una estructura AVL-PRO válida.' };
        }
        commitSnapshot(() => parsed);
        setLiveUnits(buildInitialLiveUnits(parsed));
        return { ok: true };
      } catch {
        return { ok: false, error: 'Error al leer el JSON. Verificá el formato del archivo.' };
      }
    },
    [commitSnapshot]
  );

  const resetToFactoryData = useCallback(() => {
    clearSavedSnapshot();
    const fresh = createSeedData();
    commitSnapshot(() => fresh);
    setLiveUnits(buildInitialLiveUnits(fresh));
    setDriverSession((prev) => ({
      ...prev,
      loggedIn: true,
      vehicleId: 'veh-201',
      driverId: 'drv-1',
      lineId: 'line-115',
      ramalId: 'ram-115-ida',
      gpsMode: 'SIMULADOR',
      simPaused: false,
    }));
  }, [commitSnapshot]);

  const value = useMemo<TransitContextValue>(
    () => ({
      snapshot,
      liveUnits,
      driverSession,
      driverUnit,
      realGps,
      arrivalAlarms,
      syncedTabsActive,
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
      getArrivalsForStop,
      requestSingleUserGps,
      dispatchVehicle,
      removeVehicleFromService,
      sendMessage,
      markMessagesRead,
      acknowledgeMessage,
      triggerPanic,
      clearPanic,
      acknowledgeAlert,
      clearAcknowledgedAlerts,
      submitIramChecklist,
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
      toggleFavoriteStop,
      toggleArrivalAlarm,
      dismissArrivalAlarm,
      createLocalGpsLineHere,
      importSnapshotJson,
      resetToFactoryData,
    }),
    [
      snapshot,
      liveUnits,
      driverSession,
      driverUnit,
      realGps,
      arrivalAlarms,
      syncedTabsActive,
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
      getArrivalsForStop,
      requestSingleUserGps,
      dispatchVehicle,
      removeVehicleFromService,
      sendMessage,
      markMessagesRead,
      acknowledgeMessage,
      triggerPanic,
      clearPanic,
      acknowledgeAlert,
      clearAcknowledgedAlerts,
      submitIramChecklist,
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
      toggleFavoriteStop,
      toggleArrivalAlarm,
      dismissArrivalAlarm,
      createLocalGpsLineHere,
      importSnapshotJson,
      resetToFactoryData,
    ]
  );

  return <TransitContext.Provider value={value}>{children}</TransitContext.Provider>;
};

export function useTransit(): TransitContextValue {
  const ctx = useContext(TransitContext);
  if (!ctx) throw new Error('useTransit must be used within TransitProvider');
  return ctx;
}
