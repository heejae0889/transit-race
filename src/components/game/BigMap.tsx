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
