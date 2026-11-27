export type AppModule = 'u-touch' | 'u-pro' | 'smartmove' | 'cuandollega';

export type Direction = 'IDA' | 'VUELTA';

export type TimetableDayType = 'HABIL' | 'SABADO' | 'DOMINGO';

export type PunctualityStatus = 'EN_HORARIO' | 'ADELANTADO' | 'ATRASADO' | 'ATRASO_CRITICO';

export type VehicleStatus =
  | 'EN_SERVICIO'
  | 'EN_CABECERA'
  | 'FUERA_DE_SERVICIO'
  | 'DESVIO'
  | 'PANICO'
  | 'AVERIA';

export type GpsSourceMode = 'GPS_REAL' | 'SIMULADOR' | 'FLOTA_AUTO';

export interface RoutePoint {
  lat: number;
  lng: number;
}

export interface Stop {
  id: string;
  code: string;
  name: string;
  intersection: string;
  lat: number;
  lng: number;
  isControlPoint: boolean;
  geofenceRadiusM: number;
  distanceFromStartM: number;
  scheduledOffsetMin: number;
  accessible: boolean;
  shelter: boolean;
}

export interface HazardPoi {
  id: string;
  name: string;
  type: 'FERROCARRIL' | 'ESCUELA' | 'CURVA_PELIGROSA' | 'VELOCIDAD_REDUCIDA';
  lat: number;
  lng: number;
  alertRadiusM: number;
  speedLimitKmh?: number;
  announcement: string;
}

export interface Ramal {
  id: string;
  lineId: string;
  code: string;
  name: string;
  banderaLabel: string;
  ledText: string;
  direction: Direction;
  color: string;
  speedLimitKmh: number;
  earlyToleranceSec: number;
  lateToleranceSec: number;
  commercialSpeedKmh: number;
  totalDistanceM: number;
  totalDurationMin: number;
  path: RoutePoint[];
  stops: Stop[];
  hazards: HazardPoi[];
}

export interface Line {
  id: string;
  code: string;
  name: string;
  operator: string;
  color: string;
  fareArs: number;
  active: boolean;
}

export interface ScheduledService {
  id: string;
  serviceCode: string;
  lineId: string;
  ramalId: string;
  dayType: TimetableDayType;
  departureMin: number; // minutes from 00:00 (0..1439)
  assignedVehicleId?: string;
  assignedDriverId?: string;
  active: boolean;
}

export interface Vehicle {
  id: string;
  interno: string;
  plate: string;
  chassis: string;
  capacity: number;
  lowFloor: boolean;
  airConditioning: boolean;
  terminalModel: 'U+TOUCH' | 'U+PRO';
  fuelPct: number;
  odometerKm: number;
  active: boolean;
}

export interface Driver {
  id: string;
  legajo: string;
  name: string;
  license: string;
  phone: string;
  iramScore: number;
  active: boolean;
}

export interface ControlPointPass {
  stopId: string;
  stopName: string;
  distanceFromStartM: number;
  scheduledOffsetMin: number;
  scheduledEpochMs: number;
  actualEpochMs: number;
  delaySec: number;
}

export interface TelemetryTrackPoint {
  lat: number;
  lng: number;
  timestampMs: number;
  routeDistanceM: number;
  delaySec: number;
  speedKmh: number;
}

export interface LiveUnitState {
  vehicleId: string;
  interno: string;
  driverId: string;
  lineId: string;
  ramalId: string;
  serviceId?: string;
  status: VehicleStatus;
  lat: number;
  lng: number;
  heading: number;
  speedKmh: number;
  accuracyM: number;
  gpsSource: GpsSourceMode;
  routeDistanceM: number;
  routeProgressPct: number;
  offRouteMeters: number;
  delaySec: number; // > 0 atrasado, < 0 adelantado
  departureEpochMs: number;
  nextStopIndex: number;
  nextControlPointIndex: number;
  distanceToNextStopM: number;
  distanceToNextControlM: number;
  passengersOnBoard: number;
  boardingsTotal: number;
  alightingsTotal: number;
  ticketsValidated: number;
  fuelPct: number;
  gForceLon: number;
  gForceLat: number;
  dwellRemainingSec: number;
  controlPointPasses: ControlPointPass[];
  trackHistory: TelemetryTrackPoint[];
  panicActive: boolean;
  lastUpdatedMs: number;
}

