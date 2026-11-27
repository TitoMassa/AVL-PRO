import type {
  Driver,
  EcosystemSnapshot,
  Iram3810Record,
  IramChecklistItem,
  Line,
  Ramal,
  RoutePoint,
  ScheduledService,
  Stop,
  TimetableDayType,
  TransitMessage,
  Vehicle,
} from '../types/transit';
import { computePolylineLengthM, projectPointOntoPolyline } from '../utils/geo';

function buildRamal(params: {
  id: string;
  lineId: string;
  code: string;
  name: string;
  banderaLabel: string;
  ledText: string;
  direction: 'IDA' | 'VUELTA';
  color: string;
  speedLimitKmh: number;
  commercialSpeedKmh: number;
  path: RoutePoint[];
  rawStops: Array<{
    id: string;
    code: string;
    name: string;
    intersection: string;
    lat: number;
    lng: number;
    isControlPoint: boolean;
    accessible?: boolean;
    shelter?: boolean;
  }>;
  hazards?: Ramal['hazards'];
}): Ramal {
  const totalDistanceM = Math.round(computePolylineLengthM(params.path));
  const speedMPerMin = (params.commercialSpeedKmh * 1000) / 60;

  const stops: Stop[] = params.rawStops
    .map((s) => {
      const proj = projectPointOntoPolyline({ lat: s.lat, lng: s.lng }, params.path);
      const dist = Math.round(proj.distanceAlongM);
      return {
        id: s.id,
        code: s.code,
        name: s.name,
        intersection: s.intersection,
        lat: s.lat,
        lng: s.lng,
        isControlPoint: s.isControlPoint,
        geofenceRadiusM: s.isControlPoint ? 85 : 55,
        distanceFromStartM: dist,
        scheduledOffsetMin: Math.round((dist / speedMPerMin) * 10) / 10,
        accessible: s.accessible ?? true,
        shelter: s.shelter ?? true,
      };
    })
    .sort((a, b) => a.distanceFromStartM - b.distanceFromStartM);

  if (stops.length > 0) {
    stops[0].distanceFromStartM = 0;
    stops[0].scheduledOffsetMin = 0;
    stops[stops.length - 1].distanceFromStartM = totalDistanceM;
  }

  const totalDurationMin = Math.max(
    12,
    Math.round(stops.length > 0 ? stops[stops.length - 1].scheduledOffsetMin : totalDistanceM / speedMPerMin)
  );

  return {
    id: params.id,
    lineId: params.lineId,
    code: params.code,
    name: params.name,
    banderaLabel: params.banderaLabel,
    ledText: params.ledText,
    direction: params.direction,
    color: params.color,
    speedLimitKmh: params.speedLimitKmh,
    earlyToleranceSec: 60,
    lateToleranceSec: 120,
    commercialSpeedKmh: params.commercialSpeedKmh,
    totalDistanceM,
    totalDurationMin,
    path: params.path,
    stops,
    hazards: params.hazards ?? [],
  };
}

export const DEFAULT_IRAM_ITEMS: IramChecklistItem[] = [
  { key: 'frenos', label: 'Sistema de frenos de servicio y estacionamiento', category: 'SEGURIDAD', ok: true },
  { key: 'luces', label: 'Luces reglamentarias, balizas y tablero', category: 'SEGURIDAD', ok: true },
  { key: 'neumaticos', label: 'Presión y dibujo de neumáticos', category: 'MECANICA', ok: true },
  { key: 'puertas', label: 'Apertura/cierre neumático de puertas y trabas', category: 'SEGURIDAD', ok: true },
  { key: 'matafuegos', label: 'Matafuego vigente, botiquín y balizas triangulares', category: 'SEGURIDAD', ok: true },
  { key: 'rampa', label: 'Rampa piso bajo y espacio PMR operativo', category: 'SEGURIDAD', ok: true },
  { key: 'limpiaparabrisas', label: 'Espejos retrovisores y limpiaparabrisas', category: 'MECANICA', ok: true },
  { key: 'documentacion', label: 'Licencia D2, seguro, RTO y habilitación municipal', category: 'DOCUMENTACION', ok: true },
  { key: 'equipo_avl', label: 'Consola EFISAT U+ con señal GPS/GPRS y botón SOS', category: 'EQUIPO_AVL', ok: true },
  { key: 'validador', label: 'Validador SUBE/MIFARE y cartel LED de ramal', category: 'EQUIPO_AVL', ok: true },
];

