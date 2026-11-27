import React, { useMemo, useState } from 'react';
import type { LiveUnitState, Ramal, ScheduledService } from '../../types/transit';
import { classifyPunctuality, formatClockHm, formatDeviationMmSs, formatMinutesOfDay, getNowMinutesOfDay } from '../../utils/time';

interface MareyDiagramProps {
  ramal: Ramal;
  schedules: ScheduledService[];
  liveUnits: LiveUnitState[];
  clockNowMs: number;
}

export const MareyDiagram: React.FC<MareyDiagramProps> = ({
  ramal,
  schedules,
  liveUnits,
  clockNowMs,
}) => {
  const [windowHours, setWindowHours] = useState<2 | 4 | 12>(2);
  const [hoveredInfo, setHoveredInfo] = useState<string | null>(null);

  const nowMin = useMemo(() => getNowMinutesOfDay(new Date(clockNowMs)), [clockNowMs]);

  const { minTime, maxTime } = useMemo(() => {
    if (windowHours === 12) {
      return { minTime: 330, maxTime: 1410 }; // 05:30 .. 23:30
    }
    const half = (windowHours * 60) / 2;
    const start = Math.max(0, Math.floor((nowMin - half) / 15) * 15);
    const end = Math.min(1440, start + windowHours * 60);
    return { minTime: start, maxTime: end };
  }, [windowHours, nowMin]);

  const width = 880;
  const height = 340;
  const padLeft = 148;
  const padRight = 28;
  const padTop = 26;
  const padBottom = 34;

  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;
  const totalDist = Math.max(100, ramal.totalDistanceM);

  const xOfMin = (m: number) => padLeft + ((m - minTime) / Math.max(1, maxTime - minTime)) * plotW;
  const yOfDist = (d: number) => padTop + (d / totalDist) * plotH;

  const timeTicks = useMemo(() => {
    const step = windowHours === 12 ? 120 : windowHours === 4 ? 30 : 15;
    const ticks: number[] = [];
    for (let m = Math.ceil(minTime / step) * step; m <= maxTime; m += step) {
      ticks.push(m);
    }
    return ticks;
  }, [minTime, maxTime, windowHours]);

  const controlStops = useMemo(() => {
    const pcs = ramal.stops.filter((s) => s.isControlPoint);
    return pcs.length >= 2 ? pcs : ramal.stops;
  }, [ramal.stops]);

  const visibleSchedules = useMemo(
    () =>
      schedules.filter(
        (s) =>
          s.active &&
          s.departureMin + ramal.totalDurationMin >= minTime &&
          s.departureMin <= maxTime
      ),
    [schedules, ramal.totalDurationMin, minTime, maxTime]
  );

  const ramalUnits = useMemo(
    () => liveUnits.filter((u) => u.ramalId === ramal.id),
    [liveUnits, ramal.id]
  );

  const epochToMinOfDay = (ms: number) => {
    const d = new Date(ms);
    return d.getHours() * 60 + d.getMinutes() + d.getSeconds() / 60;
  };

  return (
    <div className="marey-card">
      <div className="marey-card__head">
        <div>
          <h4>Diagrama Espacio-Tiempo (Cuadro de Marcha) · {ramal.code}</h4>
          <p>
            Líneas punteadas: servicios diagramados · Líneas sólidas: trayectoria GPS real en circulación
          </p>
        </div>

        <div className="marey-card__controls">
          {([2, 4, 12] as const).map((h) => (
            <button
              key={h}
              type="button"
              className={`btn-mini ${windowHours === h ? 'btn-mini--accent' : ''}`}
              onClick={() => setWindowHours(h)}
            >
              {h === 12 ? 'Jornada' : `${h}h`}
            </button>
          ))}
        </div>
      </div>

      {hoveredInfo && <div className="marey-tooltip-bar mono">{hoveredInfo}</div>}

      <div className="marey-svg-wrap">
        <svg viewBox={`0 0 ${width} ${height}`} className="marey-svg" role="img" aria-label="Diagrama de marcha">
          <defs>
            <clipPath id={`marey-plot-clip-${ramal.id}`}>
              <rect x={padLeft} y={padTop} width={plotW} height={plotH} rx={6} />
            </clipPath>
          </defs>

          {/* Plot background */}
          <rect
            x={padLeft}
            y={padTop}
            width={plotW}
            height={plotH}
            fill="rgba(7, 15, 24, 0.72)"
            stroke="rgba(148,175,198,0.18)"
            rx={6}
          />

          {/* Vertical time grid lines */}
          {timeTicks.map((m) => {
            const x = xOfMin(m);
            return (
              <g key={m}>
                <line
                  x1={x}
                  y1={padTop}
                  x2={x}
                  y2={padTop + plotH}
                  stroke="rgba(148,175,198,0.12)"
                  strokeDasharray="3 4"
                />
                <text x={x} y={height - 10} textAnchor="middle" className="marey-axis-label">
                  {formatMinutesOfDay(m)}
                </text>
              </g>
            );
          })}

          {/* Horizontal control point lines */}
          {controlStops.map((stop) => {
            const y = yOfDist(stop.distanceFromStartM);
            return (
              <g key={stop.id}>
                <line
                  x1={padLeft}
                  y1={y}
                  x2={padLeft + plotW}
                  y2={y}
                  stroke="rgba(148,175,198,0.18)"
                />
                <text x={padLeft - 8} y={y + 4} textAnchor="end" className="marey-stop-label">
                  {stop.name.length > 21 ? `${stop.name.slice(0, 20)}…` : stop.name}
                </text>
              </g>
            );
          })}

          {/* Planned service lines (clipped strictly to plot area) */}
          <g clipPath={`url(#marey-plot-clip-${ramal.id})`}>
            {visibleSchedules.map((sch) => {
              const pts = controlStops
                .map((st) => {
                  const tMin = sch.departureMin + st.scheduledOffsetMin;
                  return `${xOfMin(tMin).toFixed(1)},${yOfDist(st.distanceFromStartM).toFixed(1)}`;
                })
                .join(' ');

              return (
                <polyline
                  key={sch.id}
                  points={pts}
                  fill="none"
                  stroke="rgba(148, 175, 198, 0.42)"
                  strokeWidth={1.6}
                  strokeDasharray="5 4"
                  className="marey-planned-line"
                  onMouseEnter={() =>
                    setHoveredInfo(
                      `Servicio planificado ${sch.serviceCode} · Salida ${formatMinutesOfDay(
                        sch.departureMin
                      )} → Llegada ${formatMinutesOfDay(sch.departureMin + ramal.totalDurationMin)}`
                    )
                  }
                  onMouseLeave={() => setHoveredInfo(null)}
                />
              );
            })}
          </g>

          {/* Current clock vertical cursor */}
          {nowMin >= minTime && nowMin <= maxTime && (
            <g>
              <line
                x1={xOfMin(nowMin)}
                y1={padTop}
                x2={xOfMin(nowMin)}
                y2={padTop + plotH}
                stroke="#38BDF8"
                strokeWidth={1.5}
              />
              <text x={xOfMin(nowMin)} y={padTop - 8} textAnchor="middle" className="marey-now-label">
                AHORA {formatClockHm(clockNowMs)}
              </text>
            </g>
          )}

          {/* Live GPS unit actual trajectories */}
          <g clipPath={`url(#marey-plot-clip-${ramal.id})`}>
            {ramalUnits.map((u) => {
              const pStatus = classifyPunctuality(u.delaySec, ramal.earlyToleranceSec, ramal.lateToleranceSec);
              const color =
                u.panicActive
                  ? '#EF4444'
                  : pStatus === 'ADELANTADO'
                    ? '#0EA5E9'
                    : pStatus === 'ATRASO_CRITICO'
                      ? '#EF4444'
                      : pStatus === 'ATRASADO'
                        ? '#F59E0B'
                        : '#10B981';

              const ptsArr = [
                ...u.trackHistory.map((tp) => ({
                  x: xOfMin(epochToMinOfDay(tp.timestampMs)),
                  y: yOfDist(tp.routeDistanceM),
                })),
                { x: xOfMin(nowMin), y: yOfDist(u.routeDistanceM) },
              ];

              if (ptsArr.length === 0) return null;
              const head = ptsArr[ptsArr.length - 1];

              return (
                <g
                  key={u.vehicleId}
                  onMouseEnter={() =>
                    setHoveredInfo(
                      `EN VIVO Interno #${u.interno} · ${u.speedKmh} km/h · Desvío ${
                        u.delaySec > 0 ? '+' : u.delaySec < 0 ? '-' : ''
                      }${formatDeviationMmSs(u.delaySec)} · Progreso ${u.routeProgressPct}%`
                    )
                  }
                  onMouseLeave={() => setHoveredInfo(null)}
                >
                  {ptsArr.length >= 2 && (
                    <polyline
                      points={ptsArr.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ')}
                      fill="none"
                      stroke={color}
                      strokeWidth={3}
                      strokeLinecap="round"
                    />
                  )}
                  <circle cx={head.x} cy={head.y} r={5.5} fill={color} stroke="#081018" strokeWidth={2} />
                  <text x={head.x + 8} y={head.y + 4} className="marey-unit-label" fill={color}>
                    #{u.interno}
                  </text>
                </g>
              );
            })}
          </g>
        </svg>
      </div>
    </div>
  );
};