export interface TransitMessage {
  id: string;
  timestampMs: number;
  from: 'CENTRAL' | 'CONSOLA';
  vehicleId: string;
  interno: string;
  driverName: string;
  text: string;
  presetCode?: string;
  priority: 'NORMAL' | 'ALTA' | 'URGENTE';
  read: boolean;
  acknowledged: boolean;
}

export type AlertType =
  | 'PANICO'
  | 'EXCESO_VELOCIDAD'
  | 'DESVIO'
  | 'FRENADA_BRUSCA'
  | 'ATRASO_CRITICO'
  | 'ADELANTO_CRITICO'
  | 'IRAM_FALLA'
  | 'PELIGRO_VIAL';

export interface AlertEvent {
  id: string;
  timestampMs: number;
  type: AlertType;
  severity: 'INFO' | 'WARN' | 'CRITICAL';
  vehicleId: string;
  interno: string;
  lineCode: string;
  message: string;
  lat: number;
  lng: number;
  acknowledged: boolean;
}

export interface IramChecklistItem {
  key: string;
  label: string;
  category: 'SEGURIDAD' | 'MECANICA' | 'DOCUMENTACION' | 'EQUIPO_AVL';
  ok: boolean;
  note?: string;
}

export interface Iram3810Record {
  id: string;
  timestampMs: number;
  vehicleId: string;
  interno: string;
  driverId: string;
  driverName: string;
  type: 'CHECK_IN' | 'CHECK_OUT';
  items: IramChecklistItem[];
  passed: boolean;
  odometerKm: number;
  fuelPct: number;
}

export interface PassengerFavorite {
  stopId: string;
  ramalId: string;
  lineId: string;
  alias: string;
  createdAtMs: number;
}

export interface ArrivalAlarm {
  stopId: string;
  lineId: string;
  stopName: string;
  lineCode: string;
  thresholdMin: number;
  active: boolean;
  triggered: boolean;
}

export interface ArrivalPrediction {
  unitVehicleId?: string;
  interno?: string;
  lineId: string;
  lineCode: string;
  lineColor: string;
  ramalId: string;
  banderaLabel: string;
  ledText: string;
  stopId: string;
  etaMinutes: number;
  distanceMeters: number;
  isLiveGps: boolean;
  lowFloor: boolean;
  airConditioning: boolean;
  occupancyLevel: 'BAJA' | 'MEDIA' | 'ALTA';
  passengersOnBoard?: number;
  capacity?: number;
  scheduledTimeLabel?: string;
  delaySec?: number;
}

export interface DriverSessionConfig {
  loggedIn: boolean;
  vehicleId: string;
  driverId: string;
  lineId: string;
  ramalId: string;
  serviceId?: string;
  gpsMode: 'GPS_REAL' | 'SIMULADOR';
  simPaused: boolean;
  simSpeedMultiplier: number; // 0.5 .. 8
  simTargetSpeedKmh: number; // 0 .. 70
  efiAudioEnabled: boolean;
  beepsEnabled: boolean;
  iramCompleted: boolean;
  activeTerminalModel: 'U+TOUCH' | 'U+PRO';
}

export interface EcosystemSnapshot {
  version: number;
  cityName: string;
  centerLat: number;
  centerLng: number;
  lines: Line[];
  ramales: Ramal[];
  schedules: ScheduledService[];
  vehicles: Vehicle[];
  drivers: Driver[];
  messages: TransitMessage[];
  alerts: AlertEvent[];
  iramRecords: Iram3810Record[];
  favorites: PassengerFavorite[];
}