export const U_PRESET_MESSAGES: Array<{ code: string; label: string; priority: 'NORMAL' | 'ALTA' | 'URGENTE' }> = [
  { code: 'M01', label: 'Tránsito pesado / congestión en corredor', priority: 'NORMAL' },
  { code: 'M02', label: 'Desvío obligatorio por corte de calzada', priority: 'ALTA' },
  { code: 'M03', label: 'Unidad con capacidad completa · Refuerzo', priority: 'NORMAL' },
  { code: 'M04', label: 'Falla mecánica menor · Continúa en marcha', priority: 'ALTA' },
  { code: 'M05', label: 'Avería grave · Solicito coche de reemplazo', priority: 'URGENTE' },
  { code: 'M06', label: 'Incidente vial en recorrido · Sin lesionados', priority: 'URGENTE' },
  { code: 'M07', label: 'Punta de línea alcanzada · Inicio descanso', priority: 'NORMAL' },
  { code: 'M08', label: 'Solicito comunicación telefónica con Central', priority: 'ALTA' },
];

export const CENTRAL_PRESET_MESSAGES: Array<{ code: string; label: string; priority: 'NORMAL' | 'ALTA' | 'URGENTE' }> = [
  { code: 'C01', label: 'Regular frecuencia: bajar velocidad en próximo control', priority: 'NORMAL' },
  { code: 'C02', label: 'Recuperar horario: adelanto de unidad posterior', priority: 'ALTA' },
  { code: 'C03', label: 'Desvío autorizado: tomar paralela 2 cuadras al Sur', priority: 'ALTA' },
  { code: 'C04', label: 'Cortar vuelta en Plaza Sarmiento y retomar horario', priority: 'URGENTE' },
  { code: 'C05', label: 'Confirmar estado de unidad y cantidad de pasajeros', priority: 'NORMAL' },
  { code: 'C06', label: 'Auxilio mecánico despachado hacia su ubicación GPS', priority: 'URGENTE' },
];

export function generateSchedulesForRamal(
  lineId: string,
  ramalId: string,
  dayType: TimetableDayType,
  startMin: number,
  endMin: number,
  frequencyMin: number,
  prefix: string,
  vehicleIds: string[],
  driverIds: string[]
): ScheduledService[] {
  const list: ScheduledService[] = [];
  let idx = 1;
  for (let m = startMin; m <= endMin; m += frequencyMin) {
    list.push({
      id: `sch-${ramalId}-${dayType}-${m}`,
      serviceCode: `${prefix}-${String(idx).padStart(2, '0')}`,
      lineId,
      ramalId,
      dayType,
      departureMin: m,
      assignedVehicleId: vehicleIds.length > 0 ? vehicleIds[(idx - 1) % vehicleIds.length] : undefined,
      assignedDriverId: driverIds.length > 0 ? driverIds[(idx - 1) % driverIds.length] : undefined,
      active: true,
    });
    idx++;
  }
  return list;
}

