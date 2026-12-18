'use client';

import { memo, useEffect, useState } from 'react';
import dynamic from 'next/dynamic';
import { bearingDeg, distanceMeters, type LatLng } from '@/game/geo';
import type { MapMarker } from './MiniMap';

const MiniMap = dynamic(() => import('./MiniMap'), { ssr: false });

const W = 290;
const H = 180;
const PAD_TOP = 70; // 내 위치를 아래쪽에 두기 (GTA처럼 앞쪽이 더 많이 보이게)
const ZOOM = 16.3;
const FRAME = 2; // 미니맵 검은 테두리 두께 (px)
const IW = W - FRAME * 2; // 테두리 안쪽 크기
const IH = H - FRAME * 2;

// 미니맵 위에서 내 위치(화살표)의 화면 좌표 (테두리 안쪽 기준)
const CX = IW / 2;
const CY = IH / 2 + PAD_TOP / 2;

// 지도 밖 표시 크기. 테두리에 붙을 때는 바깥 끝이 미니맵 바깥선에 딱 맞게 (테두리 위에 겹쳐 그린다)
const EDGE_SIZE = 18;
const edgeMargin = (kind: RadarTarget['kind']) =>
  (kind === 'destination' ? (EDGE_SIZE * Math.SQRT2) / 2 : EDGE_SIZE / 2) - FRAME;

export type RadarTarget = { id: string; position: LatLng; kind: 'destination' | 'pin' | 'opponent' };

type Props = {
  position: LatLng;
  heading: number;
  /** 지도에 그대로 그리는 마커 (역, 정류장, 내 화살표) */
  markers: MapMarker[];
  /** 범위 밖이면 테두리에 붙는 표시 (도착지, 핑) */
  targets: RadarTarget[];
  /** 출발지 → 도착지 진행률 (0~1) */
  progress: number;
  /** 멀티플레이: 상대들의 진행률 (빨간 눈금) */
  others?: number[];
  timerStart: number;
  timerLimitSec: number;
  timerEnd: number | null;
  money: number;
  budget: number;
};

/** 미니맵 1픽셀이 몇 m인지 (MapLibre 기준 세계 크기 512 × 2^zoom) */
const metersPerPixel = (lat: number) => (40075016.686 * Math.cos((lat * Math.PI) / 180)) / (512 * 2 ** ZOOM);

/**
 * 내 위치 기준으로 대상의 미니맵 위 좌표를 구한다.
 * 범위 안이면 그 자리, 밖이면 같은 방향으로 테두리에 붙인다 (마인크래프트 지도처럼).
 */
function radarPoint(me: LatLng, heading: number, target: LatLng, m: number) {
  const d = distanceMeters(me, target) / metersPerPixel(me.lat);
  const a = ((bearingDeg(me, target) - heading) * Math.PI) / 180; // 화면 위 = 바라보는 방향
  const vx = Math.sin(a);
  const vy = -Math.cos(a);
  const x = CX + vx * d;
  const y = CY + vy * d;
  const inside = x >= 0 && x <= IW && y >= 0 && y <= IH;
  if (inside) return { x, y, inside };
  const t = Math.min(
    Math.abs(vx) > 1e-6 ? (vx > 0 ? IW - m - CX : CX - m) / Math.abs(vx) : Infinity,
    Math.abs(vy) > 1e-6 ? (vy > 0 ? IH - m - CY : CY - m) / Math.abs(vy) : Infinity,
  );
  return { x: CX + vx * t, y: CY + vy * t, inside };
}

/** 북쪽 표시 위치 (항상 테두리) */
function northPoint(heading: number) {
  const a = (-heading * Math.PI) / 180;
  const vx = Math.sin(a);
  const vy = -Math.cos(a);
  const t = Math.min(
    Math.abs(vx) > 1e-6 ? (vx > 0 ? IW - 10 - CX : CX - 10) / Math.abs(vx) : Infinity,
    Math.abs(vy) > 1e-6 ? (vy > 0 ? IH - 10 - CY : CY - 10) / Math.abs(vy) : Infinity,
  );
  return { x: CX + vx * t, y: CY + vy * t };
}

