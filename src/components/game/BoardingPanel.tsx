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
// 검색어 비교: 띄어쓰기·대소문자·점(.) 무시 ("개포동역 7번출구" = "개포동역7번출구")
const norm = (t: string) => t.toLowerCase().replace(/[\s.·]/g, '');

/**
 * 정류장·역 출구 근처에 가면 화면 아래 가운데에 뜨는 탑승 카드.
 * 노선이 많으면(큰 정류장은 20개 넘음) 노선 목록만 먼저 보여 주고, 누른 노선의 내릴 곳을 펼친다.
 */
function BoardingPanel({ options, onBoard, title = '탈 수 있어요', embedded = false }: Props) {
  const compact = options.length > 3;
  const [open, setOpen] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  if (options.length === 0) return null;
  const q = norm(query);
  // 검색 중이면: 노선 번호가 맞으면 그 노선 전체, 아니면 이름이 맞는 내릴 곳만. 맞는 게 없는 노선은 숨긴다
  const shown = options
    .map((o) => ({
      o,
      destinations: !q || norm(o.route.name).includes(q) ? o.destinations : o.destinations.filter((d) => norm(d.stop.name).includes(q)),
    }))
    .filter((x) => x.destinations.length > 0);
  const searchable = options.reduce((n, o) => n + o.destinations.length, 0) > 8;
  return (
    <div
      className={
        embedded
          ? 'max-h-[35vh] w-full overflow-y-auto rounded-xl bg-white/5 p-3 text-white'
          : 'max-h-[45vh] w-[min(560px,70vw)] overflow-y-auto rounded-xl bg-black/80 p-4 text-white shadow-2xl backdrop-blur'
      }
    >
      <div className={`mb-2 flex items-center gap-3 ${embedded ? '' : 'sticky -top-4 z-10 -mx-4 -mt-4 bg-[#161616] px-4 pb-2 pt-4'}`}>
        <p className="min-w-0 flex-1 text-sm font-semibold">
          {title} · {compact ? '노선을 누르고 내릴 곳을 고르세요' : '내릴 곳을 고르세요'}
        </p>
        {searchable && (
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={(e) => {
              e.stopPropagation(); // 글자가 게임 조작(지도·채팅 단축키)으로 가지 않게
              if (e.key !== 'Escape') return;
              if (query) setQuery('');
              else e.currentTarget.blur();
            }}
            placeholder="검색"
            aria-label="내릴 곳 검색"
            className="w-40 shrink-0 rounded-full bg-white/10 px-3 py-1.5 text-xs text-white outline-none placeholder:text-white/40 focus:bg-white/15 focus:ring-1 focus:ring-white/30"
          />
        )}
      </div>
      {q && shown.length === 0 && <p className="py-2 text-center text-xs text-white/50">맞는 곳이 없어요</p>}
      {shown.map(({ o, destinations }) => {
        const k = keyOf(o);
        const expanded = !compact || open === k || q !== '';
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
              {compact && !q && <span className="float-right text-white/40">{expanded ? '▲' : `${o.destinations.length}곳 ▼`}</span>}
            </button>
            {expanded && (
              <div className={`mt-1 flex flex-wrap gap-1 ${compact ? 'px-2 pb-1' : ''}`}>
                {destinations.map((d) => (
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