export function createSeedData(): EcosystemSnapshot {
  const lines: Line[] = [
    {
      id: 'line-115',
      code: '115',
      name: 'Línea 115 · Corredor Córdoba - Aeropuerto',
      operator: 'MOVI Rosario · EFISAT+',
      color: '#10B981',
      fareArs: 940,
      active: true,
    },
    {
      id: 'line-122',
      code: '122',
      name: 'Línea 122 · Pellegrini - Monumento - Terminal',
      operator: 'Rosario Bus · EFISAT+',
      color: '#F59E0B',
      fareArs: 940,
      active: true,
    },
    {
      id: 'line-k',
      code: 'K',
      name: 'Línea K · Eléctrico Ciudad Universitaria - Mendoza',
      operator: 'MOVI Eléctrico · EFISAT+',
      color: '#0EA5E9',
      fareArs: 940,
      active: true,
    },
  ];

  // Authentic Rosario urban street trajectories (lat ~ -32.94, lng ~ -60.65)
  const path115Ida: RoutePoint[] = [
    { lat: -32.9477, lng: -60.6305 }, // Monumento Nacional a la Bandera
    { lat: -32.9472, lng: -60.6368 }, // Córdoba y Laprida
    { lat: -32.9465, lng: -60.6425 }, // Plaza Pringles (Córdoba y Paraguay)
    { lat: -32.9457, lng: -60.6494 }, // Córdoba y Bv. Oroño
    { lat: -32.9445, lng: -60.6584 }, // Córdoba y Av. Francia
    { lat: -32.9428, lng: -60.6686 }, // Terminal de Ómnibus Mariano Moreno (Cafferata y Córdoba)
    { lat: -32.9410, lng: -60.6788 }, // Av. Eva Perón y Av. Avellaneda
    { lat: -32.9389, lng: -60.6922 }, // Av. Eva Perón y Provincias Unidas
    { lat: -32.9367, lng: -60.7064 }, // Av. Eva Perón y Circunvalación
    { lat: -32.9338, lng: -60.7225 }, // Fisherton Centro (Av. Eva Perón y Wilde)
  ];

  const path115Vuelta: RoutePoint[] = [...path115Ida].reverse().map((p) => ({
    lat: p.lat - 0.0014, // Santa Fe / Rioja parallel return corridor
    lng: p.lng,
  }));

  const path122Ida: RoutePoint[] = [
    { lat: -32.9579, lng: -60.6258 }, // Ciudad Universitaria / Siberia
    { lat: -32.9575, lng: -60.6352 }, // Av. Pellegrini y Necochea
    { lat: -32.9567, lng: -60.6442 }, // Av. Pellegrini y Corrientes
    { lat: -32.9557, lng: -60.6531 }, // Av. Pellegrini y Bv. Oroño (Parque Independencia)
    { lat: -32.9547, lng: -60.6626 }, // Av. Pellegrini y Av. Francia
    { lat: -32.9502, lng: -60.6691 }, // Cafferata y Mendoza
    { lat: -32.9431, lng: -60.6693 }, // Terminal Mariano Moreno
    { lat: -32.9360, lng: -60.6655 }, // Barrio Pichincha / Estación Rosario Norte
  ];

  const path122Vuelta: RoutePoint[] = [...path122Ida].reverse().map((p) => ({
    lat: p.lat + 0.0012,
    lng: p.lng + 0.0007,
  }));

  const pathKIda: RoutePoint[] = [
    { lat: -32.9585, lng: -60.6272 }, // Ciudad Universitaria (Berutti y Riobamba)
    { lat: -32.9522, lng: -60.6335 }, // Mendoza y Alem
    { lat: -32.9511, lng: -60.6416 }, // Plaza Sarmiento (Entre Ríos y San Juan)
    { lat: -32.9501, lng: -60.6512 }, // Mendoza y Bv. Oroño
    { lat: -32.9489, lng: -60.6612 }, // Mendoza y Av. Francia
    { lat: -32.9476, lng: -60.6745 }, // Mendoza y Av. Avellaneda
    { lat: -32.9458, lng: -60.6928 }, // Mendoza y Provincias Unidas
  ];

  const ramales: Ramal[] = [
    buildRamal({
      id: 'ram-115-ida',
      lineId: 'line-115',
      code: '115-R-IDA',
      name: 'Bandera Roja · Monumento → Fisherton',
      banderaLabel: 'BANDERA ROJA · FISHERTON',
      ledText: '115 FISHERTON X CORDOBA',
      direction: 'IDA',
      color: '#10B981',
      speedLimitKmh: 50,
      commercialSpeedKmh: 24,
      path: path115Ida,
      rawStops: [
        { id: 'st-115-1', code: 'P-101', name: 'Monumento a la Bandera', intersection: 'Córdoba y Av. Belgrano', lat: -32.9477, lng: -60.6305, isControlPoint: true },
        { id: 'st-115-2', code: 'P-102', name: 'Plaza 25 de Mayo', intersection: 'Córdoba y Laprida', lat: -32.9472, lng: -60.6368, isControlPoint: false },
        { id: 'st-115-3', code: 'P-103', name: 'Plaza Pringles', intersection: 'Córdoba y Paraguay', lat: -32.9465, lng: -60.6425, isControlPoint: true },
        { id: 'st-115-4', code: 'P-104', name: 'Bv. Oroño', intersection: 'Córdoba y Bv. Oroño', lat: -32.9457, lng: -60.6494, isControlPoint: false },
        { id: 'st-115-5', code: 'P-105', name: 'Facultad Medicina', intersection: 'Córdoba y Av. Francia', lat: -32.9445, lng: -60.6584, isControlPoint: false },
        { id: 'st-115-6', code: 'P-106', name: 'Terminal Mariano Moreno', intersection: 'Córdoba y Cafferata', lat: -32.9428, lng: -60.6686, isControlPoint: true },
        { id: 'st-115-7', code: 'P-107', name: 'Echesortu / Avellaneda', intersection: 'Av. Eva Perón y Avellaneda', lat: -32.9410, lng: -60.6788, isControlPoint: false },
        { id: 'st-115-8', code: 'P-108', name: 'Provincias Unidas', intersection: 'Av. Eva Perón y Prov. Unidas', lat: -32.9389, lng: -60.6922, isControlPoint: true },
        { id: 'st-115-9', code: 'P-109', name: 'Av. Circunvalación', intersection: 'Av. Eva Perón y Circunvalación', lat: -32.9367, lng: -60.7064, isControlPoint: false },
        { id: 'st-115-10', code: 'P-110', name: 'Cabecera Fisherton', intersection: 'Av. Eva Perón y Wilde', lat: -32.9338, lng: -60.7225, isControlPoint: true },
      ],
      hazards: [
        {
          id: 'haz-115-rail',
          name: 'Paso a Nivel Ferrocarril Mitre',
          type: 'FERROCARRIL',
          lat: -32.9396,
          lng: -60.6865,
          alertRadiusM: 300,
          speedLimitKmh: 25,
          announcement: 'Atención, a 300 metros cruce ferrocarril Mitre. Reduzca la velocidad.',
        },
        {
          id: 'haz-115-school',
          name: 'Zona Escolar Plaza Pringles',
          type: 'ESCUELA',
          lat: -32.9462,
          lng: -60.6455,
          alertRadiusM: 220,
          speedLimitKmh: 30,
          announcement: 'Atención, zona escolar. Velocidad máxima 30 kilómetros por hora.',
        },
      ],
    }),
    buildRamal({
      id: 'ram-115-vta',
      lineId: 'line-115',
      code: '115-R-VTA',
      name: 'Bandera Roja · Fisherton → Monumento',
      banderaLabel: 'BANDERA ROJA · CENTRO',
      ledText: '115 CENTRO X RIOJA',
      direction: 'VUELTA',
      color: '#059669',
      speedLimitKmh: 50,
      commercialSpeedKmh: 24,
      path: path115Vuelta,
      rawStops: [
        { id: 'st-115v-1', code: 'P-111', name: 'Cabecera Fisherton', intersection: 'Eva Perón y Wilde', lat: -32.9352, lng: -60.7225, isControlPoint: true },
        { id: 'st-115v-2', code: 'P-112', name: 'Provincias Unidas Sur', intersection: 'Rioja y Prov. Unidas', lat: -32.9403, lng: -60.6922, isControlPoint: true },
        { id: 'st-115v-3', code: 'P-113', name: 'Terminal Sur', intersection: 'Rioja y Cafferata', lat: -32.9442, lng: -60.6686, isControlPoint: true },
        { id: 'st-115v-4', code: 'P-114', name: 'Plaza San Martín', intersection: 'Rioja y Moreno', lat: -32.9471, lng: -60.6494, isControlPoint: false },
        { id: 'st-115v-5', code: 'P-115', name: 'Centro / Monumento', intersection: 'Rioja y Av. Belgrano', lat: -32.9491, lng: -60.6305, isControlPoint: true },
      ],
      hazards: [],
    }),
    buildRamal({
      id: 'ram-122-ida',
      lineId: 'line-122',
      code: '122-V-IDA',
      name: 'Bandera Verde · Siberia → Rosario Norte',
      banderaLabel: 'BANDERA VERDE · TERMINAL',
      ledText: '122 TERMINAL X PELLEGRINI',
      direction: 'IDA',
      color: '#F59E0B',
      speedLimitKmh: 50,
      commercialSpeedKmh: 22,
      path: path122Ida,
      rawStops: [
        { id: 'st-122-1', code: 'P-201', name: 'Ciudad Universitaria', intersection: 'Berutti y Riobamba', lat: -32.9579, lng: -60.6258, isControlPoint: true },
        { id: 'st-122-2', code: 'P-202', name: 'Av. Pellegrini y Necochea', intersection: 'Pellegrini y Necochea', lat: -32.9575, lng: -60.6352, isControlPoint: false },
        { id: 'st-122-3', code: 'P-203', name: 'Av. Pellegrini y Corrientes', intersection: 'Pellegrini y Corrientes', lat: -32.9567, lng: -60.6442, isControlPoint: true },
        { id: 'st-122-4', code: 'P-204', name: 'Parque Independencia', intersection: 'Pellegrini y Bv. Oroño', lat: -32.9557, lng: -60.6531, isControlPoint: true },
        { id: 'st-122-5', code: 'P-205', name: 'Av. Pellegrini y Francia', intersection: 'Pellegrini y Av. Francia', lat: -32.9547, lng: -60.6626, isControlPoint: false },
        { id: 'st-122-6', code: 'P-206', name: 'Terminal Mariano Moreno', intersection: 'Cafferata y Santa Fe', lat: -32.9431, lng: -60.6693, isControlPoint: true },
        { id: 'st-122-7', code: 'P-207', name: 'Estación Rosario Norte', intersection: 'Av. Aristóbulo del Valle y Callao', lat: -32.9360, lng: -60.6655, isControlPoint: true },
      ],
      hazards: [
        {
          id: 'haz-122-trib',
          name: 'Cruce Peatonal Tribunales',
          type: 'VELOCIDAD_REDUCIDA',
          lat: -32.9562,
          lng: -60.6488,
          alertRadiusM: 220,
          speedLimitKmh: 30,
          announcement: 'Atención, zona Tribunales. Reduzca la velocidad a 30 kilómetros por hora.',
        },
      ],
    }),
    buildRamal({
      id: 'ram-122-vta',
      lineId: 'line-122',
      code: '122-V-VTA',
      name: 'Bandera Verde · Rosario Norte → Siberia',
      banderaLabel: 'BANDERA VERDE · SIBERIA',
      ledText: '122 C. UNIVERSITARIA',
      direction: 'VUELTA',
      color: '#D97706',
      speedLimitKmh: 50,
      commercialSpeedKmh: 22,
      path: path122Vuelta,
      rawStops: [
        { id: 'st-122v-1', code: 'P-208', name: 'Estación Rosario Norte', intersection: 'Callao y Rivadavia', lat: -32.9348, lng: -60.6648, isControlPoint: true },
        { id: 'st-122v-2', code: 'P-209', name: 'Terminal Cafferata', intersection: 'Cafferata y Córdoba', lat: -32.9419, lng: -60.6686, isControlPoint: true },
        { id: 'st-122v-3', code: 'P-210', name: 'Parque Independencia', intersection: 'Pellegrini y Bv. Oroño', lat: -32.9545, lng: -60.6524, isControlPoint: true },
        { id: 'st-122v-4', code: 'P-211', name: 'Ciudad Universitaria', intersection: 'Riobamba y Berutti', lat: -32.9567, lng: -60.6251, isControlPoint: true },
      ],
      hazards: [],
    }),
    buildRamal({
      id: 'ram-k-ida',
      lineId: 'line-k',
      code: 'K-ELEC-IDA',
      name: 'Trolebús K · Siberia → Mendoza y Prov. Unidas',
      banderaLabel: 'ELÉCTRICO K · MENDOZA',
      ledText: 'LINEA K MENDOZA Y P. UNIDAS',
      direction: 'IDA',
      color: '#0EA5E9',
      speedLimitKmh: 45,
      commercialSpeedKmh: 20,
      path: pathKIda,
      rawStops: [
        { id: 'st-k-1', code: 'P-301', name: 'Ciudad Universitaria K', intersection: 'Berutti y Riobamba', lat: -32.9585, lng: -60.6272, isControlPoint: true },
        { id: 'st-k-2', code: 'P-302', name: 'Mendoza y Alem', intersection: 'Mendoza y Alem', lat: -32.9522, lng: -60.6335, isControlPoint: false },
        { id: 'st-k-3', code: 'P-303', name: 'Plaza Sarmiento', intersection: 'San Juan y Entre Ríos', lat: -32.9511, lng: -60.6416, isControlPoint: true },
        { id: 'st-k-4', code: 'P-304', name: 'Mendoza y Bv. Oroño', intersection: 'Mendoza y Bv. Oroño', lat: -32.9501, lng: -60.6512, isControlPoint: false },
        { id: 'st-k-5', code: 'P-305', name: 'Mendoza y Av. Francia', intersection: 'Mendoza y Av. Francia', lat: -32.9489, lng: -60.6612, isControlPoint: true },
        { id: 'st-k-6', code: 'P-306', name: 'Echesortu Comercial', intersection: 'Mendoza y Avellaneda', lat: -32.9476, lng: -60.6745, isControlPoint: false },
        { id: 'st-k-7', code: 'P-307', name: 'Punta Mendoza Oeste', intersection: 'Mendoza y Prov. Unidas', lat: -32.9458, lng: -60.6928, isControlPoint: true },
      ],
      hazards: [
        {
          id: 'haz-k-rail',
          name: 'Cruce Ferroviario Av. Francia',
          type: 'FERROCARRIL',
          lat: -32.9482,
          lng: -60.6675,
          alertRadiusM: 280,
          speedLimitKmh: 25,
          announcement: 'Atención, a 280 metros cruce ferroviario. Precaución en catenaria.',
        },
      ],
    }),
  ];

  const vehicles: Vehicle[] = [
    { id: 'veh-201', interno: '201', plate: 'AF 418 KL', chassis: 'Mercedes-Benz OH 1621 L-sb', capacity: 44, lowFloor: true, airConditioning: true, terminalModel: 'U+TOUCH', fuelPct: 84, odometerKm: 142310, active: true },
    { id: 'veh-202', interno: '202', plate: 'AF 419 KL', chassis: 'Mercedes-Benz OH 1621 L-sb', capacity: 44, lowFloor: true, airConditioning: true, terminalModel: 'U+TOUCH', fuelPct: 71, odometerKm: 138920, active: true },
    { id: 'veh-203', interno: '203', plate: 'AE 892 MP', chassis: 'Agrale MT 17.0 LE', capacity: 42, lowFloor: true, airConditioning: true, terminalModel: 'U+PRO', fuelPct: 63, odometerKm: 186400, active: true },
    { id: 'veh-204', interno: '204', plate: 'AF 712 QR', chassis: 'Mercedes-Benz OH 1721 L-sb', capacity: 48, lowFloor: true, airConditioning: true, terminalModel: 'U+TOUCH', fuelPct: 91, odometerKm: 94110, active: true },
    { id: 'veh-205', interno: '205', plate: 'AD 503 TY', chassis: 'Agrale MT 15.0 LE', capacity: 38, lowFloor: false, airConditioning: true, terminalModel: 'U+PRO', fuelPct: 54, odometerKm: 234150, active: true },
    { id: 'veh-206', interno: '206', plate: 'AG 104 BB', chassis: 'Mercedes-Benz OH 1621 L-sb', capacity: 44, lowFloor: true, airConditioning: true, terminalModel: 'U+TOUCH', fuelPct: 79, odometerKm: 61880, active: true },
    { id: 'veh-207', interno: '207', plate: 'AG 105 BB', chassis: 'Mercedes-Benz OH 1621 L-sb', capacity: 44, lowFloor: true, airConditioning: true, terminalModel: 'U+PRO', fuelPct: 68, odometerKm: 64200, active: true },
    { id: 'veh-301', interno: '301', plate: 'AF 901 EV', chassis: 'Trolza Megapolis Eléctrico', capacity: 50, lowFloor: true, airConditioning: true, terminalModel: 'U+TOUCH', fuelPct: 92, odometerKm: 78540, active: true },
    { id: 'veh-302', interno: '302', plate: 'AF 902 EV', chassis: 'Trolza Megapolis Eléctrico', capacity: 50, lowFloor: true, airConditioning: true, terminalModel: 'U+TOUCH', fuelPct: 86, odometerKm: 81190, active: true },
  ];

  const drivers: Driver[] = [
    { id: 'drv-1', legajo: '1042', name: 'Carlos Méndez', license: 'D2-409128', phone: '+54 341 555-0142', iramScore: 96, active: true },
    { id: 'drv-2', legajo: '1088', name: 'Lucía Pereyra', license: 'D2-389201', phone: '+54 341 555-0188', iramScore: 98, active: true },
    { id: 'drv-3', legajo: '1124', name: 'Martín Gómez', license: 'D2-412009', phone: '+54 341 555-0124', iramScore: 91, active: true },
    { id: 'drv-4', legajo: '1159', name: 'Sofía Alarcón', license: 'D2-441882', phone: '+54 341 555-0159', iramScore: 97, active: true },
    { id: 'drv-5', legajo: '1203', name: 'Diego Ferreyra', license: 'D2-377105', phone: '+54 341 555-0203', iramScore: 89, active: true },
    { id: 'drv-6', legajo: '1241', name: 'Valeria Benítez', license: 'D2-455019', phone: '+54 341 555-0241', iramScore: 95, active: true },
    { id: 'drv-7', legajo: '1277', name: 'Hernán Quiroga', license: 'D2-398441', phone: '+54 341 555-0277', iramScore: 93, active: true },
  ];

  const schedules: ScheduledService[] = [
    ...generateSchedulesForRamal('line-115', 'ram-115-ida', 'HABIL', 330, 1380, 10, '115A', ['veh-201', 'veh-202', 'veh-203'], ['drv-1', 'drv-2', 'drv-3']),
    ...generateSchedulesForRamal('line-115', 'ram-115-vta', 'HABIL', 360, 1410, 12, '115B', ['veh-204', 'veh-205'], ['drv-4', 'drv-5']),
    ...generateSchedulesForRamal('line-122', 'ram-122-ida', 'HABIL', 340, 1380, 12, '122A', ['veh-206', 'veh-207'], ['drv-6', 'drv-7']),
    ...generateSchedulesForRamal('line-k', 'ram-k-ida', 'HABIL', 360, 1350, 15, 'K01', ['veh-301', 'veh-302'], ['drv-2', 'drv-4']),
    ...generateSchedulesForRamal('line-115', 'ram-115-ida', 'SABADO', 360, 1380, 15, '115S', ['veh-201', 'veh-202'], ['drv-1', 'drv-2']),
    ...generateSchedulesForRamal('line-115', 'ram-115-ida', 'DOMINGO', 420, 1350, 20, '115D', ['veh-201'], ['drv-1']),
  ];

  const now = Date.now();
  const messages: TransitMessage[] = [
    {
      id: 'msg-seed-1',
      timestampMs: now - 1000 * 60 * 14,
      from: 'CENTRAL',
      vehicleId: 'veh-201',
      interno: '201',
      driverName: 'Carlos Méndez',
      text: 'Servicio 115A despachado. Mantener frecuencia de 10 min en corredor Córdoba.',
      presetCode: 'C01',
      priority: 'NORMAL',
      read: true,
      acknowledged: true,
    },
    {
      id: 'msg-seed-2',
      timestampMs: now - 1000 * 60 * 5,
      from: 'CONSOLA',
      vehicleId: 'veh-202',
      interno: '202',
      driverName: 'Lucía Pereyra',
      text: 'Tránsito cargado en Bv. Oroño y Córdoba por obra vial.',
      presetCode: 'M01',
      priority: 'NORMAL',
      read: false,
      acknowledged: false,
    },
  ];

  const iramRecords: Iram3810Record[] = [
    {
      id: 'iram-seed-1',
      timestampMs: now - 1000 * 60 * 45,
      vehicleId: 'veh-201',
      interno: '201',
      driverId: 'drv-1',
      driverName: 'Carlos Méndez',
      type: 'CHECK_IN',
      items: DEFAULT_IRAM_ITEMS.map((i) => ({ ...i })),
      passed: true,
      odometerKm: 142310,
      fuelPct: 84,
    },
  ];

  return {
    version: 1,
    cityName: 'Rosario · Red Metropolitana',
    centerLat: -32.9468,
    centerLng: -60.6595,
    lines,
    ramales,
    schedules,
    vehicles,
    drivers,
    messages,
    alerts: [],
    iramRecords,
    favorites: [
      {
        stopId: 'st-115-6',
        ramalId: 'ram-115-ida',
        lineId: 'line-115',
        alias: 'Terminal Mariano Moreno',
        createdAtMs: now - 86400000,
      },
      {
        stopId: 'st-115-3',
        ramalId: 'ram-115-ida',
        lineId: 'line-115',
        alias: 'Centro · Plaza Pringles',
        createdAtMs: now - 43200000,
      },
    ],
  };
}

