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

/** 얇은 한 줄 나침반: 방위 글자와 같은 줄에 거리만 표시. 도착지(노랑)·핑(보라)은 색으로 구분 */
export default function CompassBar({ position, heading, targets }: Props) {
  return (
    <div className="relative mx-auto h-7 w-[min(640px,70vw)] overflow-hidden rounded-b-md bg-black/50 backdrop-blur">
      <div className="absolute left-1/2 top-0 h-1.5 w-px bg-white" />
      {TICKS.map((t) => {
        const rel = normalizeAngle(t.deg - heading);
        if (Math.abs(rel) > FOV / 2) return null;
        return (
          <span
            key={t.label}
            className="absolute top-1/2 -translate-x-1/2 -translate-y-1/2 text-[11px] font-semibold text-white/60"
            style={{ left: `${((rel + FOV / 2) / FOV) * 100}%` }}
          >
            {t.label}
          </span>
        );
      })}
      {targets.map((t) => {
        const c = compassMarker(position, t.position, heading, FOV);
        return (
          <span
            key={t.id}
            title={t.label}
            className="absolute top-1/2 z-10 -translate-x-1/2 -translate-y-1/2 whitespace-nowrap rounded px-1 text-[11px] font-bold"
            style={{
              left: `${(0.06 + c.x * 0.88) * 100}%`,
              color: t.color,
              background: 'rgba(0,0,0,.65)',
              opacity: c.inView ? 1 : 0.55,
            }}
          >
            {fmt(c.distance)}
          </span>
        );
      })}
    </div>
  );
}
