import type { PunctualityStatus, TimetableDayType } from '../types/transit';

/** Returns current minutes since midnight (fractional) */
export function getNowMinutesOfDay(now = new Date()): number {
  return now.getHours() * 60 + now.getMinutes() + now.getSeconds() / 60;
}

/** Returns default TimetableDayType based on current day of week */
export function getCurrentDayType(now = new Date()): TimetableDayType {
  const day = now.getDay();
  if (day === 0) return 'DOMINGO';
  if (day === 6) return 'SABADO';
  return 'HABIL';
}

/** Format minutes-of-day (e.g. 495) to "08:15" */
export function formatMinutesOfDay(mins: number): string {
  const normalized = ((Math.round(mins) % 1440) + 1440) % 1440;
  const h = Math.floor(normalized / 60);
  const m = normalized % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

/** Format epoch timestamp to HH:MM:SS */
export function formatClockHms(epochMs: number): string {
  const d = new Date(epochMs);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(
    d.getSeconds()
  ).padStart(2, '0')}`;
}

/** Format epoch timestamp to HH:MM */
export function formatClockHm(epochMs: number): string {
  const d = new Date(epochMs);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}

/** Parse "HH:MM" string into minutes from midnight */
export function parseHmToMinutes(hm: string): number {
  const parts = hm.split(':');
  const h = parseInt(parts[0] || '0', 10);
  const m = parseInt(parts[1] || '0', 10);
  if (Number.isNaN(h) || Number.isNaN(m)) return 0;
  return Math.max(0, Math.min(1439, h * 60 + m));
}

/**
 * Formats delay seconds for EFISAT U+ Touch / U+ Pro console display.
 * delaySec > 0 => ATRASADO (late)
 * delaySec < 0 => ADELANTADO (early)
 */
export function formatDeviationMmSs(delaySec: number): string {
  const abs = Math.abs(Math.round(delaySec));
  const mins = Math.floor(abs / 60);
  const secs = abs % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export function classifyPunctuality(
  delaySec: number,
  earlyToleranceSec = 60,
  lateToleranceSec = 120
): PunctualityStatus {
  if (delaySec < -earlyToleranceSec) return 'ADELANTADO';
  if (delaySec > Math.max(lateToleranceSec * 2, 240)) return 'ATRASO_CRITICO';
  if (delaySec > lateToleranceSec) return 'ATRASADO';
  return 'EN_HORARIO';
}

export function getPunctualityLabel(status: PunctualityStatus): string {
  switch (status) {
    case 'ADELANTADO':
      return 'ADELANTADO';
    case 'EN_HORARIO':
      return 'EN HORARIO';
    case 'ATRASADO':
      return 'ATRASADO';
    case 'ATRASO_CRITICO':
      return 'ATRASO CRÍTICO';
  }
}

export function getPunctualityAdvice(delaySec: number, earlyTol = 60, lateTol = 120): string {
  const status = classifyPunctuality(delaySec, earlyTol, lateTol);
  if (status === 'ADELANTADO') {
    return 'Reducir marcha · Regular en próxima parada';
  }
  if (status === 'ATRASO_CRITICO') {
    return 'Atraso severo · Informar novedad a Central';
  }
  if (status === 'ATRASADO') {
    return 'Recuperar ritmo respetando velocidad máxima';
  }
  return 'Ritmo óptimo de diagrama · Mantener frecuencia';
}