/**
 * Creates a ready-to-drive local test Line & Ramal centered on the user's real mobile GPS location,
 * so anyone can test real-world cellular GPS navigation & geocercas in their own neighborhood immediately!
 */
export function buildLocalGpsRoute(lat: number, lng: number): { line: Line; ramal: Ramal } {
  const idSuffix = Date.now().toString(36).slice(-4);
  const lineId = `line-gps-${idSuffix}`;
  const ramalId = `ram-gps-${idSuffix}`;

  const d = 0.0045; // ~500m steps
  const path: RoutePoint[] = [
    { lat, lng },
    { lat: lat + d * 0.6, lng: lng + d * 0.4 },
    { lat: lat + d * 1.1, lng: lng + d * 1.1 },
    { lat: lat + d * 0.5, lng: lng + d * 1.8 },
    { lat: lat - d * 0.3, lng: lng + d * 1.5 },
    { lat: lat - d * 0.6, lng: lng + d * 0.6 },
    { lat: lat - d * 0.1, lng: lng + d * 0.1 },
  ];

  const line: Line = {
    id: lineId,
    code: 'GPS',
    name: 'Línea Local GPS · Mi Ubicación',
    operator: 'Prueba de Campo GPS',
    color: '#14B8A6',
    fareArs: 940,
    active: true,
  };

  const ramal = buildRamal({
    id: ramalId,
    lineId,
    code: `GPS-${idSuffix.toUpperCase()}`,
    name: 'Circuito Local GPS · Mi Zona',
    banderaLabel: 'CIRCUITO GPS LOCAL',
    ledText: 'GPS RECORRIDO LOCAL',
    direction: 'IDA',
    color: '#14B8A6',
    speedLimitKmh: 45,
    commercialSpeedKmh: 20,
    path,
    rawStops: [
      { id: `st-g1-${idSuffix}`, code: 'G-01', name: 'Cabecera Mi GPS', intersection: 'Punto de Partida', lat: path[0].lat, lng: path[0].lng, isControlPoint: true },
      { id: `st-g2-${idSuffix}`, code: 'G-02', name: 'Parada Norte 1', intersection: 'Tramo 500 m', lat: path[1].lat, lng: path[1].lng, isControlPoint: false },
      { id: `st-g3-${idSuffix}`, code: 'G-03', name: 'Control Noreste', intersection: 'Punto de Control 2', lat: path[2].lat, lng: path[2].lng, isControlPoint: true },
      { id: `st-g4-${idSuffix}`, code: 'G-04', name: 'Parada Este', intersection: 'Tramo Medio', lat: path[3].lat, lng: path[3].lng, isControlPoint: false },
      { id: `st-g5-${idSuffix}`, code: 'G-05', name: 'Control Sureste', intersection: 'Punto de Control 3', lat: path[4].lat, lng: path[4].lng, isControlPoint: true },
      { id: `st-g6-${idSuffix}`, code: 'G-06', name: 'Parada Sur', intersection: 'Retorno', lat: path[5].lat, lng: path[5].lng, isControlPoint: false },
      { id: `st-g7-${idSuffix}`, code: 'G-07', name: 'Llegada Circuito GPS', intersection: 'Cierre de Vuelta', lat: path[6].lat, lng: path[6].lng, isControlPoint: true },
    ],
  });

  return { line, ramal };
}