/** GTA식 미니맵: 바라보는 방향이 위로 오게 회전, 클릭 불가 */
function Radar(p: Props) {
  const n = northPoint(p.heading);
  return (
    <div className="pointer-events-none select-none" style={{ width: W }}>
      {/* 지도는 안쪽에서 잘라 그리고, 지도 밖 표시는 테두리 위까지 나올 수 있게 바깥 상자는 자르지 않는다 */}
      <div className="relative border-black/70 shadow-lg" style={{ width: W, height: H, borderWidth: FRAME }}>
        <div className="absolute inset-0 overflow-hidden">
          <MiniMap
            center={p.position}
            markers={p.markers}
            interactive={false}
            bearing={p.heading}
            padTop={PAD_TOP}
            zoom={ZOOM}
            attribution={false}
          />
          <span className="absolute bottom-0.5 right-1 text-[8px] text-black/70">OpenFreeMap © OpenStreetMap</span>
        </div>
        {p.targets.map((t) => {
          const pt = radarPoint(p.position, p.heading, t.position, edgeMargin(t.kind));
          return <TargetIcon key={t.id} kind={t.kind} x={pt.x} y={pt.y} edge={!pt.inside} />;
        })}
        <div
          className="absolute flex h-5 w-5 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-black/80 text-[10px] font-bold text-white"
          style={{ left: n.x, top: n.y }}
        >
          N
        </div>
      </div>
      <Hud {...p} />
    </div>
  );
}

function TargetIcon({ kind, x, y, edge }: { kind: RadarTarget['kind']; x: number; y: number; edge: boolean }) {
  // 지도 밖(테두리에 붙은) 표시는 더 크고 진하게: 작은 미니맵 가장자리에서도 눈에 띄게
  const size = edge ? EDGE_SIZE : 14;
  const bw = edge ? 3 : 2;
  const glow = edge ? ', 0 0 6px 2px rgba(0,0,0,0.55)' : '';
  const style: React.CSSProperties =
    kind === 'destination'
      ? { width: size, height: size, background: '#facc15', border: `${bw}px solid #111`, transform: 'translate(-50%,-50%) rotate(45deg)', boxShadow: `0 0 0 0 transparent${glow}` }
      : kind === 'opponent'
        ? { width: size, height: size, background: '#f43f5e', border: `${bw}px solid #fff`, borderRadius: '50%', transform: 'translate(-50%,-50%)', boxShadow: `0 0 0 2px rgba(244,63,94,0.35)${glow}` }
        : { width: size, height: size, background: '#a855f7', border: `${bw}px solid #fff`, borderRadius: '50%', transform: 'translate(-50%,-50%)', boxShadow: `0 0 0 0 transparent${glow}` };
  return <div className="absolute" style={{ left: x, top: y, zIndex: edge ? 2 : 1, ...style }} />;
}

export type HudProps = Pick<Props, 'timerStart' | 'timerLimitSec' | 'timerEnd' | 'money' | 'budget' | 'progress' | 'others'>;

/** 아래 막대: 초록 = 남은 시간, 파랑 = 교통카드 잔액, 노랑 = 레이스 진행률 (빨간 눈금 = 상대) */
export function Hud({ timerStart, timerLimitSec, timerEnd, money, budget, progress, others }: HudProps) {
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
      <ProgressBar progress={progress} others={others} />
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

/** 레이스 진행 막대: 노란 채움 = 내 진행률, 흰 눈금 = 나, 빨간 눈금 = 상대 */
function ProgressBar({ progress, others = [] }: { progress: number; others?: number[] }) {
  const p = Math.max(0, Math.min(1, progress));
  const clamp = (x: number) => Math.max(0, Math.min(1, x));
  return (
    <div className="relative flex-1 overflow-hidden" style={{ background: '#d4a72c40' }} title="도착지까지 진행률">
      <div className="absolute inset-y-0 left-0" style={{ width: `${p * 100}%`, background: '#d4a72c' }} />
      {others.map((o, i) => (
        <div key={i} className="absolute inset-y-0 w-[3px] bg-rose-500" style={{ left: `calc(${clamp(o) * 100}% - 1.5px)` }} />
      ))}
      <div className="absolute inset-y-0 w-[2px] bg-white" style={{ left: `calc(${p * 100}% - 1px)` }} />
      <span className="absolute inset-0 flex items-center justify-center text-[10px] font-bold leading-none text-white [text-shadow:0_0_2px_#000]">
        {Math.round(p * 100)}%
      </span>
    </div>
  );
}

export default memo(Radar);
