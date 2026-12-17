'use client';

import { distanceMeters, type LatLng } from '@/game/geo';

type Props = {
  position: LatLng;
  heading: number;
  destination: LatLng;
  stepMeters: number;
};

const DIRS = ['북', '북동', '동', '남동', '남', '남서', '서', '북서'];

/** 카카오 키가 없을 때 보여 주는 대체 화면 (로직 테스트용) */
export default function MockStreetView({ position, heading, destination, stepMeters }: Props) {
  const dir = DIRS[Math.round(heading / 45) % 8];
  return (
    <div className="absolute inset-0 flex flex-col items-center justify-center bg-gradient-to-b from-slate-700 to-slate-900">
      <div
        className="mb-6 h-0 w-0 border-x-[18px] border-b-[36px] border-x-transparent border-b-sky-400 transition-transform"
        style={{ transform: `rotate(${heading}deg)` }}
      />
      <p className="text-lg font-semibold">로드뷰 자리 (테스트 화면)</p>
      <p className="mt-2 text-sm text-slate-300">
        .env.local에 카카오 키를 넣으면 여기에 실제 로드뷰가 떠요.
      </p>
      <p className="mt-6 text-sm text-slate-300">
        바라보는 방향 {dir} ({Math.round(heading)}°) · 한 걸음 {Math.round(stepMeters)}m · 도착지까지{' '}
        {Math.round(distanceMeters(position, destination))}m
      </p>
      <p className="mt-2 text-xs text-slate-400">W/↑ 앞으로 · A/D 또는 ←/→ 방향 바꾸기</p>
    </div>
  );
}
