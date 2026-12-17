'use client';

import { memo, useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import type { LatLng } from '@/game/geo';
import type { MapMarker } from './MiniMap';

const MiniMap = dynamic(() => import('./MiniMap'), { ssr: false });

const W = 290;
const H = 180;
const PAD_TOP = 70; // 내 위치를 아래쪽에 두기 (GTA처럼 앞쪽이 더 많이 보이게)

type Props = {
  position: LatLng;
  heading: number;
  markers: MapMarker[];
  /** HUD: 남은 시간·돈 */
  timerStart: number;
  timerLimitSec: number;
  timerEnd: number | null;
  money: number;
  budget: number;
};

/**
 * GTA식 미니맵: 바라보는 방향이 위로 오게 회전, 클릭 불가.
 * 아래 막대: 초록 = 남은 시간, 파랑 = 교통카드 잔액, 노랑 = 비워 둠 (상대 진행 표시 예정)
 */
function Radar(p: Props) {
  // 북쪽 표시(N)를 미니맵 테두리에 둔다: 화면 위가 heading이므로 북쪽은 -heading 방향
  const a = (-p.heading * Math.PI) / 180;
  const cx = W / 2;
  const cy = H / 2 + PAD_TOP / 2;
  const vx = Math.sin(a);
  const vy = -Math.cos(a);
  const t = Math.min(
    Math.abs(vx) > 1e-6 ? (vx > 0 ? W - 12 - cx : cx - 12) / Math.abs(vx) : Infinity,
    Math.abs(vy) > 1e-6 ? (vy > 0 ? H - 12 - cy : cy - 12) / Math.abs(vy) : Infinity,
  );

  return (
    <div className="pointer-events-none select-none" style={{ width: W }}>
      <div className="relative overflow-hidden border-2 border-black/70 shadow-lg" style={{ width: W, height: H }}>
        <MiniMap
          center={p.position}
          markers={p.markers}
          interactive={false}
          bearing={p.heading}
          padTop={PAD_TOP}
          zoom={16.3}
          attribution={false}
        />
        <span className="absolute bottom-0.5 right-1 text-[8px] text-black/70">© OpenStreetMap</span>
        <div
          className="absolute flex h-5 w-5 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-black/80 text-[10px] font-bold text-white"
          style={{ left: cx + vx * t, top: cy + vy * t }}
        >
          N
        </div>
      </div>
      <Hud {...p} />
    </div>
  );
}

export type HudProps = Pick<Props, 'timerStart' | 'timerLimitSec' | 'timerEnd' | 'money' | 'budget'>;

export function Hud({ timerStart, timerLimitSec, timerEnd, money, budget }: HudProps) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (timerEnd !== null) return;
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, [timerEnd]);
  const remaining = Math.max(0, timerLimitSec - ((timerEnd ?? now) - timerStart) / 1000);
  const timeText = `${Math.floor(remaining / 60)}:${String(Math.floor(remaining % 60)).padStart(2, '0')}`;

  return (
    <div className="mt-1 flex h-[18px] gap-[3px] bg-black/70 p-[3px]">
      <Bar flex={2} fill={remaining / timerLimitSec} color={remaining < 60 ? '#ef4444' : '#5cb85c'} text={timeText} />
      <Bar flex={1} fill={budget > 0 ? money / budget : 0} color="#3b82c4" text={`${money.toLocaleString()}원`} />
      <Bar flex={1} fill={0} color="#d4a72c" text="" />
    </div>
  );
}

function Bar({ flex, fill, color, text }: { flex: number; fill: number; color: string; text: string }) {
  return (
    <div className="relative overflow-hidden" style={{ flex, background: `${color}40` }}>
      <div className="absolute inset-y-0 left-0" style={{ width: `${Math.max(0, Math.min(1, fill)) * 100}%`, background: color }} />
      <span className="absolute inset-0 flex items-center justify-center text-[10px] font-bold leading-none text-white [text-shadow:0_0_2px_#000]">
        {text}
      </span>
    </div>
  );
}

export default memo(Radar);
