import type { RoutePoint, Stop } from '../types/transit';

const EARTH_RADIUS_M = 6371000;

export function toRad(deg: number): number {
  return (deg * Math.PI) / 180;
}

export function toDeg(rad: number): number {
  return (rad * 180) / Math.PI;
}

/** Haversine distance in meters between two WGS84 coordinates */
export function haversineDistanceM(a: RoutePoint, b: RoutePoint): number {
  const dLat = toRad(b.lat - a.lat);
  const dLng = toRad(b.lng - a.lng);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);

  const sinDLat = Math.sin(dLat / 2);
  const sinDLng = Math.sin(dLng / 2);

  const h = sinDLat * sinDLat + Math.cos(lat1) * Math.cos(lat2) * sinDLng * sinDLng;
  return 2 * EARTH_RADIUS_M * Math.asin(Math.min(1, Math.sqrt(h)));
}

/** Compass bearing in degrees [0, 360) from point a to point b */
export function calculateBearing(a: RoutePoint, b: RoutePoint): number {
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const dLng = toRad(b.lng - a.lng);

  const y = Math.sin(dLng) * Math.cos(lat2);
  const x = Math.cos(lat1) * Math.sin(lat2) - Math.sin(lat1) * Math.cos(lat2) * Math.cos(dLng);
  return (toDeg(Math.atan2(y, x)) + 360) % 360;
}

/** Computes cumulative distances (in meters) at each vertex of a polyline */
export function computePolylineCumulativeDistances(path: RoutePoint[]): number[] {
  if (path.length === 0) return [];
  const cum: number[] = [0];
  for (let i = 1; i < path.length; i++) {
    cum.push(cum[i - 1] + haversineDistanceM(path[i - 1], path[i]));
  }
  return cum;
}

/** Total length in meters of a polyline */
export function computePolylineLengthM(path: RoutePoint[]): number {
  const cum = computePolylineCumulativeDistances(path);
  return cum.length > 0 ? cum[cum.length - 1] : 0;
}

/** Interpolate coordinate and bearing at a given distance (in meters) along a polyline */
export function interpolateAlongPolyline(
  path: RoutePoint[],
  distanceM: number
): { lat: number; lng: number; heading: number; clampedDistanceM: number } {
  if (path.length === 0) {
    return { lat: 0, lng: 0, heading: 0, clampedDistanceM: 0 };
  }
  if (path.length === 1) {
    return { lat: path[0].lat, lng: path[0].lng, heading: 0, clampedDistanceM: 0 };
  }

  const cum = computePolylineCumulativeDistances(path);
  const total = cum[cum.length - 1];
  const target = Math.max(0, Math.min(total, distanceM));

  for (let i = 0; i < path.length - 1; i++) {
    const segStart = cum[i];
    const segEnd = cum[i + 1];
    if (target <= segEnd || i === path.length - 2) {
      const segLen = Math.max(0.0001, segEnd - segStart);
      const t = Math.max(0, Math.min(1, (target - segStart) / segLen));
      const p1 = path[i];
      const p2 = path[i + 1];
      return {
        lat: p1.lat + (p2.lat - p1.lat) * t,
        lng: p1.lng + (p2.lng - p1.lng) * t,
        heading: calculateBearing(p1, p2),
        clampedDistanceM: target,
      };
    }
  }

  const last = path[path.length - 1];
  const prev = path[path.length - 2];
  return {
    lat: last.lat,
    lng: last.lng,
    heading: calculateBearing(prev, last),
    clampedDistanceM: total,
  };
}

/**
 * Projects an arbitrary GPS point onto the closest segment of a route polyline.
 * Returns distance along the polyline (m), cross-track deviation (m), snapped point, and heading.
 */
