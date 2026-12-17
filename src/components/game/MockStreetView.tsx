'use client';

import { useRef } from 'react';
import { distanceMeters, type LatLng } from '@/game/geo';
import { clickBearing, clickGroundDistance } from './clickBearing';

type Props = {
  position: LatLng;
  heading: number;
  destination: LatLng;
  /** 더블클릭한 지점(방위각, 거리)으로 이동 */
  onMove: (bearing: number, distance: number) => void;
  /** 드래그로 둘러보기 */
  onLook: (heading: number) => void;
};

const DIRS = ['북', '북동', '동', '남동', '남', '남서', '서', '북서'];
const FOV = 90;

/** 카카오 키가 없을 때 보여 주는 대체 화면 (로직 테스트용) */
export default function MockStreetView({ position, heading, destination, onMove, onLook }: Props) {
  const drag = useRef<{ x: number; heading: number } | null>(null);
  const dir = DIRS[Math.round(heading / 45) % 8];

  return (
    <div
      className="absolute inset-0 flex cursor-grab select-none flex-col items-center justify-center bg-gradient-to-b from-slate-700 to-slate-900 active:cursor-grabbing"
      onDoubleClick={(e) => {
        const rect = e.currentTarget.getBoundingClientRect();
        const x = e.clientX - rect.left;
        const y = e.clientY - rect.top;
        onMove(clickBearing(heading, FOV, x, rect.width), clickGroundDistance(0, FOV, y, rect.width, rect.height));
      }}
      onPointerDown={(e) => {
        drag.current = { x: e.clientX, heading };
        e.currentTarget.setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        if (!drag.current) return;
        const dx = e.clientX - drag.current.x;
        if (Math.abs(dx) > 3) onLook((((drag.current.heading - dx * 0.3) % 360) + 360) % 360);
      }}
      onPointerUp={() => {
        drag.current = null;
      }}
    >
      {process.env.NODE_ENV === 'production' ? (
        <>
          <p className="text-lg font-semibold">로드뷰를 불러오지 못했어요</p>
          <p className="mt-2 text-sm text-slate-300">지도로 대신 움직일 수 있어요. 잠시 뒤 새로고침해 보세요.</p>
        </>
      ) : (
        <>
          <p className="text-lg font-semibold">로드뷰 자리 (테스트 화면)</p>
          <p className="mt-2 text-sm text-slate-300">.env.local에 카카오 키를 넣으면 여기에 실제 로드뷰가 떠요.</p>
        </>
      )}
      <p className="mt-6 text-sm text-slate-300">
        바라보는 방향 {dir} ({Math.round(heading)}°) · 도착지까지{' '}
        {Math.round(distanceMeters(position, destination))}m
      </p>
      <p className="mt-2 text-xs text-slate-400">가고 싶은 곳(바닥)을 더블클릭하면 그 지점으로 이동 · 아래쪽일수록 가깝게 · 드래그해서 둘러보기</p>
    </div>
  );
}
