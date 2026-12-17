'use client';

import { compassMarker, normalizeAngle, type LatLng } from '@/game/geo';

type Target = { id: string; position: LatLng; label: string; color: string };

type Props = { position: LatLng; heading: number; targets: Target[] };

const FOV = 180; // 나침반 바에 보이는 범위 (도)
const TICKS = [
  { deg: 0, label: 'N' },
  { deg: 45, label: 'NE' },
  { deg: 90, label: 'E' },
  { deg: 135, label: 'SE' },
  { deg: 180, label: 'S' },
  { deg: 225, label: 'SW' },
  { deg: 270, label: 'W' },
  { deg: 315, label: 'NW' },
];

const fmt = (m: number) => (m >= 1000 ? `${(m / 1000).toFixed(1)}km` : `${Math.round(m)}m`);

/** 배그식 나침반 바: 핑과 도착지의 방향·거리 */
export default function CompassBar({ position, heading, targets }: Props) {
  return (
    <div className="relative mx-auto h-14 w-[min(560px,70vw)] overflow-hidden rounded-lg bg-black/55 backdrop-blur">
      {TICKS.map((t) => {
        const rel = normalizeAngle(t.deg - heading);
        if (Math.abs(rel) > FOV / 2) return null;
        const x = (rel + FOV / 2) / FOV;
        return (
          <span
            key={t.label}
            className="absolute top-1 -translate-x-1/2 text-xs font-semibold text-white/80"
            style={{ left: `${x * 100}%` }}
          >
            {t.label}
          </span>
        );
      })}
      <div className="absolute left-1/2 top-0 h-2 w-px bg-white" />
      {targets.map((t) => {
        const c = compassMarker(position, t.position, heading, FOV);
        return (
          <div
            key={t.id}
            className="absolute bottom-1 -translate-x-1/2 text-center text-[11px] font-semibold leading-tight"
            style={{ left: `${(0.07 + c.x * 0.86) * 100}%`, color: t.color, opacity: c.inView ? 1 : 0.55 }}
          >
            <div>▼ {t.label}</div>
            <div className="text-white/90">{fmt(c.distance)}</div>
          </div>
        );
      })}
    </div>
  );
}
