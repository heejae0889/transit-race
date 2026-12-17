'use client';

import dynamic from 'next/dynamic';
import type { LatLng } from '@/game/geo';
import type { MapMarker } from './MiniMap';

const MiniMap = dynamic(() => import('./MiniMap'), { ssr: false });

type Props = {
  center: LatLng;
  markers: MapMarker[];
  onPick: (pos: LatLng) => void;
  onClearPins: () => void;
  hasPin: boolean;
};

/** Tab으로 여는 큰 지도: 북쪽이 위, 확대·이동 가능, 더블클릭으로 핑 */
export default function BigMap({ center, markers, onPick, onClearPins, hasPin }: Props) {
  return (
    <div className="absolute inset-0 z-50 bg-black/70 p-6 backdrop-blur-sm">
      <div className="relative h-full w-full overflow-hidden rounded-xl border border-white/20">
        <MiniMap center={center} markers={markers} onPick={onPick} follow={false} zoom={15} />
        <div className="pointer-events-none absolute left-3 top-3 rounded-md bg-black/75 px-3 py-2 text-xs leading-relaxed text-white">
          <p className="font-semibold">지도 (Tab 또는 Esc로 닫기)</p>
          <p className="text-white/70">더블클릭: 핑 · 휠/두 손가락: 확대 · 드래그: 이동</p>
          <p className="mt-1 text-white/70">
            <span className="text-green-400">■</span> 지하철역 <span className="text-blue-400">■</span> 버스정류장{' '}
            <span className="text-yellow-300">◆</span> 도착지 <span className="text-purple-400">●</span> 핑
          </p>
        </div>
        {hasPin && (
          <button
            onClick={onClearPins}
            className="absolute right-3 top-3 rounded-md bg-black/75 px-3 py-2 text-xs text-white hover:bg-black"
          >
            핑 지우기
          </button>
        )}
      </div>
    </div>
  );
}
