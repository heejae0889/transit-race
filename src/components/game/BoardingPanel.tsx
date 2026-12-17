'use client';

import { memo } from 'react';
import type { BoardingOption } from '@/game/engine';

type Props = { options: BoardingOption[]; onBoard: (o: BoardingOption, toIndex: number) => void };

/** 정류장·역 출구 근처에 가면 화면 아래 가운데에 뜨는 탑승 카드 */
function BoardingPanel({ options, onBoard }: Props) {
  if (options.length === 0) return null;
  return (
    <div className="max-h-[40vh] w-[min(520px,60vw)] overflow-y-auto rounded-xl bg-black/80 p-4 text-white shadow-2xl backdrop-blur">
      <p className="mb-2 text-sm font-semibold">탈 수 있어요 · 내릴 곳을 고르세요</p>
      {options.map((o) => (
        <div key={`${o.route.id}-${o.direction}-${o.stop.id}`} className="mb-3 last:mb-0">
          <p className="text-xs text-white/60">
            <span className="font-semibold" style={{ color: o.route.color }}>
              {o.route.name}
            </span>{' '}
            {o.towards} 방면 · {o.stop.name}
          </p>
          <div className="mt-1 flex flex-wrap gap-1">
            {o.destinations.map((d) => (
              <button
                key={d.index}
                onClick={() => onBoard(o, d.index)}
                className="rounded-md bg-white/10 px-2.5 py-1 text-xs hover:bg-white/20"
              >
                {d.stop.name} <span className="text-white/50">{d.rideMin}분</span>
              </button>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

export default memo(BoardingPanel);