export function projectPointOntoPolyline(
  point: RoutePoint,
  path: RoutePoint[]
): {
  distanceAlongM: number;
  crossTrackErrorM: number;
  snapped: RoutePoint;
  heading: number;
} {
  if (path.length === 0) {
    return { distanceAlongM: 0, crossTrackErrorM: 0, snapped: point, heading: 0 };
  }
  if (path.length === 1) {
    return {
      distanceAlongM: 0,
      crossTrackErrorM: haversineDistanceM(point, path[0]),
      snapped: path[0],
      heading: 0,
    };
  }

  const cum = computePolylineCumulativeDistances(path);
  const cosLat = Math.cos(toRad(point.lat));

  let bestDistSq = Infinity;
  let bestAlongM = 0;
  let bestCrossM = Infinity;
  let bestSnapped = path[0];
  let bestHeading = 0;

  for (let i = 0; i < path.length - 1; i++) {
    const a = path[i];
    const b = path[i + 1];

    // Local equirectangular projection for fast & accurate segment projection
    const ax = (a.lng - point.lng) * cosLat;
    const ay = a.lat - point.lat;
    const bx = (b.lng - point.lng) * cosLat;
    const by = b.lat - point.lat;

    const dx = bx - ax;
    const dy = by - ay;
    const lenSq = dx * dx + dy * dy;

    let t = 0;
    if (lenSq > 1e-14) {
      t = Math.max(0, Math.min(1, -(ax * dx + ay * dy) / lenSq));
    }

    const px = ax + t * dx;
    const py = ay + t * dy;
    const distSq = px * px + py * py;

    if (distSq < bestDistSq) {
      bestDistSq = distSq;
      const snapped: RoutePoint = {
        lat: a.lat + t * (b.lat - a.lat),
        lng: a.lng + t * (b.lng - a.lng),
      };
      bestSnapped = snapped;
      bestCrossM = haversineDistanceM(point, snapped);
      bestAlongM = cum[i] + t * (cum[i + 1] - cum[i]);
      bestHeading = calculateBearing(a, b);
    }
  }

  return {
    distanceAlongM: bestAlongM,
    crossTrackErrorM: bestCrossM,
    snapped: bestSnapped,
    heading: bestHeading,
  };
}

/** Recalculates stop distances along route and scheduled minute offsets based on commercial speed */
export function alignStopsToPolyline(
  stops: Stop[],
  path: RoutePoint[],
  commercialSpeedKmh: number
): Stop[] {
  if (path.length < 2) return stops;
  const speedMPerMin = Math.max(80, (commercialSpeedKmh * 1000) / 60);

  return stops
    .map((s) => {
      const proj = projectPointOntoPolyline({ lat: s.lat, lng: s.lng }, path);
      return {
        ...s,
        distanceFromStartM: Math.round(proj.distanceAlongM),
        scheduledOffsetMin:
          s.scheduledOffsetMin >= 0
            ? s.scheduledOffsetMin
            : Math.round((proj.distanceAlongM / speedMPerMin) * 10) / 10,
      };
    })
    .sort((a, b) => a.distanceFromStartM - b.distanceFromStartM);
}

/** Format distance cleanly in meters or kilometers */
export function formatDistance(meters: number): string {
  if (!Number.isFinite(meters) || meters < 0) return '0 m';
  if (meters < 1000) return `${Math.round(meters)} m`;
  return `${(meters / 1000).toFixed(2)} km`;
}

/** Computes scheduled elapsed seconds at a given route distance by linearly interpolating control points */
export function getScheduledElapsedSecAtDistance(
  stops: Stop[],
  routeDistanceM: number,
  totalDistanceM: number,
  totalDurationMin: number
): number {
  const controlStops = stops.filter((s) => s.isControlPoint);
  const refs = controlStops.length >= 2 ? controlStops : stops;

  if (refs.length < 2) {
    const ratio = totalDistanceM > 0 ? Math.min(1, Math.max(0, routeDistanceM / totalDistanceM)) : 0;
    return ratio * totalDurationMin * 60;
  }

  if (routeDistanceM <= refs[0].distanceFromStartM) {
    return refs[0].scheduledOffsetMin * 60;
  }

  for (let i = 0; i < refs.length - 1; i++) {
    const s1 = refs[i];
    const s2 = refs[i + 1];
    if (routeDistanceM <= s2.distanceFromStartM) {
      const spanM = Math.max(1, s2.distanceFromStartM - s1.distanceFromStartM);
      const t = Math.max(0, Math.min(1, (routeDistanceM - s1.distanceFromStartM) / spanM));
      const offsetMin = s1.scheduledOffsetMin + t * (s2.scheduledOffsetMin - s1.scheduledOffsetMin);
      return offsetMin * 60;
    }
  }

  const last = refs[refs.length - 1];
  return last.scheduledOffsetMin * 60;
}
