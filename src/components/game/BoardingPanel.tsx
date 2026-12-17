'use client';

import { memo, useState } from 'react';
import type { BoardingOption } from '@/game/engine';

type Props = {
  options: BoardingOption[];
  onBoard: (o: BoardingOption, toIndex: number) => void;
  title?: string;
  /** 다른 창 안에 넣을 때 (폭을 부모에 맞춘다) */
  embedded?: boolean;
};

const keyOf = (o: BoardingOption) => `${o.route.id}-${o.direction}-${o.stop.id}`;

/**
 * 정류장·역 출구 근처에 가면 화면 아래 가운데에 뜨는 탑승 카드.
 * 노선이 많으면(큰 정류장은 20개 넘음) 노선 목록만 먼저 보여 주고, 누른 노선의 내릴 곳을 펼친다.
 */
function BoardingPanel({ options, onBoard, title = '탈 수 있어요', embedded = false }: Props) {
  const compact = options.length > 3;
  const [open, setOpen] = useState<string | null>(null);
  if (options.length === 0) return null;
  return (
    <div
      className={
        embedded
          ? 'max-h-[35vh] w-full overflow-y-auto rounded-xl bg-white/5 p-3 text-white'
          : 'max-h-[45vh] w-[min(560px,70vw)] overflow-y-auto rounded-xl bg-black/80 p-4 text-white shadow-2xl backdrop-blur'
      }
    >
      <p className="mb-2 text-sm font-semibold">
        {title} · {compact ? '노선을 누르고 내릴 곳을 고르세요' : '내릴 곳을 고르세요'}
      </p>
      {options.map((o) => {
        const k = keyOf(o);
        const expanded = !compact || open === k;
        return (
          <div key={k} className="mb-2 last:mb-0">
            <button
              onClick={() => compact && setOpen(expanded ? null : k)}
              className={`w-full text-left text-xs ${compact ? 'rounded-md px-2 py-1.5 hover:bg-white/10' : ''} ${expanded && compact ? 'bg-white/10' : ''}`}
            >
              <span className="mr-1.5 font-bold" style={{ color: o.route.color }}>
                {o.route.name}
              </span>
              <span className="text-white/70">{o.towards} 방면</span>
              <span className="text-white/40"> · {o.stop.name}</span>
              {compact && <span className="float-right text-white/40">{expanded ? '▲' : `${o.destinations.length}곳 ▼`}</span>}
            </button>
            {expanded && (
              <div className={`mt-1 flex flex-wrap gap-1 ${compact ? 'px-2 pb-1' : ''}`}>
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
            )}
          </div>
        );
      })}
      {options.some((o) => o.route.estimated) && (
        <p className="mt-2 text-[10px] text-white/40">소요 시간은 거리로 추정한 값이에요.</p>
      )}
    </div>
  );
}

export default memo(BoardingPanel);
